import "dotenv/config";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { AuditLogService } from "../dist/apps/api/auth/audit-log.service.js";
import { ManagementPortfoliosService } from "../dist/apps/api/management-portfolios/management-portfolios.service.js";
import { createManagementPortfolioPipe } from "../dist/apps/api/management-portfolios/management-portfolios.dto.js";
import { ResearchProposalsService } from "../dist/apps/api/research-proposals/research-proposals.service.js";
import { ProposalParticipationService } from "../dist/apps/api/research-proposals/proposal-participation.service.js";
import { ProposalReviewAccessService } from "../dist/apps/api/proposals-shared/proposal-review-access.service.js";
import { ProposalManagementOfficerService } from "../dist/apps/api/proposals-shared/proposal-management-officer.service.js";
import { proposalContextVersion } from "../dist/apps/api/proposals-shared/proposal-mutation.js";

let database;
let db;
let service;
let proposalService;
const originalUrl = process.env.DATABASE_URL;

before(async () => {
  database = await createMigratedDatabase("mgmt_portfolios");
  process.env.DATABASE_URL = database.url;
  db = new PrismaService();
  const auditLog = new AuditLogService(db);
  service = new ManagementPortfoliosService(db, auditLog);
  proposalService = new ResearchProposalsService(
    db,
    auditLog,
    new ProposalParticipationService(db),
    new ProposalReviewAccessService(db),
    new ProposalManagementOfficerService(db)
  );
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

async function makeReadyDraft(intakeId, owner, unit, title, proposalTypeCode, proposalNatureCode) {
  return db.researchProposal.create({
    data: {
      intakePeriodId: intakeId,
      ownerId: owner.id,
      hostOrganizationUnitId: unit.id,
      title,
      status: "draft",
      researchFieldCode: "f",
      proposalTypeCode,
      proposalNatureCode,
      startDate: new Date("2027-01-01"),
      endDate: new Date("2027-12-01"),
      objectives: "mục tiêu",
      summary: "tóm tắt",
      budgetMetadata: { amount: 1 }
    }
  });
}

async function ctxFor(proposalId) {
  return proposalContextVersion(await db.researchProposal.findUnique({ where: { id: proposalId } }));
}

test("15.2 Case 1: Đợt có CV active (D-038) luôn được ưu tiên dù có ManagementPortfolio khớp CV khác", async () => {
  const unit = await makeUnit("U152-1", "Đơn vị 15.2-1");
  await db.catalogItem.createMany({
    data: [
      { type: "proposal-type", code: "cap-152-1", name: "Cấp 15.2-1", status: "active" },
      { type: "proposal-nature", code: "tinh-152-1", name: "Tính chất 15.2-1", status: "active" }
    ]
  });

  const head = await makeUser("tp-152-1", "RESEARCH_MANAGEMENT_HEAD", unit);
  const pi = await makeUser("pi-152-1", "RESEARCHER_INTERNAL_USER", unit);
  const intakeOfficer = await makeUser("cv-dot-1", "RESEARCH_MANAGEMENT_STAFF", unit);
  const portfolioOfficer = await makeUser("cv-mang-1", "RESEARCH_MANAGEMENT_STAFF", unit);

  await service.create(head, {
    officerUserId: portfolioOfficer.id,
    proposalTypeCode: "cap-152-1",
    proposalNatureCode: "tinh-152-1"
  });

  const intake = await db.proposalIntakePeriod.create({
    data: {
      code: "DOT-15-2-1",
      title: "Đợt có CV",
      status: "open",
      startsAt: new Date("2026-01-01"),
      endsAt: new Date("2027-12-31"),
      requiredPackage: [],
      responsibleOfficerUserId: intakeOfficer.id,
      responsibleOfficerAssignedById: head.id
    }
  });

  const proposal = await makeReadyDraft(intake.id, pi, unit, "HS ưu tiên D-038", "cap-152-1", "tinh-152-1");
  await proposalService.submitProposal(pi, proposal.id, { contextVersion: await ctxFor(proposal.id) });

  const activeOfficers = await db.proposalManagementOfficer.findMany({
    where: { proposalId: proposal.id, status: "ACTIVE" }
  });
  assert.deepEqual(activeOfficers.map((r) => r.officerUserId), [intakeOfficer.id]);

  const audit = await db.auditLog.findFirst({
    where: { action: "assign-proposal-management-officer", targetEntityId: activeOfficers[0].id }
  });
  assert.ok(audit);
  assert.equal(JSON.parse(audit.reason).trigger, "submit-proposal");
});

test("15.2 Case 2: Đợt không có CV -> ưu tiên mảng độ cụ thể 2 hơn độ cụ thể 1, tăng version & gửi thông báo", async () => {
  const unit = await makeUnit("U152-2", "Đơn vị 15.2-2");
  await db.catalogItem.createMany({
    data: [
      { type: "proposal-type", code: "cap-152-2", name: "Cấp 15.2-2", status: "active" },
      { type: "proposal-nature", code: "tinh-152-2", name: "Tính chất 15.2-2", status: "active" }
    ]
  });

  const head = await makeUser("tp-152-2", "RESEARCH_MANAGEMENT_HEAD", unit);
  const pi = await makeUser("pi-152-2", "RESEARCHER_INTERNAL_USER", unit);
  const cvSpec1 = await makeUser("cv-spec1-2", "RESEARCH_MANAGEMENT_STAFF", unit);
  const cvSpec2 = await makeUser("cv-spec2-2", "RESEARCH_MANAGEMENT_STAFF", unit);

  // cvSpec1 khớp 1 tiêu chí (chỉ cấp), cvSpec2 khớp 2 tiêu chí (cấp + tính chất)
  await service.create(head, {
    officerUserId: cvSpec1.id,
    proposalTypeCode: "cap-152-2",
    proposalNatureCode: null
  });
  await service.create(head, {
    officerUserId: cvSpec2.id,
    proposalTypeCode: "cap-152-2",
    proposalNatureCode: "tinh-152-2"
  });

  const intake = await db.proposalIntakePeriod.create({
    data: {
      code: "DOT-15-2-2",
      title: "Đợt không CV",
      status: "open",
      startsAt: new Date("2026-01-01"),
      endsAt: new Date("2027-12-31"),
      requiredPackage: []
    }
  });

  const proposal = await makeReadyDraft(intake.id, pi, unit, "HS theo mảng 2 tiêu chí", "cap-152-2", "tinh-152-2");
  const beforeVersion = proposal.authorizationRelationshipVersion;

  await proposalService.submitProposal(pi, proposal.id, { contextVersion: await ctxFor(proposal.id) });

  const activeOfficers = await db.proposalManagementOfficer.findMany({
    where: { proposalId: proposal.id, status: "ACTIVE" }
  });
  assert.deepEqual(activeOfficers.map((r) => r.officerUserId), [cvSpec2.id]);

  const afterProposal = await db.researchProposal.findUnique({ where: { id: proposal.id } });
  assert.equal(afterProposal.authorizationRelationshipVersion, beforeVersion + 1);

  const audit = await db.auditLog.findFirst({
    where: { action: "assign-proposal-management-officer", targetEntityId: activeOfficers[0].id }
  });
  assert.ok(audit);
  assert.equal(audit.actorId, null);
  const parsedReason = JSON.parse(audit.reason);
  assert.equal(parsedReason.trigger, "submit-proposal-portfolio");
  assert.equal(parsedReason.specificity, 2);

  // Story 11.1: đúng 1 thông báo proposal.submitted cho CV vừa gán
  const notifs = await db.userNotification.findMany({ where: { userId: cvSpec2.id } });
  assert.deepEqual(notifs.map((n) => [n.type, n.sourceId]), [["proposal.submitted", proposal.id]]);
  assert.equal(await db.userNotification.count({ where: { userId: cvSpec1.id } }), 0);
});

test("15.2 Case 3: Cân bằng tải cùng độ cụ thể, loại trừ xung đột (owner/member/reviewer) & ngoài đơn vị, không khớp vẫn nộp được", async () => {
  const unitA = await makeUnit("U152-3A", "Đơn vị 15.2-3A");
  const unitB = await makeUnit("U152-3B", "Đơn vị 15.2-3B");
  await db.catalogItem.createMany({
    data: [
      { type: "proposal-type", code: "cap-152-3", name: "Cấp 15.2-3", status: "active" },
      { type: "proposal-nature", code: "tinh-152-3", name: "Tính chất 15.2-3", status: "active" },
      { type: "proposal-type", code: "cap-khong-khop", name: "Cấp không khớp", status: "active" }
    ]
  });

  const headA = await makeUser("tp-152-3a", "RESEARCH_MANAGEMENT_HEAD", unitA);
  const headB = await makeUser("tp-152-3b", "RESEARCH_MANAGEMENT_HEAD", unitB);
  const pi = await makeUser("pi-152-3", "RESEARCHER_INTERNAL_USER", unitA);

  // CV là owner/member/reviewer/ngoài đơn vị đều phải bị loại
  const cvBusy = await makeUser("cv-busy-3", "RESEARCH_MANAGEMENT_STAFF", unitA);
  const cvLessBusy = await makeUser("cv-less-3", "RESEARCH_MANAGEMENT_STAFF", unitA);
  const cvMember = await makeUser("cv-member-3", "RESEARCH_MANAGEMENT_STAFF", unitA);
  const cvReviewer = await makeUser("cv-reviewer-3", "RESEARCH_MANAGEMENT_STAFF", unitA);
  const cvOtherUnit = await makeUser("cv-other-3", "RESEARCH_MANAGEMENT_STAFF", unitB);

  for (const cv of [cvBusy, cvLessBusy, cvMember, cvReviewer]) {
    await service.create(headA, {
      officerUserId: cv.id,
      proposalTypeCode: "cap-152-3",
      proposalNatureCode: "tinh-152-3"
    });
  }
  await service.create(headB, {
    officerUserId: cvOtherUnit.id,
    proposalTypeCode: "cap-152-3",
    proposalNatureCode: "tinh-152-3"
  });

  const intake = await db.proposalIntakePeriod.create({
    data: {
      code: "DOT-15-2-3",
      title: "Đợt 15.2-3",
      status: "open",
      startsAt: new Date("2026-01-01"),
      endsAt: new Date("2027-12-31"),
      requiredPackage: []
    }
  });

  // Tạo tải ban đầu cho cvBusy (1 hồ sơ submitted đã có officer)
  const existingProp = await db.researchProposal.create({
    data: {
      intakePeriodId: intake.id,
      ownerId: pi.id,
      hostOrganizationUnitId: unitA.id,
      title: "HS đang xử lý sẵn",
      status: "submitted",
      submittedAt: new Date()
    }
  });
  await db.proposalManagementOfficer.create({
    data: {
      proposalId: existingProp.id,
      officerUserId: cvBusy.id,
      assignedById: headA.id,
      status: "ACTIVE",
      effectiveFrom: new Date(Date.now() - 60_000)
    }
  });

  // 1) Đánh dấu cvMember làm thành viên active, cvReviewer làm phản biện trên pConflict
  const pConflict = await makeReadyDraft(intake.id, pi, unitA, "HS cân bằng tải & xung đột", "cap-152-3", "tinh-152-3");
  await db.proposalMember.create({
    data: {
      proposalId: pConflict.id,
      userId: cvMember.id,
      name: cvMember.displayName,
      role: "TOPIC_MEMBER",
      participationRole: "TOPIC_MEMBER",
      status: "ACTIVE",
      effectiveFrom: new Date(Date.now() - 60_000),
      organization: unitA.name
    }
  });
  await db.proposalReviewAssignment.create({
    data: {
      proposalId: pConflict.id,
      reviewerUserId: cvReviewer.id,
      assignedById: headA.id,
      status: "assigned"
    }
  });

  // Mặc dù cvMember & cvReviewer có 0 hồ sơ nhưng bị xung đột; cvBusy có 1 hồ sơ -> chọn cvLessBusy (0 hồ sơ)
  await proposalService.submitProposal(pi, pConflict.id, { contextVersion: await ctxFor(pConflict.id) });
  const assignedConflict = await db.proposalManagementOfficer.findMany({
    where: { proposalId: pConflict.id, status: "ACTIVE" }
  });
  assert.deepEqual(assignedConflict.map((r) => r.officerUserId), [cvLessBusy.id]);

  // 2) Nếu chính CV là owner của hồ sơ, và chỉ mình CV đó khớp mảng -> loại bỏ owner, hồ sơ vẫn nộp thành công không CV
  const cvOwner = await makeUser("cv-owner-3", "RESEARCH_MANAGEMENT_STAFF", unitA);
  await service.create(headA, {
    officerUserId: cvOwner.id,
    proposalTypeCode: "cap-khong-khop",
    proposalNatureCode: null
  });
  const pSelfOwned = await makeReadyDraft(intake.id, cvOwner, unitA, "HS do CV tự nộp", "cap-khong-khop", "tinh-152-3");
  const submittedSelf = await proposalService.submitProposal(cvOwner, pSelfOwned.id, { contextVersion: await ctxFor(pSelfOwned.id) });
  assert.equal(submittedSelf.status, "submitted");
  assert.equal(await db.proposalManagementOfficer.count({ where: { proposalId: pSelfOwned.id, status: "ACTIVE" } }), 0);

  // 3) Hồ sơ không khớp mảng nào -> nộp thành công và không có CV
  const pNoMatch = await makeReadyDraft(intake.id, pi, unitA, "HS không khớp mảng", "cap-khong-co-cv", "tinh-khong-co-cv");
  const submittedNoMatch = await proposalService.submitProposal(pi, pNoMatch.id, { contextVersion: await ctxFor(pNoMatch.id) });
  assert.equal(submittedNoMatch.status, "submitted");
  assert.equal(await db.proposalManagementOfficer.count({ where: { proposalId: pNoMatch.id, status: "ACTIVE" } }), 0);
});

test("15.2 Case 4: assignUnassigned giao hàng loạt cân đối tải luỹ tiến, giữ nguyên HS đã có CV, đúng phạm vi đơn vị", async () => {
  const unitA = await makeUnit("U152-4A", "Đơn vị 15.2-4A");
  const unitB = await makeUnit("U152-4B", "Đơn vị 15.2-4B");
  await db.catalogItem.createMany({
    data: [
      { type: "proposal-type", code: "cap-152-4", name: "Cấp 15.2-4", status: "active" },
      { type: "proposal-nature", code: "tinh-152-4", name: "Tính chất 15.2-4", status: "active" }
    ]
  });

  const boardA = await makeUser("tp-152-4a", "RESEARCH_MANAGEMENT_HEAD", unitA);
  const pi = await makeUser("pi-152-4", "RESEARCHER_INTERNAL_USER", unitA);
  const cv1 = await makeUser("cv-an-4", "RESEARCH_MANAGEMENT_STAFF", unitA);
  const cv2 = await makeUser("cv-binh-4", "RESEARCH_MANAGEMENT_STAFF", unitA);
  const cvB = await makeUser("cv-unitb-4", "RESEARCH_MANAGEMENT_STAFF", unitB);
  const headB = await makeUser("tp-152-4b", "RESEARCH_MANAGEMENT_HEAD", unitB);

  await service.create(boardA, { officerUserId: cv1.id, proposalTypeCode: "cap-152-4", proposalNatureCode: "tinh-152-4" });
  await service.create(boardA, { officerUserId: cv2.id, proposalTypeCode: "cap-152-4", proposalNatureCode: "tinh-152-4" });
  await service.create(headB, { officerUserId: cvB.id, proposalTypeCode: "cap-152-4", proposalNatureCode: "tinh-152-4" });

  // Vai trò không phải TP/TB bị từ chối 403
  await assert.rejects(() => service.assignUnassigned(cv1), hasStatus(403));

  const intake = await db.proposalIntakePeriod.create({
    data: {
      code: "DOT-15-2-4",
      title: "Đợt 15.2-4",
      status: "open",
      startsAt: new Date("2026-01-01"),
      endsAt: new Date("2027-12-31"),
      requiredPackage: []
    }
  });

  const makeSubmitted = (title, unit, typeCode, natureCode, code = null, status = "submitted") =>
    db.researchProposal.create({
      data: {
        intakePeriodId: intake.id,
        ownerId: pi.id,
        hostOrganizationUnitId: unit.id,
        code,
        title,
        status,
        proposalTypeCode: typeCode,
        proposalNatureCode: natureCode,
        submittedAt: status === "draft" ? null : new Date()
      }
    });

  // Hồ sơ đã có CV (cv1 có sẵn 1 hồ sơ -> tải ban đầu cv1 = 1, cv2 = 0)
  const alreadyAssigned = await makeSubmitted("HS đã có CV", unitA, "cap-152-4", "tinh-152-4", "DX-EXIST");
  await db.proposalManagementOfficer.create({
    data: {
      proposalId: alreadyAssigned.id,
      officerUserId: cv1.id,
      assignedById: boardA.id,
      status: "ACTIVE",
      effectiveFrom: new Date(Date.now() - 60_000)
    }
  });

  // 3 hồ sơ chưa có CV khớp mảng trong unitA + 1 hồ sơ không khớp mảng + 1 nháp + 1 ngoài đơn vị
  const p1 = await makeSubmitted("HS bulk 1", unitA, "cap-152-4", "tinh-152-4", "DX-001");
  const p2 = await makeSubmitted("HS bulk 2", unitA, "cap-152-4", "tinh-152-4", "DX-002");
  const p3 = await makeSubmitted("HS bulk 3", unitA, "cap-152-4", "tinh-152-4", "DX-003", "under_review");
  const pSkip = await makeSubmitted("HS không khớp mảng", unitA, null, null, "DX-SKIP");
  const pDraft = await makeSubmitted("HS nháp", unitA, "cap-152-4", "tinh-152-4", null, "draft");
  const pUnitB = await makeSubmitted("HS đơn vị B", unitB, "cap-152-4", "tinh-152-4", "DX-B");

  const result = await service.assignUnassigned(boardA);
  assert.equal(result.assignedCount, 3);
  assert.equal(result.skippedCount, 1);
  assert.equal(result.assignments.length, 3);
  assert.deepEqual(
    result.assignments.map((a) => a.proposalCode),
    ["DX-001", "DX-002", "DX-003"]
  );

  // Tải luỹ tiến:
  // Đầu: cv1=1, cv2=0
  // p1 -> cv2 (cv2 thành 1)
  // p2 -> tie (cv1=1, cv2=1), tie-break theo tên ("cv-an-4" < "cv-binh-4") -> cv1 (cv1 thành 2)
  // p3 -> cv2 (cv2 thành 2)
  assert.deepEqual(
    result.assignments.map((a) => a.officerUserId),
    [cv2.id, cv1.id, cv2.id]
  );

  // Không gán đè hồ sơ đã có CV, không gán nháp, không gán ngoài đơn vị, không gán hồ sơ không khớp
  const existingOfficer = await db.proposalManagementOfficer.findMany({
    where: { proposalId: alreadyAssigned.id, status: "ACTIVE" }
  });
  assert.deepEqual(existingOfficer.map((o) => o.officerUserId), [cv1.id]);
  assert.equal(await db.proposalManagementOfficer.count({ where: { proposalId: pSkip.id } }), 0);
  assert.equal(await db.proposalManagementOfficer.count({ where: { proposalId: pDraft.id } }), 0);
  assert.equal(await db.proposalManagementOfficer.count({ where: { proposalId: pUnitB.id } }), 0);

  // Kiểm tra AuditLog & UserNotification cho các hồ sơ vừa gán
  const bulkOfficers = await db.proposalManagementOfficer.findMany({
    where: { proposalId: { in: [p1.id, p2.id, p3.id] }, status: "ACTIVE" }
  });
  assert.equal(bulkOfficers.length, 3);

  const bulkAudits = await db.auditLog.findMany({
    where: {
      action: "assign-proposal-management-officer",
      targetEntityId: { in: bulkOfficers.map((o) => o.id) }
    }
  });
  assert.equal(bulkAudits.length, 3);
  for (const audit of bulkAudits) {
    assert.equal(audit.actorId, boardA.id);
    assert.equal(JSON.parse(audit.reason).trigger, "bulk-assign-portfolio");
  }

  const cv1Notifs = await db.userNotification.findMany({
    where: { userId: cv1.id, type: "proposal.officer-assigned" }
  });
  const cv2Notifs = await db.userNotification.findMany({
    where: { userId: cv2.id, type: "proposal.officer-assigned" }
  });
  assert.deepEqual(cv1Notifs.map((n) => n.sourceId), [p2.id]);
  assert.deepEqual(new Set(cv2Notifs.map((n) => n.sourceId)), new Set([p1.id, p3.id]));
});
