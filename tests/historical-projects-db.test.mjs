import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import ExcelJS from "exceljs";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { AuditLogService } from "../dist/apps/api/auth/audit-log.service.js";
import { ApprovedProjectsService } from "../dist/apps/api/approved-projects/approved-projects.service.js";
import { ApprovedProjectsController } from "../dist/apps/api/approved-projects/approved-projects.controller.js";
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

  const detail = await projects.getProject(f.cv1, created.id);
  assert.equal(detail.proposalId, null);
  assert.equal(detail.origin, "historical_import");
  assert.equal(detail.historicalYear, 2021);
  assert.equal(detail.officer?.officerUserId, f.cv1.id);
  assert.ok(detail.viewerAuthorization.allowedActions.includes("project.historical-archive.manage"));
  assert.equal(detail.fundingSummary?.approvedBudget, 150000000);
  assert.equal(detail.fundingSummary?.totalSettled, 145000000);

  const officerCandidates = await projects.listOfficerCandidates(f.head, created.id);
  assert.ok(officerCandidates.some((u) => u.id === f.cv1.id));
  assert.ok(!officerCandidates.some((u) => u.id === f.cv2.id));

  const filtered = await projects.listProjects(f.cv1, { origin: "historical_import", year: 2021 });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, created.id);

  const conflict = await hasProjectLeadershipConflict(db, f.director, { subjectType: "project", subjectId: created.id });
  assert.equal(conflict, false);

  const relatedDocs = new RelatedDocumentsService(db, audit, memoryStorage(), projects);
  const readCheck = await relatedDocs.canReadEntity(f.director, "approved_project", created.id);
  assert.equal(readCheck, true);
  const pdfUpload = (name) => {
    const buffer = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
    return { originalname: name, mimetype: "application/pdf", size: buffer.length, buffer };
  };
  const docFromCv = await relatedDocs.createRelatedDocument(
    f.cv1,
    {
      entityType: "approved_project",
      entityId: retiredPiProject.id,
      documentKind: "DECISION",
      title: "Quyết định giao đề tài 2018"
    },
    pdfUpload("qd-2018.pdf")
  );
  assert.equal(docFromCv.canEdit, true);
  const docFromHead = await relatedDocs.createRelatedDocument(
    f.head,
    {
      entityType: "approved_project",
      entityId: retiredPiProject.id,
      documentKind: "MINUTES",
      title: "Biên bản nghiệm thu 2018"
    },
    pdfUpload("bb-2018.pdf")
  );
  assert.equal(docFromHead.canDelete, true);

  const crossYear = await historical.createSingle(
    f.cv1,
    createHistoricalProjectPipe.transform({
      code: "DT-CROSS-YEAR-2021",
      title: "Đề tài bắt đầu cuối 2020 thuộc năm 2021",
      historicalYear: 2021,
      startDate: "2020-12-15",
      endDate: "2021-11-30",
      hostOrganizationUnitId: f.unit1.id,
      status: "closed",
      piName: "TS. Giao Năm"
    })
  );
  const year2021List = await projects.listProjects(f.cv1, { origin: "historical_import", year: 2021 });
  assert.ok(year2021List.some((item) => item.id === crossYear.id));
  const year2020List = await projects.listProjects(f.cv1, { origin: "historical_import", year: 2020 });
  assert.ok(!year2020List.some((item) => item.id === crossYear.id));

  const dashboard = new DashboardService(db, projects, null, null, null);
  const dashProjects = await dashboard.loadAuthorizedProjects(f.cv1);
  const dashRow = dashProjects.find((item) => item.id === created.id);
  assert.equal(dashRow?.year, 2021);
  assert.equal(dashRow?.proposalId, null);
  assert.equal(dashProjects.find((item) => item.id === crossYear.id)?.year, 2021);

  const meta = await historical.getImportMeta(f.cv1);
  assert.equal(meta.canImport, true);
  assert.ok(meta.recentProjects.some((item) => item.id === created.id));
  assert.ok(meta.organizationUnits.every((u) => u.id === f.unit1.id));
  const searched = await historical.searchResearchers(f.cv1, "pi");
  assert.ok(searched.some((u) => u.id === f.pi.id));
  assert.ok(!searched.some((u) => u.id === f.admin.id));
  await assert.rejects(() => historical.searchResearchers(f.pi, "a"), (err) => err?.getStatus?.() === 403);

  const emptyScopeCv = await db.user.create({
    data: {
      username: "cv_noscope_single",
      usernameKey: "cv_noscope_single",
      displayName: "CV Không Phạm Vi",
      passwordHash: "x",
      status: "active",
      systemRole: "RESEARCH_MANAGEMENT_STAFF",
      unit: "Khoa"
    }
  });
  await assert.rejects(
    () => historical.getImportMeta({ id: emptyScopeCv.id, username: emptyScopeCv.username, displayName: emptyScopeCv.displayName, systemRole: "RESEARCH_MANAGEMENT_STAFF", unit: "Khoa", organizationScopes: [] }),
    (err) => err?.getStatus?.() === 403 && err?.response?.code === "ORG_SCOPE_DENIED"
  );

  const selfConflict = await historical.createSingle(
    f.cv1,
    createHistoricalProjectPipe.transform({
      code: "DT-SELF-CONFLICT-2021",
      title: "Đề tài CV tự nhập mình làm chủ nhiệm",
      historicalYear: 2021,
      hostOrganizationUnitId: f.unit1.id,
      piUserId: f.cv1.id
    })
  );
  const selfDetail = await projects.getProject(f.cv1, selfConflict.id);
  assert.equal(selfDetail.officer, null);

  await assert.rejects(
    () =>
      historical.createSingle(
        f.cv1,
        createHistoricalProjectPipe.transform({
          code: "DT-ADMIN-PI",
          title: "Đề tài gắn tài khoản admin",
          historicalYear: 2021,
          hostOrganizationUnitId: f.unit1.id,
          piUserId: f.admin.id
        })
      ),
    (err) => err?.getStatus?.() === 400
  );
  assert.throws(
    () =>
      createHistoricalProjectPipe.transform({
        code: "DT-BAD-PARTIAL-DATE",
        title: "Đề tài chỉ nhập ngày kết thúc trước năm",
        historicalYear: 2021,
        hostOrganizationUnitId: f.unit1.id,
        endDate: "2020-12-31",
        piName: "TS. Ngày Lệch"
      }),
    (err) => err?.getStatus?.() === 400
  );
  const linkedMemberDto = createHistoricalProjectPipe.transform({
    code: "DT-LINKED-MEMBER",
    title: "Đề tài thành viên gắn tài khoản không cần nhập tên",
    historicalYear: 2021,
    hostOrganizationUnitId: f.unit1.id,
    piName: "TS. Chủ Nhiệm",
    members: [{ userId: f.member.id, name: "", participationRole: "TOPIC_MEMBER" }]
  });
  assert.equal(linkedMemberDto.members[0].userId, f.member.id);
});

