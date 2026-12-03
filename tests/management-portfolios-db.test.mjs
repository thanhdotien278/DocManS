import "dotenv/config";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { AuditLogService } from "../dist/apps/api/auth/audit-log.service.js";
import { ManagementPortfoliosService } from "../dist/apps/api/management-portfolios/management-portfolios.service.js";
import { createManagementPortfolioPipe } from "../dist/apps/api/management-portfolios/management-portfolios.dto.js";

let database;
let db;
let service;
const originalUrl = process.env.DATABASE_URL;

before(async () => {
  database = await createMigratedDatabase("mgmt_portfolios");
  process.env.DATABASE_URL = database.url;
  db = new PrismaService();
  service = new ManagementPortfoliosService(db, new AuditLogService(db));
});

after(async () => {
  await db?.$disconnect();
  process.env.DATABASE_URL = originalUrl;
  await database?.drop();
});

const hasStatus = (code) => (error) => (error.status ?? error.getStatus?.()) === code;

async function makeUnit(code, name) {
  return db.organizationUnit.create({ data: { code, name } });
}

async function makeUser(username, systemRole, unit, status = "active") {
  const user = await db.user.create({
    data: {
      username,
      usernameKey: username.toLowerCase(),
      displayName: username,
      passwordHash: "x",
      status,
      systemRole,
      unit: unit.name,
      organizationScopes: { create: [{ organizationUnitId: unit.id, isPrimary: true }] }
    }
  });
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    systemRole,
    unit: unit.name,
    organizationScopes: [{ id: unit.id, code: unit.code, name: unit.name }]
  };
}

