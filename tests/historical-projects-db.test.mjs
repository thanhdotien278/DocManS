import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import ExcelJS from "exceljs";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { AuditLogService } from "../dist/apps/api/auth/audit-log.service.js";
import { ApprovedProjectsService } from "../dist/apps/api/approved-projects/approved-projects.service.js";
import { HistoricalProjectsService } from "../dist/apps/api/approved-projects/historical-projects.service.js";
import { createHistoricalProjectPipe } from "../dist/apps/api/approved-projects/historical-projects.dto.js";
import { FilesService } from "../dist/apps/api/modules/files/files.service.js";
import { ProposalParticipationService } from "../dist/apps/api/research-proposals/proposal-participation.service.js";
import { ProposalReviewAccessService } from "../dist/apps/api/proposals-shared/proposal-review-access.service.js";
import { ProposalManagementOfficerService } from "../dist/apps/api/proposals-shared/proposal-management-officer.service.js";
import { RelatedDocumentsService } from "../dist/apps/api/related-documents/related-documents.service.js";
import { DashboardService } from "../dist/apps/api/dashboard/dashboard.service.js";
import { hasProjectLeadershipConflict } from "../dist/apps/api/proposals-shared/approval-routing.js";

let database;
let db;
const originalUrl = process.env.DATABASE_URL;

before(async () => {
  database = await createMigratedDatabase("historical_projects");
  process.env.DATABASE_URL = database.url;
  db = new PrismaService();
});

after(async () => {
  await db?.$disconnect();
  process.env.DATABASE_URL = originalUrl;
  await database?.drop();
});

function memoryStorage() {
  const objects = new Map();
  return {
    objects,
    async putObject({ objectKey, content }) {
      objects.set(objectKey, Buffer.from(content));
    },
    async getObject(objectKey) {
      return objects.get(objectKey);
    },
    async deleteObject(objectKey) {
      objects.delete(objectKey);
    }
  };
}

async function seedFixture(suffix) {
  const unit1 = await db.organizationUnit.create({ data: { code: `U1_${suffix}`, name: `Khoa Một ${suffix}` } });
  const unit2 = await db.organizationUnit.create({ data: { code: `U2_${suffix}`, name: `Khoa Hai ${suffix}` } });

  const makeUser = async (name, systemRole, units = [unit1]) => {
    const username = `${name}_${suffix}`.toLowerCase();
    const user = await db.user.create({
      data: {
        username,
        usernameKey: username,
        displayName: name,
        passwordHash: "x",
        status: "active",
        systemRole,
        unit: units[0]?.name ?? "Học viện"
      }
    });
    for (const unit of units) {
      await db.userOrganizationScope.create({
        data: { userId: user.id, organizationUnitId: unit.id }
      });
    }
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      systemRole: user.systemRole,
      unit: user.unit,
      organizationScopes: units.map((u) => ({ id: u.id, code: u.code, name: u.name }))
    };
  };

  const cv1 = await makeUser("cv1", "RESEARCH_MANAGEMENT_STAFF", [unit1]);
  const cv2 = await makeUser("cv2", "RESEARCH_MANAGEMENT_STAFF", [unit2]);
  const head = await makeUser("head", "RESEARCH_MANAGEMENT_HEAD", [unit1, unit2]);
  const board = suffix === "single" ? await makeUser("board", "RESEARCH_BOARD_HEAD", [unit1, unit2]) : null;
  const director = await makeUser("director", "LEADERSHIP_APPROVAL_AUTHORITY", [unit1, unit2]);
  const admin = await makeUser("admin", "SYSTEM_ADMIN", [unit1]);
  const pi = await makeUser("pi", "RESEARCHER_INTERNAL_USER", [unit1]);
  const member = await makeUser("member", "RESEARCHER_INTERNAL_USER", [unit1]);
  const outsider = await makeUser("outsider", "RESEARCHER_INTERNAL_USER", [unit2]);

  await db.catalogItem.create({
    data: { type: "proposal-type", code: `CAP_${suffix}`, name: "Đề tài cấp Học viện", status: "active" }
  });

  return { unit1, unit2, cv1, cv2, head, board, director, admin, pi, member, outsider };
}