test("Epic 23: Excel template, preview validation and commit modes (all_or_nothing & skip_errors)", async () => {
  const f = await seedFixture("excel");
  const audit = new AuditLogService(db);
  const historical = new HistoricalProjectsService(db, audit);

  const template = await historical.generateExcelTemplate(f.cv1);
  assert.equal(template.fileName, "mau-nhap-de-tai-cac-nam-truoc.xlsx");
  const wbRead = new ExcelJS.Workbook();
  await wbRead.xlsx.load(template.buffer);
  assert.ok(wbRead.getWorksheet("DeTaiNamTruoc"));
  assert.ok(wbRead.getWorksheet("DanhMucThamChieu"));

  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("DeTaiNamTruoc");
  sheet.addRow(["Mã đề tài (*)", "Tên đề tài (*)", "Năm (*)", "Đơn vị (*)", "Trạng thái", "Chủ nhiệm (*)", "Tài khoản CN", "Thành viên", "Loại", "Lĩnh vực", "Tính chất", "Bắt đầu", "Kết thúc", "QĐ", "Duyệt", "Giải ngân", "Quyết toán", "Ghi chú"]);
  sheet.addRow(["EX-2020-01", "Đề tài Excel hợp lệ số 1", 2020, f.unit1.code, "closed", "TS. Nguyễn A", f.pi.username, "ThS. B", "CAP_excel", "", "", "2020-01-15", "2020-12-20", "10/QĐ", 50000000, 50000000, 48000000, "Tốt"]);
  sheet.addRow(["EX-2019-02", "Đề tài Excel ngoài phạm vi", 2019, f.unit2.code, "closed", "TS. Ngoài Phạm Vi", "", "", "", "", "", "", "", "", "", "", "", ""]);
  sheet.addRow(["EX-2020-01", "Đề tài trùng mã trong cùng tệp", 2019, f.unit1.code, "accepted", "TS. Trùng Mã", "", "", "", "", "", "", "", "", "", "", "", ""]);
  sheet.addRow(["EX-2019-03", "Đề tài Excel hợp lệ số 2", 2019, f.unit1.code, "accepted", "PGS. Lê C", "", "", "", "", "", "", "", "", 30000000, 25000000, 20000000, ""]);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const file = { originalname: "import.xlsx", mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: buffer.length, buffer };

  const preview = await historical.previewExcelImport(f.cv1, file);
  assert.equal(preview.totalRows, 4);
  assert.equal(preview.validCount, 2);
  assert.equal(preview.errorCount, 2);
  assert.equal(await db.approvedProject.count({ where: { code: "EX-2020-01" } }), 0);

  await assert.rejects(
    () => historical.commitExcelImport(f.cv1, file, "all_or_nothing"),
    (err) => err?.getStatus?.() === 400 && err?.response?.code === "HISTORICAL_IMPORT_HAS_ERRORS"
  );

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

  for (const reader of [f.cv1, f.head, f.director, f.pi]) {
    const list = await files.listFiles(reader, { relatedEntityType: "approved_project", relatedEntityId: created.id });
    assert.equal(list.length, 1);
    assert.equal(list[0].id, uploaded.id);
    assert.equal(list[0].canDelete, reader.id === f.cv1.id);
    const downloaded = await files.downloadFile(reader, uploaded.id);
    assert.equal(downloaded.fileName, "quyet-dinh-2019.pdf");
  }

  await assert.rejects(
    () => files.listFiles(f.outsider, { relatedEntityType: "approved_project", relatedEntityId: created.id }),
    (err) => err?.getStatus?.() === 403
  );
  await assert.rejects(
    () => files.downloadFile(f.outsider, uploaded.id),
    (err) => err?.getStatus?.() === 404
  );

  const latestCtx = (await projects.getProject(f.cv1, created.id)).viewerAuthorization.contextVersion;
  const deleted = await files.deleteFile(f.cv1, uploaded.id, latestCtx);
  assert.equal(deleted.status, "deleted");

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
  assert.ok(!(await projects.getProject(f.cv1, regularProject.id)).viewerAuthorization.allowedActions.includes("project.historical-archive.manage"));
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

  const secondArchive = await files.uploadFile(f.cv1, {
    contextVersion: ctx,
    relatedEntityType: "approved_project",
    relatedEntityId: created.id,
    filePurpose: "HISTORICAL_ARCHIVE",
    fileName: "thuyet-minh-2019.pdf",
    description: "Mô tả ban đầu",
    mimeType: "application/pdf",
    sizeBytes: 13,
    content: Buffer.from("%PDF-1.4\ntest")
  });
  const archiveUpdateCtx = (await projects.getProject(f.cv1, created.id)).viewerAuthorization.contextVersion;
  const updatedArchive = await files.updateFile(f.cv1, secondArchive.id, { description: "Mô tả đã cập nhật", contextVersion: archiveUpdateCtx });
  assert.equal(updatedArchive.description, "Mô tả đã cập nhật");
  const archiveHistories = await db.projectHistory.findMany({ where: { projectId: created.id }, orderBy: { createdAt: "asc" } });
  assert.ok(archiveHistories.some((h) => h.action === "project.historical-archive.upload"));
  assert.ok(archiveHistories.some((h) => h.action === "project.historical-archive.metadata"));

  await assert.rejects(
    () => files.updateFile(f.pi, secondArchive.id, { description: "PI sửa", contextVersion: archiveUpdateCtx }),
    (err) => err?.getStatus?.() === 403
  );
  await assert.rejects(
    () => files.uploadFile(f.cv2, {
      contextVersion: archiveUpdateCtx,
      relatedEntityType: "approved_project",
      relatedEntityId: created.id,
      filePurpose: "HISTORICAL_ARCHIVE",
      fileName: "cv2.pdf",
      mimeType: "application/pdf",
      sizeBytes: 13,
      content: Buffer.from("%PDF-1.4\ntest")
    }),
    (err) => err?.getStatus?.() === 403
  );
});