test("15.1: TP/TB CRUD mảng phụ trách, ràng buộc catalog/trùng/soft-revoke, đếm hồ sơ-đề tài và chặn 403", async () => {
  const unitA = await makeUnit("UNIT-A", "Phòng A");
  const unitB = await makeUnit("UNIT-B", "Phòng B");

  await db.catalogItem.createMany({
    data: [
      { type: "proposal-type", code: "academy-level", name: "Cấp Học viện", status: "active" },
      { type: "proposal-type", code: "grassroots", name: "Cấp Cơ sở", status: "active" },
      { type: "proposal-type", code: "retired-level", name: "Cấp Đã xoá", status: "inactive" },
      { type: "proposal-nature", code: "military", name: "Quân sự", status: "active" },
      { type: "proposal-nature", code: "civil", name: "Dân sự", status: "active" }
    ]
  });

  const headA = await makeUser("tp-a", "RESEARCH_MANAGEMENT_HEAD", unitA);
  const boardA = await makeUser("tb-a", "RESEARCH_BOARD_HEAD", unitA);
  const headB = await makeUser("tp-b", "RESEARCH_MANAGEMENT_HEAD", unitB);
  const staffA1 = await makeUser("cv-a1", "RESEARCH_MANAGEMENT_STAFF", unitA);
  const staffA2 = await makeUser("cv-a2", "RESEARCH_MANAGEMENT_STAFF", unitA);
  const staffDisabled = await makeUser("cv-disabled", "RESEARCH_MANAGEMENT_STAFF", unitA, "disabled");
  const staffB = await makeUser("cv-b", "RESEARCH_MANAGEMENT_STAFF", unitB);
  const deputyA = await makeUser("pp-a", "RESEARCH_MANAGEMENT_DEPUTY_HEAD", unitA);
  const researcherA = await makeUser("ncv-a", "RESEARCHER_INTERNAL_USER", unitA);
  const sysAdmin = await makeUser("qt-a", "SYSTEM_ADMIN", unitA);

  // 1. TP/TB tạo mảng chỉ cấp, chỉ tính chất, cả hai + ghi AuditLog
  const onlyType = await service.create(headA, {
    officerUserId: staffA1.id,
    proposalTypeCode: "academy-level",
    proposalNatureCode: ""
  });
  assert.equal(onlyType.portfolio.proposalTypeCode, "academy-level");
  assert.equal(onlyType.portfolio.proposalTypeLabel, "Cấp Học viện");
  assert.equal(onlyType.portfolio.proposalNatureCode, null);
  assert.equal(onlyType.portfolio.proposalNatureLabel, null);

  const onlyNature = await service.create(boardA, {
    officerUserId: staffA1.id,
    proposalTypeCode: null,
    proposalNatureCode: "military"
  });
  assert.equal(onlyNature.portfolio.proposalTypeCode, null);
  assert.equal(onlyNature.portfolio.proposalNatureCode, "military");
  assert.equal(onlyNature.portfolio.proposalNatureLabel, "Quân sự");

  const both = await service.create(headA, {
    officerUserId: staffA2.id,
    proposalTypeCode: "grassroots",
    proposalNatureCode: "civil"
  });
  assert.equal(both.portfolio.proposalTypeCode, "grassroots");
  assert.equal(both.portfolio.proposalNatureCode, "civil");

  const createAudits = await db.auditLog.findMany({
    where: {
      action: "create-management-portfolio",
      targetEntityId: { in: [onlyType.portfolio.id, onlyNature.portfolio.id, both.portfolio.id] }
    }
  });
  assert.equal(createAudits.length, 3);

  // Kiểm tra pipe chuẩn hoá chuỗi rỗng thành null
  const piped = createManagementPortfolioPipe.transform({
    officerUserId: ` ${staffA1.id} `,
    proposalTypeCode: "  ",
    proposalNatureCode: " military "
  });
  assert.deepEqual(piped, {
    officerUserId: staffA1.id,
    proposalTypeCode: null,
    proposalNatureCode: "military"
  });

  // 2. Chặn mảng rỗng (400), mã catalog không hợp lệ (400), trùng mảng active (409)
  await assert.rejects(
    () => service.create(headA, { officerUserId: staffA1.id, proposalTypeCode: null, proposalNatureCode: "   " }),
    hasStatus(400)
  );
  await assert.rejects(
    () => service.create(headA, { officerUserId: staffA1.id, proposalTypeCode: "nonexistent", proposalNatureCode: null }),
    hasStatus(400)
  );
  await assert.rejects(
    () => service.create(headA, { officerUserId: staffA1.id, proposalTypeCode: "retired-level", proposalNatureCode: null }),
    hasStatus(400)
  );
  await assert.rejects(
    () => service.create(headA, { officerUserId: staffA1.id, proposalTypeCode: null, proposalNatureCode: "unknown-nature" }),
    hasStatus(400)
  );
  await assert.rejects(
    () => service.create(headA, { officerUserId: staffDisabled.id, proposalTypeCode: "academy-level", proposalNatureCode: null }),
    hasStatus(400)
  );
  // Trùng cả trường hợp 1 cột NULL (chứng minh partial unique index hoạt động)
  await assert.rejects(
    () => service.create(headA, { officerUserId: staffA1.id, proposalTypeCode: "academy-level", proposalNatureCode: null }),
    hasStatus(409)
  );
  await assert.rejects(
    () => service.create(headA, { officerUserId: staffA2.id, proposalTypeCode: "grassroots", proposalNatureCode: "civil" }),
    hasStatus(409)
  );

  // 3. Soft-revoke thành công và tạo lại sau khi gỡ được
  const revoked = await service.revoke(headA, onlyType.portfolio.id);
  assert.deepEqual(revoked, { ok: true });

  const revokedRow = await db.managementPortfolio.findUnique({ where: { id: onlyType.portfolio.id } });
  assert.ok(revokedRow.revokedAt instanceof Date);
  assert.equal(revokedRow.revokedById, headA.id);

  const revokeAudit = await db.auditLog.findFirst({
    where: { action: "revoke-management-portfolio", targetEntityId: onlyType.portfolio.id }
  });
  assert.ok(revokeAudit);

  // Gỡ lại lần nữa -> 404
  await assert.rejects(() => service.revoke(headA, onlyType.portfolio.id), hasStatus(404));

  // Tạo lại mảng đã gỡ -> thành công
  const recreated = await service.create(headA, {
    officerUserId: staffA1.id,
    proposalTypeCode: "academy-level",
    proposalNatureCode: null
  });
  assert.notEqual(recreated.portfolio.id, onlyType.portfolio.id);

  // 4. Kiểm chứng list: đếm activeProposalCount, activeProjectCount, unassignedCount và catalogs
  const intake = await db.proposalIntakePeriod.create({
    data: {
      code: "DOT-15-1",
      title: "Đợt 15.1",
      startsAt: new Date("2026-01-01"),
      endsAt: new Date("2027-01-01"),
      requiredPackage: []
    }
  });

  const makeProposal = (title, status, hostUnit = unitA) =>
    db.researchProposal.create({
      data: {
        intakePeriodId: intake.id,
        ownerId: researcherA.id,
        hostOrganizationUnitId: hostUnit.id,
        title,
        status,
        submittedAt: status === "draft" ? null : new Date()
      }
    });

  const pActive1 = await makeProposal("HS active 1", "submitted");
  const pActive2 = await makeProposal("HS active 2", "under_review");
  const pDraft = await makeProposal("HS draft", "draft");
  const pApproved = await makeProposal("HS approved", "approved");
  const pRejected = await makeProposal("HS rejected", "rejected");
  const pUnassigned1 = await makeProposal("HS chưa phân công 1", "submitted");
  const pUnassignedEnded = await makeProposal("HS CV đã kết thúc", "under_review");
  const pUnassignedExpired = await makeProposal("HS CV hết hạn hiệu lực", "under_review");
  await makeProposal("HS đơn vị B chưa phân công", "submitted", unitB);

  const past = new Date(Date.now() - 86_400_000);
  const future = new Date(Date.now() + 86_400_000);

  // Gán staffA1 cho pActive1, pApproved (không đếm), pDraft (không đếm), pRejected (không đếm)
  await db.proposalManagementOfficer.createMany({
    data: [
      { proposalId: pActive1.id, officerUserId: staffA1.id, assignedById: headA.id, status: "ACTIVE", effectiveFrom: past },
      { proposalId: pApproved.id, officerUserId: staffA1.id, assignedById: headA.id, status: "ACTIVE", effectiveFrom: past },
      { proposalId: pDraft.id, officerUserId: staffA1.id, assignedById: headA.id, status: "ACTIVE", effectiveFrom: past },
      { proposalId: pRejected.id, officerUserId: staffA1.id, assignedById: headA.id, status: "ACTIVE", effectiveFrom: past },
      { proposalId: pActive2.id, officerUserId: staffA2.id, assignedById: headA.id, status: "ACTIVE", effectiveFrom: past, effectiveUntil: future },
      // Phân công đã hết effectiveUntil cho staffA1 -> không đếm cho staffA1 và tính là unassigned
      { proposalId: pUnassignedExpired.id, officerUserId: staffA1.id, assignedById: headA.id, status: "ACTIVE", effectiveFrom: past, effectiveUntil: past },
      // pUnassignedEnded chỉ có phân công đã ENDED -> tính là unassigned
      { proposalId: pUnassignedEnded.id, officerUserId: staffA1.id, assignedById: headA.id, status: "ENDED", effectiveFrom: past, effectiveUntil: past }
    ]
  });

  // Đề tài được duyệt cho staffA1 (executing - đếm) và completed (không đếm)
  const subEvent = await db.proposalSubmissionEvent.create({
    data: { proposalId: pApproved.id, actorId: researcherA.id, fromStatus: "draft", toStatus: "submitted", snapshot: {} }
  });
  const decision = await db.proposalDecision.create({
    data: { proposalId: pApproved.id, decision: "approved", decidedById: headA.id, fromStatus: "under_review", toStatus: "approved" }
  });
  const projExec = await db.approvedProject.create({
    data: {
      proposalId: pApproved.id,
      sourceSubmissionEventId: subEvent.id,
      sourceDecisionId: decision.id,
      hostOrganizationUnitId: unitA.id,
      title: "Đề tài đang thực hiện",
      scopeSnapshot: {},
      status: "executing",
      createdById: staffA1.id
    }
  });
  const pApproved2 = await makeProposal("HS approved 2", "approved");
  const subEvent2 = await db.proposalSubmissionEvent.create({
    data: { proposalId: pApproved2.id, actorId: researcherA.id, fromStatus: "draft", toStatus: "submitted", snapshot: {} }
  });
  const decision2 = await db.proposalDecision.create({
    data: { proposalId: pApproved2.id, decision: "approved", decidedById: headA.id, fromStatus: "under_review", toStatus: "approved" }
  });
  const projCompleted = await db.approvedProject.create({
    data: {
      proposalId: pApproved2.id,
      sourceSubmissionEventId: subEvent2.id,
      sourceDecisionId: decision2.id,
      hostOrganizationUnitId: unitA.id,
      title: "Đề tài đã nghiệm thu",
      scopeSnapshot: {},
      status: "accepted",
      createdById: staffA1.id
    }
  });
  await db.projectManagementOfficer.createMany({
    data: [
      { projectId: projExec.id, officerUserId: staffA1.id, assignedById: headA.id, status: "ACTIVE", effectiveFrom: past },
      { projectId: projCompleted.id, officerUserId: staffA1.id, assignedById: headA.id, status: "ACTIVE", effectiveFrom: past }
    ]
  });

  const listed = await service.list(headA);
  assert.equal(listed.unassignedCount, 3, "pUnassigned1, pUnassignedEnded và pUnassignedExpired trong UNIT-A");
  assert.deepEqual(
    listed.catalogs.levels.map((l) => l.code),
    ["grassroots", "academy-level"]
  );
  assert.deepEqual(
    listed.catalogs.natures.map((n) => n.code),
    ["civil", "military"]
  );

  // Chỉ lấy CV active thuộc UNIT-A (cv-a1, cv-a2), không lấy cv-disabled hay cv-b
  assert.deepEqual(
    listed.officers.map((o) => o.username),
    ["cv-a1", "cv-a2"]
  );
  const cvA1 = listed.officers.find((o) => o.username === "cv-a1");
  const cvA2 = listed.officers.find((o) => o.username === "cv-a2");
  assert.equal(cvA1.activeProposalCount, 1);
  assert.equal(cvA1.activeProjectCount, 1);
  assert.equal(cvA1.portfolios.length, 2);
  assert.equal(cvA2.activeProposalCount, 1);
  assert.equal(cvA2.activeProjectCount, 0);
  assert.equal(cvA2.portfolios.length, 1);

  // 5. Từ chối 403 với các vai trò không phải TP/TB và TP ngoài đơn vị
  for (const denied of [staffA1, researcherA, deputyA, sysAdmin]) {
    await assert.rejects(() => service.list(denied), hasStatus(403));
    await assert.rejects(
      () => service.create(denied, { officerUserId: staffA1.id, proposalTypeCode: "grassroots", proposalNatureCode: null }),
      hasStatus(403)
    );
    await assert.rejects(() => service.revoke(denied, recreated.portfolio.id), hasStatus(403));
  }

  // TP ngoài đơn vị không được tạo/gỡ cho CV đơn vị A, và khi list chỉ thấy CV đơn vị B
  await assert.rejects(
    () => service.create(headB, { officerUserId: staffA1.id, proposalTypeCode: "grassroots", proposalNatureCode: null }),
    hasStatus(403)
  );
  await assert.rejects(() => service.revoke(headB, recreated.portfolio.id), hasStatus(403));
  const listedB = await service.list(headB);
  assert.deepEqual(
    listedB.officers.map((o) => o.username),
    ["cv-b"]
  );
  assert.equal(listedB.unassignedCount, 1);
  assert.ok(pUnassigned1.id);
  assert.ok(staffB.id);
});