test("Epic 23: single historical import, permissions, validation and null proposalId safety", async () => {
  const f = await seedFixture("single");
  const audit = new AuditLogService(db);
  const historical = new HistoricalProjectsService(db, audit);
  const projects = new ApprovedProjectsService(db, audit);

  // 1. Non-CV roles are denied 403
  for (const actor of [f.admin, f.head, f.board, f.director, f.pi]) {
    await assert.rejects(() => historical.getImportMeta(actor), (err) => err?.getStatus?.() === 403);
    await assert.rejects(
      () =>
        historical.createSingle(
          actor,
          createHistoricalProjectPipe.transform({
            code: `DENY-${actor.username}`,
            title: "Đề tài không hợp lệ về quyền",
            historicalYear: 2021,
            hostOrganizationUnitId: f.unit1.id,
            piName: "Nguyễn Văn A"
          })
        ),
      (err) => err?.getStatus?.() === 403
    );
  }

  // 2. CV cannot import for unit outside organizationScopes
  await assert.rejects(
    () =>
      historical.createSingle(
        f.cv1,
        createHistoricalProjectPipe.transform({
          code: "OUT-SCOPE-1",
          title: "Đề tài ngoài phạm vi đơn vị",
          historicalYear: 2021,
          hostOrganizationUnitId: f.unit2.id,
          piName: "Nguyễn Văn B"
        })
      ),
    (err) => err?.getStatus?.() === 403 && err?.response?.code === "ORG_SCOPE_DENIED"
  );

  // 3. Pipe validation errors
  assert.throws(
    () =>
      createHistoricalProjectPipe.transform({
        code: "BAD-STATUS",
        title: "Đề tài sai trạng thái",
        historicalYear: 2021,
        hostOrganizationUnitId: f.unit1.id,
        status: "preparing",
        piName: "Nguyễn Văn C"
      }),
    (err) => err?.getStatus?.() === 400
  );
  assert.throws(
    () =>
      createHistoricalProjectPipe.transform({
        code: "BAD-MONEY",
        title: "Đề tài sai kinh phí",
        historicalYear: 2021,
        hostOrganizationUnitId: f.unit1.id,
        piName: "Nguyễn Văn C",
        approvedBudget: 1000000,
        disbursedAmount: 2000000
      }),
    (err) => err?.getStatus?.() === 400
  );
  assert.throws(
    () =>
      createHistoricalProjectPipe.transform({
        code: "BAD-YEAR",
        title: "Đề tài năm tương lai",
        historicalYear: new Date().getUTCFullYear() + 1,
        hostOrganizationUnitId: f.unit1.id,
        piName: "Nguyễn Văn C"
      }),
    (err) => err?.getStatus?.() === 400
  );

  // 4. Create single historical project with linked PI, member and funding
  const created = await historical.createSingle(
    f.cv1,
    createHistoricalProjectPipe.transform({
      code: "DT-HIST-2021-01",
      title: "Nghiên cứu bảo quản mẫu sinh học năm 2021",
      historicalYear: 2021,
      hostOrganizationUnitId: f.unit1.id,
      status: "closed",
      proposalTypeCode: "CAP_single",
      startDate: "2021-02-01",
      endDate: "2022-02-01",
      piUserId: f.pi.id,
      piName: "TS. Nguyễn Chủ Nhiệm",
      members: [{ userId: f.member.id, name: "ThS. Trần Thành Viên", participationRole: "TOPIC_SECRETARY" }],
      approvalDecisionNumber: "123/QĐ-HVQY",
      acceptanceResult: "Xuất sắc",
      archiveNote: "Lưu tủ hồ sơ số 3",
      approvedBudget: 150000000,
      disbursedAmount: 150000000,
      settledAmount: 145000000
    })
  );
  assert.equal(created.origin, "historical_import");
  assert.equal(created.historicalYear, 2021);
  assert.equal(created.status, "closed");

  // 5. Duplicate code returns 409
  await assert.rejects(
    () =>
      historical.createSingle(
        f.cv1,
        createHistoricalProjectPipe.transform({
          code: "DT-HIST-2021-01",
          title: "Đề tài trùng mã",
          historicalYear: 2020,
          hostOrganizationUnitId: f.unit1.id,
          piName: "Cán bộ đã nghỉ hưu"
        })
      ),
    (err) => err?.getStatus?.() === 409 && err?.response?.code === "DUPLICATE_PROJECT_CODE"
  );

  // 6. Also allow free-text PI without user account
  const retiredPiProject = await historical.createSingle(
    f.cv1,
    createHistoricalProjectPipe.transform({
      code: "DT-HIST-2018-02",
      title: "Đề tài năm 2018 của chủ nhiệm đã nghỉ hưu",
      historicalYear: 2018,
      hostOrganizationUnitId: f.unit1.id,
      status: "accepted",
      piName: "PGS.TS. Lê Đã Nghỉ Hưu"
    })
  );
  assert.equal(retiredPiProject.historicalYear, 2018);

  // 7. Null-safety across ApprovedProjectsService, approval-routing, RelatedDocuments, Dashboard
  const detail = await projects.getProject(f.cv1, created.id);
  assert.equal(detail.proposalId, null);
  assert.equal(detail.origin, "historical_import");
  assert.equal(detail.historicalYear, 2021);
  assert.equal(detail.officer?.officerUserId, f.cv1.id);
  assert.equal(detail.fundingSummary?.approvedBudget, 150000000);
  assert.equal(detail.fundingSummary?.totalSettled, 145000000);

  const filtered = await projects.listProjects(f.cv1, { origin: "historical_import", year: 2021 });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, created.id);

  // Director has no conflict on historical project (proposalId = null)
  const conflict = await hasProjectLeadershipConflict(db, f.director, { subjectType: "project", subjectId: created.id });
  assert.equal(conflict, false);

  const relatedDocs = new RelatedDocumentsService(db, audit, memoryStorage(), projects);
  const readCheck = await relatedDocs.canReadEntity(f.director, "approved_project", created.id);
  assert.equal(readCheck, true);

  const dashboard = new DashboardService(db, projects, null, null, null);
  const dashProjects = await dashboard.loadAuthorizedProjects(f.cv1);
  const dashRow = dashProjects.find((item) => item.id === created.id);
  assert.equal(dashRow?.year, 2021);
  assert.equal(dashRow?.proposalId, null);
});