test("Epic 23: ApprovedProjectsController routes, query filters, and Excel security/validation edge cases", async () => {
  const f = await seedFixture("ctrl");
  const audit = new AuditLogService(db);
  const projects = new ApprovedProjectsService(db, audit);
  const historical = new HistoricalProjectsService(db, audit);
  const controller = new ApprovedProjectsController(projects, null, null, null, null, historical);

  await historical.createSingle(
    f.cv1,
    createHistoricalProjectPipe.transform({
      code: "CTRL-2020-01",
      title: "Đề tài kiểm thử controller",
      historicalYear: 2020,
      hostOrganizationUnitId: f.unit1.id,
      piName: "TS. Controller"
    })
  );
  const cvList = await controller.list({ currentUser: f.cv1 }, { origin: "", year: "2020" });
  assert.equal(cvList.canImportHistorical, true);
  assert.equal(cvList.projects.length, 1);

  const piList = await controller.list({ currentUser: f.pi }, { origin: "historical_import" });
  assert.equal(piList.canImportHistorical, false);

  await assert.rejects(() => controller.list({ currentUser: f.cv1 }, { origin: "invalid" }), (err) => err?.getStatus?.() === 400);
  await assert.rejects(() => controller.list({ currentUser: f.cv1 }, { year: "20a0" }), (err) => err?.getStatus?.() === 400);

  const headers = {};
  let sentBuffer = null;
  await controller.historicalTemplate({ currentUser: f.cv1 }, { setHeader: (k, v) => { headers[k] = v; }, send: (buf) => { sentBuffer = buf; } });
  assert.equal(headers["Content-Type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.match(headers["Content-Disposition"], /mau-nhap-de-tai-cac-nam-truoc\.xlsx/);
  assert.ok(Buffer.isBuffer(sentBuffer) && sentBuffer.length > 0);

  await assert.rejects(() => controller.previewHistoricalExcel({ currentUser: f.cv1 }, undefined), (err) => err?.getStatus?.() === 400);
  await assert.rejects(
    () => historical.commitExcelImport(f.pi, { originalname: "not-excel.txt", mimetype: "text/plain", size: 3, buffer: Buffer.from("bad") }, "all_or_nothing"),
    (err) => err?.getStatus?.() === 403
  );

  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("DeTaiNamTruoc");
  sheet.addRow(["Mã đề tài (*)", "Tên đề tài (*)", "Năm (*)", "Đơn vị (*)", "Trạng thái", "Chủ nhiệm (*)", "Tài khoản CN", "Thành viên", "Loại", "Lĩnh vực", "Tính chất", "Bắt đầu", "Kết thúc", "QĐ", "Duyệt", "Giải ngân", "Quyết toán", "Ghi chú"]);
  sheet.addRow(["ctrl-2020-01", "Trùng mã không phân biệt hoa thường", 2020, f.unit1.code, "closed", "TS. A", "", `${f.member.username}|${f.member.username}|INVALID_ROLE; B|${f.member.username}|TOPIC_MEMBER`, "", "", "", "", "", "", "150.000.000", "100.000.000", "90.000.000", ""]);
  sheet.addRow(["CTRL-2020-02", "Thiếu năm và vượt trần kinh phí", "", f.unit1.code, "closed", "TS. B", f.admin.username, "", "", "", "", "", "", "", "999999999999999", "0", "0", ""]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const preview = await historical.previewExcelImport(f.cv1, {
    originalname: "edge.xlsx",
    mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: buf.length,
    buffer: buf
  });
  assert.equal(preview.errorCount, 2);
  assert.ok(preview.rows[0].errors.some((e) => e.includes("đã tồn tại")));
  assert.ok(preview.rows[0].errors.some((e) => e.includes("Vai trò thành viên")));
  assert.ok(preview.rows[0].errors.some((e) => e.includes("Trùng tài khoản thành viên")));
  assert.equal(preview.rows[1].parsed.historicalYear, null);
  assert.ok(preview.rows[1].errors.some((e) => e.includes("Kinh phí duyệt")));
  assert.ok(preview.rows[1].errors.some((e) => e.includes("Không tìm thấy tài khoản Chủ nhiệm")));
});