test("Epic 23: Excel template, preview validation and commit modes (all_or_nothing & skip_errors)", async () => {
  const f = await seedFixture("excel");
  const audit = new AuditLogService(db);
  const historical = new HistoricalProjectsService(db, audit);

  // 1. Template download has 2 sheets
  const template = await historical.generateExcelTemplate(f.cv1);
  assert.equal(template.fileName, "mau-nhap-de-tai-cac-nam-truoc.xlsx");
  const wbRead = new ExcelJS.Workbook();
  await wbRead.xlsx.load(template.buffer);
  assert.ok(wbRead.getWorksheet("DeTaiNamTruoc"));
  assert.ok(wbRead.getWorksheet("DanhMucThamChieu"));

  // 2. Build test Excel with 2 valid rows + 2 error rows (out-of-scope unit + duplicate code)
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("DeTaiNamTruoc");
  sheet.addRow(["Mã đề tài (*)", "Tên đề tài (*)", "Năm (*)", "Đơn vị (*)", "Trạng thái", "Chủ nhiệm (*)", "Tài khoản CN", "Thành viên", "Loại", "Lĩnh vực", "Tính chất", "Bắt đầu", "Kết thúc", "QĐ", "Duyệt", "Giải ngân", "Quyết toán", "Ghi chú"]);
  sheet.addRow(["EX-2020-01", "Đề tài Excel hợp lệ số 1", 2020, f.unit1.code, "closed", "TS. Nguyễn A", f.pi.username, "ThS. B", "CAP_excel", "", "", "2020-01-15", "2020-12-20", "10/QĐ", 50000000, 50000000, 48000000, "Tốt"]);
  sheet.addRow(["EX-2019-02", "Đề tài Excel ngoài phạm vi", 2019, f.unit2.code, "closed", "TS. Ngoài Phạm Vi", "", "", "", "", "", "", "", "", "", "", "", ""]);
  sheet.addRow(["EX-2020-01", "Đề tài trùng mã trong cùng tệp", 2019, f.unit1.code, "accepted", "TS. Trùng Mã", "", "", "", "", "", "", "", "", "", "", "", ""]);
  sheet.addRow(["EX-2019-03", "Đề tài Excel hợp lệ số 2", 2019, f.unit1.code, "accepted", "PGS. Lê C", "", "", "", "", "", "", "", "", 30000000, 25000000, 20000000, ""]);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const file = { originalname: "import.xlsx", mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: buffer.length, buffer };

  // 3. Preview does not write to DB
  const preview = await historical.previewExcelImport(f.cv1, file);
  assert.equal(preview.totalRows, 4);
  assert.equal(preview.validCount, 2);
  assert.equal(preview.errorCount, 2);
  assert.equal(await db.approvedProject.count({ where: { code: "EX-2020-01" } }), 0);

  // 4. Commit all_or_nothing rejects when errors exist
  await assert.rejects(
    () => historical.commitExcelImport(f.cv1, file, "all_or_nothing"),
    (err) => err?.getStatus?.() === 400 && err?.response?.code === "HISTORICAL_IMPORT_HAS_ERRORS"
  );

  // 5. Commit skip_errors imports valid rows with shared importBatchId
  const committed = await historical.commitExcelImport(f.cv1, file, "skip_errors");
  assert.equal(committed.importedCount, 2);
  assert.equal(committed.skippedCount, 2);
  assert.ok(committed.importBatchId);
  const storedBatch = await db.approvedProject.findMany({ where: { importBatchId: committed.importBatchId } });
  assert.equal(storedBatch.length, 2);
});

test("Epic 23: HISTORICAL_ARCHIVE file upload, read, download and soft-delete permissions", async () => {
  const f = await seedFixture("files");
  const audit = new AuditLogService(db);
  const projects = new ApprovedProjectsService(db, audit);
  const historical = new HistoricalProjectsService(db, audit);
  const storage = memoryStorage();
  const files = new FilesService(
    db,
    storage,
    audit,
    new ProposalParticipationService(db),
    new ProposalReviewAccessService(db),
    undefined,
    new ProposalManagementOfficerService(db)
  );

  const created = await historical.createSingle(
    f.cv1,
    createHistoricalProjectPipe.transform({
      code: "DT-FILE-2019",
      title: "Đề tài lưu trữ tệp gốc năm 2019",
      historicalYear: 2019,
      hostOrganizationUnitId: f.unit1.id,
      status: "closed",
      piUserId: f.pi.id
    })
  );
  const projectView = await projects.getProject(f.cv1, created.id);
  const ctx = projectView.viewerAuthorization.contextVersion;

  // 1. Assigned CV can upload HISTORICAL_ARCHIVE even when project is closed
  const uploaded = await files.uploadFile(f.cv1, {
    contextVersion: ctx,
    relatedEntityType: "approved_project",
    relatedEntityId: created.id,
    filePurpose: "HISTORICAL_ARCHIVE",
    fileName: "quyet-dinh-2019.pdf",
    description: "Quyết định giao đề tài 2019",
    mimeType: "application/pdf",
    sizeBytes: 13,
    content: Buffer.from("%PDF-1.4\ntest")
  });
  assert.equal(uploaded.filePurpose, "HISTORICAL_ARCHIVE");

  // 2. Non-officer (PI, Head, out-of-scope CV) cannot upload HISTORICAL_ARCHIVE
  const piCtx = (await projects.getProject(f.pi, created.id)).viewerAuthorization.contextVersion;
  await assert.rejects(
    () =>
      files.uploadFile(f.pi, {
        contextVersion: piCtx,
        relatedEntityType: "approved_project",
        relatedEntityId: created.id,
        filePurpose: "HISTORICAL_ARCHIVE",
        fileName: "pi-upload.pdf",
        mimeType: "application/pdf",
        sizeBytes: 13,
        content: Buffer.from("%PDF-1.4\ntest")
      }),
    (err) => err?.getStatus?.() === 403
  );

  // 3. Director, Head, PI, and assigned CV can list and download HISTORICAL_ARCHIVE
  for (const reader of [f.cv1, f.head, f.director, f.pi]) {
    const list = await files.listFiles(reader, { relatedEntityType: "approved_project", relatedEntityId: created.id });
    assert.equal(list.length, 1);
    assert.equal(list[0].id, uploaded.id);
    assert.equal(list[0].canDelete, reader.id === f.cv1.id);
    const downloaded = await files.downloadFile(reader, uploaded.id);
    assert.equal(downloaded.fileName, "quyet-dinh-2019.pdf");
  }

  // 4. Outsider cannot list or download
  await assert.rejects(
    () => files.listFiles(f.outsider, { relatedEntityType: "approved_project", relatedEntityId: created.id }),
    (err) => err?.getStatus?.() === 403
  );
  await assert.rejects(
    () => files.downloadFile(f.outsider, uploaded.id),
    (err) => err?.getStatus?.() === 404
  );

  // 5. Assigned CV can soft-delete HISTORICAL_ARCHIVE
  const latestCtx = (await projects.getProject(f.cv1, created.id)).viewerAuthorization.contextVersion;
  const deleted = await files.deleteFile(f.cv1, uploaded.id, latestCtx);
  assert.equal(deleted.status, "deleted");

  // 6. HISTORICAL_ARCHIVE is rejected on proposal-origin projects
  const intake = await db.proposalIntakePeriod.create({
    data: {
      code: "INTAKE-FILES-1",
      title: "Đợt test",
      startsAt: new Date("2026-01-01T00:00:00Z"),
      endsAt: new Date("2026-12-31T00:00:00Z"),
      status: "open",
      requiredPackage: []
    }
  });
  const proposal = await db.researchProposal.create({
    data: {
      code: "PROP-FILES-1",
      intakePeriodId: intake.id,
      title: "Đề xuất thường",
      status: "approved",
      ownerId: f.pi.id,
      hostOrganizationUnitId: f.unit1.id
    }
  });
  const subEvent = await db.proposalSubmissionEvent.create({
    data: {
      proposalId: proposal.id,
      actorId: f.pi.id,
      fromStatus: "draft",
      toStatus: "submitted",
      snapshot: {}
    }
  });
  const decision = await db.proposalDecision.create({
    data: {
      proposalId: proposal.id,
      decidedById: f.director.id,
      decision: "approved",
      fromStatus: "under_review",
      toStatus: "approved"
    }
  });
  const regularProject = await db.approvedProject.create({
    data: {
      code: "REG-FILES-1",
      origin: "proposal",
      proposalId: proposal.id,
      sourceSubmissionEventId: subEvent.id,
      sourceDecisionId: decision.id,
      hostOrganizationUnitId: f.unit1.id,
      title: "Đề tài từ đề xuất",
      scopeSnapshot: {},
      status: "executing",
      createdById: f.cv1.id
    }
  });
  await db.projectManagementOfficer.create({
    data: {
      projectId: regularProject.id,
      officerUserId: f.cv1.id,
      assignedById: f.head.id,
      status: "ACTIVE",
      effectiveFrom: new Date()
    }
  });
  const regularCtx = (await projects.getProject(f.cv1, regularProject.id)).viewerAuthorization.contextVersion;
  await assert.rejects(
    () =>
      files.uploadFile(f.cv1, {
        contextVersion: regularCtx,
        relatedEntityType: "approved_project",
        relatedEntityId: regularProject.id,
        filePurpose: "HISTORICAL_ARCHIVE",
        fileName: "wrong-origin.pdf",
        mimeType: "application/pdf",
        sizeBytes: 13,
        content: Buffer.from("%PDF-1.4\ntest")
      }),
    (err) => err?.getStatus?.() === 400 && err?.response?.code === "WORKFLOW_STATE_DENIED"
  );
});
