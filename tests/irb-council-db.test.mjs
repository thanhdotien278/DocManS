import "dotenv/config";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { IRB_COUNCIL_STRUCTURE } from "../dist/apps/api/proposals-shared/council-formation.js";
import { AuditLogService } from "../dist/apps/api/auth/audit-log.service.js";
import { ApprovedProjectsService } from "../dist/apps/api/approved-projects/approved-projects.service.js";
import { EthicsDossiersService } from "../dist/apps/api/approved-projects/ethics-dossiers.service.js";
import { IrbCouncilService } from "../dist/apps/api/approved-projects/irb-council.service.js";
import { projectContextVersion } from "../dist/apps/api/approved-projects/project-capability-v1.js";
import { irbCouncilDraftPipe, irbCouncilInvitePipe, irbCouncilRespondPipe, projectWithdrawPipe } from "../dist/apps/api/approved-projects/approved-projects.dto.js";
import { FilesService } from "../dist/apps/api/modules/files/files.service.js";
import { ProposalParticipationService } from "../dist/apps/api/research-proposals/proposal-participation.service.js";
import { ProposalReviewAccessService } from "../dist/apps/api/proposals-shared/proposal-review-access.service.js";

// Story 22.1: kiểm tra lược đồ dữ liệu IRB, ràng buộc duy nhất và trigger PostgreSQL chống sửa/xoá bằng chứng.
let database;
let db;
const originalUrl = process.env.DATABASE_URL;

before(async () => {
  database = await createMigratedDatabase("irb_council_foundation");
  process.env.DATABASE_URL = database.url;
  db = new PrismaService();
});

after(async () => {
  await db?.$disconnect();
  process.env.DATABASE_URL = originalUrl;
  await database?.drop();
});

async function seedProjectFixture(code) {
  const org = await db.organizationUnit.create({ data: { code, name: `Đơn vị ${code}` } });
  const makeUser = async (name, systemRole) => {
    const username = `${name}-${code}`;
    return db.user.create({
      data: {
        username,
        usernameKey: username.toLowerCase(),
        displayName: name,
        passwordHash: "x",
        status: "active",
        systemRole,
        unit: org.name
      }
    });
  };
  const pi = await makeUser("pi", "RESEARCHER_INTERNAL_USER");
  const head = await makeUser("head", "RESEARCH_MANAGEMENT_HEAD");
  const reviewer = await makeUser("reviewer", "RESEARCHER_INTERNAL_USER");
  const secretary = await makeUser("secretary", "RESEARCHER_INTERNAL_USER");
  const director = await makeUser("director", "LEADERSHIP_APPROVAL_AUTHORITY");

  const intake = await db.proposalIntakePeriod.create({
    data: { code: `DOT-${code}`, title: "Đợt", startsAt: new Date("2026-01-01"), endsAt: new Date("2027-01-01"), requiredPackage: [] }
  });
  const proposal = await db.researchProposal.create({
    data: { intakePeriodId: intake.id, ownerId: pi.id, hostOrganizationUnitId: org.id, title: `Đề tài ${code}`, status: "approved", submittedAt: new Date() }
  });
  const event = await db.proposalSubmissionEvent.create({
    data: { proposalId: proposal.id, actorId: pi.id, fromStatus: "draft", toStatus: "submitted", snapshot: {} }
  });
  const decision = await db.proposalDecision.create({
    data: { proposalId: proposal.id, decision: "approved", decidedById: head.id, fromStatus: "under_review", toStatus: "approved" }
  });
  const project = await db.approvedProject.create({
    data: {
      proposalId: proposal.id,
      sourceSubmissionEventId: event.id,
      sourceDecisionId: decision.id,
      hostOrganizationUnitId: org.id,
      title: `Đề tài ${code}`,
      scopeSnapshot: { title: `Đề tài ${code}` },
      status: "executing",
      startDate: new Date("2026-01-01"),
      endDate: new Date("2028-01-01"),
      createdById: head.id
    }
  });
  const dossier = await db.ethicsDossier.create({
    data: {
      projectId: project.id,
      applicantUserId: pi.id,
      hostOrganizationUnitId: org.id,
      status: "submitted",
      sections: {},
      sourceContext: {},
      createdById: pi.id
    }
  });
  return { pi, head, reviewer, secretary, director, project, dossier };
}

test("Story 22.1: IRB_COUNCIL_STRUCTURE matches D-IRB-1", () => {
  assert.deepEqual(IRB_COUNCIL_STRUCTURE(5), { council_chair: 1, reviewer: 2, committee_member: 1, council_secretary: 1 });
  assert.deepEqual(IRB_COUNCIL_STRUCTURE(7), { council_chair: 1, reviewer: 2, committee_member: 3, council_secretary: 1 });
});

test("Story 22.1: triggers reject UPDATE/DELETE on submitted IrbReview and finalized IrbConclusion, and enforce UNIQUE constraints", async () => {
  const { pi, head, reviewer, secretary, director, project, dossier } = await seedProjectFixture("22-1");

  const supplement = await db.ethicsDossierSupplementRequest.create({
    data: {
      dossierId: dossier.id,
      projectId: project.id,
      version: 1,
      source: "staff_check",
      requestedById: head.id,
      reason: "Bổ sung mô tả cỡ mẫu",
      deadline: new Date("2027-02-01T00:00:00.000Z")
    }
  });
  assert.equal(supplement.source, "staff_check");

  const council = await db.irbCouncil.create({
    data: {
      projectId: project.id,
      roundNumber: 1,
      dossierVersion: 1,
      status: "established",
      plannedMeetingDate: new Date("2026-12-20"),
      establishedAt: new Date(),
      createdById: head.id
    }
  });

  const reviewerSeat = await db.irbCouncilMember.create({
    data: {
      councilId: council.id,
      projectId: project.id,
      userId: reviewer.id,
      councilRole: "reviewer",
      invitationStatus: "accepted",
      invitedById: head.id
    }
  });

  // EthicsDossier.supplementDeadline (AC 1)
  const updatedDossier = await db.ethicsDossier.update({
    where: { id: dossier.id },
    data: { supplementDeadline: new Date("2027-02-15T00:00:00.000Z") }
  });
  assert.equal(updatedDossier.supplementDeadline?.toISOString(), "2027-02-15T00:00:00.000Z");

  // Draft review có thể sửa hoặc xoá bình thường; khi đã submitted thì trigger chặn UPDATE, hạ status và DELETE.
  const deletableReviewSeat = await db.irbCouncilMember.create({
    data: {
      councilId: council.id,
      projectId: project.id,
      userId: pi.id,
      councilRole: "committee_member",
      invitationStatus: "accepted",
      invitedById: head.id
    }
  });
  const draftReview = await db.irbReview.create({
    data: {
      councilId: council.id,
      memberId: deletableReviewSeat.id,
      projectId: project.id,
      reviewerUserId: pi.id,
      dossierVersion: 1,
      status: "draft",
      comment: "Nháp có thể xoá"
    }
  });
  await db.irbReview.delete({ where: { id: draftReview.id } });
  await db.irbCouncilMember.delete({ where: { id: deletableReviewSeat.id } });

  const review = await db.irbReview.create({
    data: {
      councilId: council.id,
      memberId: reviewerSeat.id,
      projectId: project.id,
      reviewerUserId: reviewer.id,
      dossierVersion: 1,
      status: "draft",
      comment: "Nháp"
    }
  });
  await db.irbReview.update({
    where: { id: review.id },
    data: { recommendation: "approved", comment: "Đủ điều kiện đạo đức", status: "submitted", submittedAt: new Date() }
  });

  await assert.rejects(
    () => db.irbReview.update({ where: { id: review.id }, data: { comment: "Sửa lén" } }),
    /submitted irb reviews are immutable/
  );
  await assert.rejects(
    () => db.irbReview.update({ where: { id: review.id }, data: { status: "draft" } }),
    /submitted irb reviews are immutable/
  );
  await assert.rejects(
    () => db.irbReview.delete({ where: { id: review.id } }),
    /submitted irb reviews are immutable/
  );

  // Unique (council_id, member_id) trên irb_reviews
  await assert.rejects(
    () => db.irbReview.create({
      data: {
        councilId: council.id,
        memberId: reviewerSeat.id,
        projectId: project.id,
        reviewerUserId: reviewer.id,
        dossierVersion: 1
      }
    }),
    (err) => err?.code === "P2002"
  );

  // Draft conclusion có thể sửa hoặc xoá; khi finalized thì trigger chặn UPDATE, hạ status và DELETE.
  const draftConclusion = await db.irbConclusion.create({
    data: {
      councilId: council.id,
      projectId: project.id,
      revision: 99,
      dossierVersion: 1,
      decision: "approved",
      riskLevel: "minimal",
      researchSubjects: "Nháp xoá",
      meetingDate: new Date("2026-12-20"),
      summaryComment: "Nháp có thể xoá",
      status: "draft",
      createdById: secretary.id
    }
  });
  await db.irbConclusion.delete({ where: { id: draftConclusion.id } });

  const conclusion = await db.irbConclusion.create({
    data: {
      councilId: council.id,
      projectId: project.id,
      revision: 1,
      dossierVersion: 1,
      decision: "approved",
      riskLevel: "minimal",
      researchSubjects: "Bệnh nhân nội trú",
      meetingDate: new Date("2026-12-20"),
      summaryComment: "Nháp kết luận",
      status: "draft",
      createdById: secretary.id
    }
  });
  await db.irbConclusion.update({
    where: { id: conclusion.id },
    data: { summaryComment: "Đồng ý thông qua", status: "finalized", finalizedById: secretary.id, finalizedAt: new Date() }
  });

  await assert.rejects(
    () => db.irbConclusion.update({ where: { id: conclusion.id }, data: { summaryComment: "Sửa kết luận đã chốt" } }),
    /finalized irb conclusions are immutable/
  );
  await assert.rejects(
    () => db.irbConclusion.update({ where: { id: conclusion.id }, data: { status: "draft" } }),
    /finalized irb conclusions are immutable/
  );
  await assert.rejects(
    () => db.irbConclusion.delete({ where: { id: conclusion.id } }),
    /finalized irb conclusions are immutable/
  );

  // Unique (council_id, revision) trên irb_conclusions
  await assert.rejects(
    () => db.irbConclusion.create({
      data: {
        councilId: council.id,
        projectId: project.id,
        revision: 1,
        dossierVersion: 1,
        decision: "approved",
        riskLevel: "minimal",
        researchSubjects: "Trùng revision",
        meetingDate: new Date("2026-12-20"),
        summaryComment: "Trùng",
        status: "draft",
        createdById: secretary.id
      }
    }),
    (err) => err?.code === "P2002"
  );

  // Unique certificate_number trên irb_certificates
  const cert = await db.irbCertificate.create({
    data: {
      certificateNumber: "IRB-DOCMANS-2026-001",
      projectId: project.id,
      councilId: council.id,
      conclusionId: conclusion.id,
      dossierVersion: 1,
      issuedById: director.id,
      signerTitle: "GIÁM ĐỐC",
      issuedAt: new Date("2026-12-21T00:00:00.000Z"),
      validFrom: new Date("2026-12-21T00:00:00.000Z"),
      validUntil: new Date("2028-01-01T00:00:00.000Z"),
      snapshot: { piName: pi.displayName }
    }
  });
  assert.equal(cert.certificateNumber, "IRB-DOCMANS-2026-001");

  const secondCouncil = await db.irbCouncil.create({
    data: { projectId: project.id, roundNumber: 2, dossierVersion: 2, status: "established", createdById: head.id }
  });
  const secondConclusion = await db.irbConclusion.create({
    data: {
      councilId: secondCouncil.id,
      projectId: project.id,
      revision: 1,
      dossierVersion: 2,
      decision: "approved",
      riskLevel: "low",
      researchSubjects: "Mẫu sinh học",
      meetingDate: new Date("2026-12-22"),
      summaryComment: "Thông qua",
      status: "finalized",
      createdById: secretary.id,
      finalizedById: secretary.id,
      finalizedAt: new Date()
    }
  });

  await assert.rejects(
    () => db.irbCertificate.create({
      data: {
        certificateNumber: "IRB-DOCMANS-2026-001",
        projectId: project.id,
        councilId: secondCouncil.id,
        conclusionId: secondConclusion.id,
        dossierVersion: 2,
        issuedById: director.id,
        signerTitle: "GIÁM ĐỐC",
        issuedAt: new Date("2026-12-22T00:00:00.000Z"),
        validFrom: new Date("2026-12-22T00:00:00.000Z"),
        validUntil: new Date("2028-01-01T00:00:00.000Z"),
        snapshot: {}
      }
    }),
    (err) => err?.code === "P2002"
  );

  // Story 22.1 (I-01): SQL migration chuẩn hóa council_formation.IRB cũ (memberCount = 3 -> 5)
  await db.systemParameter.upsert({
    where: { key: "council_formation.IRB" },
    create: {
      key: "council_formation.IRB",
      value: JSON.stringify({ allowedRoles: ["RESEARCH_MANAGEMENT_HEAD"], memberCount: 3 }),
      label: "Hội đồng đạo đức (IRB)"
    },
    update: { value: JSON.stringify({ allowedRoles: ["RESEARCH_MANAGEMENT_HEAD"], memberCount: 3 }) }
  });
  const normalizeSql = readFileSync(
    new URL("../apps/api/prisma/migrations/20261209020000_normalize_legacy_irb_council_config/migration.sql", import.meta.url),
    "utf8"
  );
  await db.$executeRawUnsafe(normalizeSql);
  const normalizedRow = await db.systemParameter.findUnique({ where: { key: "council_formation.IRB" } });
  assert.deepEqual(JSON.parse(normalizedRow.value), { allowedRoles: ["RESEARCH_MANAGEMENT_HEAD"], memberCount: 5 });
  await db.systemParameter.delete({ where: { key: "council_formation.IRB" } });
});

const coded = (httpStatus, code) => (error) => error.getStatus?.() === httpStatus && (code === undefined || error.response?.code === code);

async function seedIrbFixture(code, config = { allowedRoles: ["RESEARCH_MANAGEMENT_HEAD", "RESEARCH_BOARD_HEAD"], memberCount: 5 }) {
  await db.systemParameter.upsert({
    where: { key: "council_formation.IRB" },
    create: { key: "council_formation.IRB", value: JSON.stringify(config), label: "Hội đồng đạo đức (IRB)" },
    update: { value: JSON.stringify(config) }
  });
  await db.user.updateMany({ where: { systemRole: "RESEARCH_BOARD_HEAD" }, data: { status: "disabled" } });
  const org = await db.organizationUnit.create({ data: { code, name: `Đơn vị ${code}` } });
  let seq = 0;
  const make = async (name, systemRole, { scoped = true, profile = false, status = "active" } = {}) => {
    const username = `${name}${seq++}-${code}`;
    const user = await db.user.create({
      data: {
        username,
        usernameKey: username.toLowerCase(),
        displayName: name,
        passwordHash: "x",
        status,
        systemRole,
        unit: org.name,
        ...(scoped ? { organizationScopes: { create: [{ organizationUnitId: org.id, isPrimary: true }] } } : {})
      }
    });
    if (profile) {
      await db.researcherProfile.create({
        data: {
          managementOrganizationUnitId: org.id,
          linkedUserId: user.id,
          fullName: name,
          fullNameKey: `${name}-${username}`.toLowerCase(),
          createdById: user.id,
          updatedById: user.id
        }
      });
    }
    return { id: user.id, username, displayName: name, systemRole, unit: org.name, organizationScopes: scoped ? [{ id: org.id, code: org.code, name: org.name }] : [] };
  };

  const people = {
    staff: await make("Chuyên viên", "RESEARCH_MANAGEMENT_STAFF", { profile: true }),
    board: await make("Trưởng ban", "RESEARCH_BOARD_HEAD", { profile: true }),
    head: await make("Trưởng phòng", "RESEARCH_MANAGEMENT_HEAD", { profile: true }),
    pi: await make("Chủ nhiệm", "RESEARCHER_INTERNAL_USER", { profile: true }),
    member: await make("Thành viên đề tài", "RESEARCHER_INTERNAL_USER", { profile: true }),
    topicSecretary: await make("Thư ký đề tài", "RESEARCHER_INTERNAL_USER", { profile: true }),
    admin: await make("Quản trị", "SYSTEM_ADMIN", { profile: true }),
    noProfile: await make("Chưa có lý lịch", "RESEARCHER_INTERNAL_USER", { scoped: false, profile: false }),
    inactive: await make("Ngừng hoạt động", "RESEARCHER_INTERNAL_USER", { scoped: false, profile: true, status: "disabled" })
  };
  const candidate = (name, opts = {}) => make(name, "RESEARCHER_INTERNAL_USER", { scoped: false, profile: true, ...opts });

  const intake = await db.proposalIntakePeriod.create({
    data: { code: `DOT-${code}`, title: "Đợt IRB", startsAt: new Date("2026-01-01"), endsAt: new Date("2027-01-01"), requiredPackage: [] }
  });
  const proposal = await db.researchProposal.create({
    data: { code: `PRJ-${code}`, intakePeriodId: intake.id, ownerId: people.pi.id, hostOrganizationUnitId: org.id, title: `Đề tài IRB ${code}`, status: "approved", submittedAt: new Date() }
  });
  const event = await db.proposalSubmissionEvent.create({
    data: { proposalId: proposal.id, actorId: people.pi.id, fromStatus: "draft", toStatus: "submitted", snapshot: {} }
  });
  const decision = await db.proposalDecision.create({
    data: { proposalId: proposal.id, decision: "approved", decidedById: people.head.id, fromStatus: "under_review", toStatus: "approved" }
  });
  const project = await db.approvedProject.create({
    data: {
      code: `PRJ-${code}`,
      proposalId: proposal.id,
      sourceSubmissionEventId: event.id,
      sourceDecisionId: decision.id,
      hostOrganizationUnitId: org.id,
      title: `Đề tài IRB ${code}`,
      scopeSnapshot: { title: `Đề tài IRB ${code}` },
      status: "executing",
      startDate: new Date("2026-01-01"),
      endDate: new Date("2028-01-01"),
      createdById: people.head.id
    }
  });
  const since = new Date(Date.now() - 86400000);
  for (const [key, role] of [["pi", "TOPIC_PI"], ["member", "TOPIC_MEMBER"], ["topicSecretary", "TOPIC_SECRETARY"]]) {
    await db.approvedProjectMember.create({
      data: { projectId: project.id, userId: people[key].id, name: people[key].displayName, role, participationRole: role, status: "ACTIVE", effectiveFrom: since, createdById: people.head.id }
    });
  }
  await db.projectManagementOfficer.create({
    data: { projectId: project.id, officerUserId: people.staff.id, assignedById: people.head.id, status: "ACTIVE", effectiveFrom: since, assignmentContextVersion: {} }
  });
  const dossier = await db.ethicsDossier.create({
    data: {
      projectId: project.id,
      applicantUserId: people.pi.id,
      hostOrganizationUnitId: org.id,
      status: "submitted",
      sections: { subjects: { types: ["human"], sampleSize: 50, description: "Bệnh nhân" }, methods: "Mô tả", riskBenefit: "An toàn", consent: { mode: "required", text: "Phiếu" }, dataProtection: "Bảo mật", commitment: true },
      sourceContext: {},
      createdById: people.pi.id,
      submittedById: people.pi.id,
      submittedAt: new Date()
    }
  });

  const audit = new AuditLogService(db);
  const projects = new ApprovedProjectsService(db, audit);
  const ethics = new EthicsDossiersService(db, projects);
  const irb = new IrbCouncilService(db, projects);
  const storage = {
    objects: new Map(),
    async putObject({ objectKey, content }) { this.objects.set(objectKey, Buffer.from(content)); },
    async getObject(key) { return this.objects.get(key); },
    async deleteObject(key) { this.objects.delete(key); }
  };
  const files = new FilesService(db, storage, audit, new ProposalParticipationService(db), new ProposalReviewAccessService(db), { maxFileSizeBytes: 1024, allowedExtensions: [".pdf"] });
  const dossierFile = await db.fileRecord.create({
    data: {
      relatedEntityType: "ethics_dossier",
      relatedEntityId: dossier.id,
      filePurpose: "ETHICS_APPLICATION",
      documentType: "ETHICS_APPLICATION",
      originalFileName: "don-y-duc.pdf",
      mimeType: "application/pdf",
      sizeBytes: 4,
      storageBucket: "rtms-files",
      storageObjectKey: `ethics/${dossier.id}/don.pdf`,
      uploadedById: people.pi.id,
      status: "active"
    }
  });
  await storage.putObject({ objectKey: dossierFile.storageObjectKey, content: Buffer.from("%PDF") });

  const ctx = async () => projectContextVersion(await db.approvedProject.findUnique({ where: { id: project.id } }));
  const saveDraft = async (actor, plannedMeetingDate) => irb.saveDraft(actor, project.id, { plannedMeetingDate, contextVersion: await ctx() });
  const invite = async (actor, user, councilRole) => (await irb.invite(actor, project.id, { userId: user.id, councilRole, contextVersion: await ctx() })).members.find((row) => row.userId === user.id && row.invitationStatus === "invited").id;
  const revoke = async (actor, memberId, reason) => irb.revoke(actor, project.id, memberId, { reason, contextVersion: await ctx() });
  const respond = (user, memberId, decision, reason) => irb.respond(user, project.id, memberId, { decision, reason });

  return { org, people, project, dossier, dossierFile, projects, ethics, irb, files, candidate, ctx, saveDraft, invite, revoke, respond };
}

test("Story 22.2: pipes validate draft meeting date, role, revoke reason, and decline reason", () => {
  assert.equal(irbCouncilDraftPipe.transform({ plannedMeetingDate: null }).plannedMeetingDate, null);
  assert.equal(irbCouncilDraftPipe.transform({ plannedMeetingDate: "2026-12-28" }).plannedMeetingDate.toISOString(), "2026-12-28T00:00:00.000Z");
  assert.throws(() => irbCouncilDraftPipe.transform({ plannedMeetingDate: "2026-02-30" }), coded(400));
  assert.throws(() => irbCouncilDraftPipe.transform({ plannedMeetingDate: "not-a-date" }), coded(400));
  assert.throws(() => irbCouncilInvitePipe.transform({ userId: "u-1", councilRole: "unknown_role" }), coded(400));
  assert.equal(irbCouncilInvitePipe.transform({ userId: "u-1", councilRole: "reviewer" }).councilRole, "reviewer");
  assert.throws(() => irbCouncilRespondPipe.transform({ decision: "decline" }), coded(400, "DECLINE_REASON_REQUIRED"));
  assert.throws(() => irbCouncilRespondPipe.transform({ decision: "decline", reason: "   " }), coded(400, "DECLINE_REASON_REQUIRED"));
  assert.throws(() => projectWithdrawPipe.transform({ reason: "   " }), coded(400));
});

test("Story 22.2: lưu nháp chưa đủ người, đổi ngày họp dự kiến, chặn PI/thành viên/thư ký đề tài, chặn 1 người 2 vai trò, vượt cơ cấu", async () => {
  const f = await seedIrbFixture("22-2-A");
  const { people } = f;

  // Chưa đủ người vẫn lưu được bản nháp và cập nhật ngày họp dự kiến
  const draft1 = await f.saveDraft(people.head, new Date("2026-12-20T00:00:00.000Z"));
  assert.equal(draft1.status, "draft");
  assert.equal(draft1.plannedMeetingDate.slice(0, 10), "2026-12-20");
  assert.equal(draft1.members.length, 0);

  const draft2 = await f.saveDraft(people.board, new Date("2026-12-25T00:00:00.000Z"));
  assert.equal(draft2.plannedMeetingDate.slice(0, 10), "2026-12-25");
  assert.ok(await db.auditLog.findFirst({ where: { action: "save-irb-council-draft", targetEntityId: draft2.councilId } }));

  // Vai trò chưa được cấu hình (CV khi chưa tích chọn) bị chặn 403 COUNCIL_FORMATION_DENIED
  await assert.rejects(
    async () => f.irb.invite(people.staff, f.project.id, { userId: people.admin.id, councilRole: "council_chair", contextVersion: await f.ctx() }),
    coded(403, "COUNCIL_FORMATION_DENIED")
  );

  // Chặn tự mời chính mình, PI, thành viên đề tài, thư ký đề tài, SYSTEM_ADMIN, chưa có profile, ngừng hoạt động
  for (const blockedUser of [people.head, people.pi, people.member, people.topicSecretary, people.admin, people.noProfile, people.inactive]) {
    await assert.rejects(
      () => f.invite(people.head, blockedUser, "council_chair"),
      coded(400, "COUNCIL_MEMBER_INELIGIBLE"),
      `Phải chặn ${blockedUser.displayName}`
    );
  }

  // Danh sách candidates loại trừ đúng các đối tượng trên
  const candidateList = await f.irb.candidates(people.head, f.project.id, "");
  const candidateIds = new Set(candidateList.map((item) => item.id));
  for (const excluded of [people.head, people.pi, people.member, people.topicSecretary, people.admin, people.noProfile, people.inactive]) {
    assert.equal(candidateIds.has(excluded.id), false, `${excluded.displayName} không được xuất hiện trong candidates`);
  }

  // Mời hợp lệ 1 Chủ tịch; chặn 1 người giữ 2 vai trò; chặn vượt cơ cấu (1 Chủ tịch, 1 Thư ký, 2 Phản biện, 1 Ủy viên)
  const chair = await f.candidate("BS Chủ tịch");
  const secretary = await f.candidate("ThS Thư ký IRB");
  const rev1 = await f.candidate("PGS Phản biện 1");
  const rev2 = await f.candidate("TS Phản biện 2");
  const comm = await f.candidate("TS Ủy viên");
  const extra = await f.candidate("BS Dự bị");

  const chairSeatId = await f.invite(people.head, chair, "council_chair");
  assert.ok(await db.auditLog.findFirst({ where: { action: "invite-irb-council-member", targetEntityId: chairSeatId } }));
  assert.ok(await db.projectHistory.findFirst({ where: { projectId: f.project.id, action: "irb-council.invite" } }));
  assert.ok(await db.userNotification.findFirst({ where: { userId: chair.id, type: "irb-council.invited" } }));

  // Chặn 1 người giữ 2 vai trò
  await assert.rejects(() => f.invite(people.head, chair, "reviewer"), coded(400, "COUNCIL_MEMBER_INELIGIBLE"));
  // Chặn vượt cơ cấu Chủ tịch (tối đa 1)
  await assert.rejects(() => f.invite(people.head, extra, "council_chair"), coded(400, "COUNCIL_POSITION_FULL"));

  await f.invite(people.board, secretary, "council_secretary");
  await assert.rejects(() => f.invite(people.board, extra, "council_secretary"), coded(400, "COUNCIL_POSITION_FULL"));

  await f.invite(people.head, rev1, "reviewer");
  await f.invite(people.head, rev2, "reviewer");
  await assert.rejects(() => f.invite(people.head, extra, "reviewer"), coded(400, "COUNCIL_POSITION_FULL"));

  await f.invite(people.head, comm, "committee_member");
  await assert.rejects(() => f.invite(people.head, extra, "committee_member"), coded(400, "COUNCIL_POSITION_FULL"));

  // Hồ sơ y đức không ở trạng thái submitted thì không mời/lưu nháp được
  await db.ethicsDossier.update({ where: { id: f.dossier.id }, data: { status: "draft" } });
  await assert.rejects(() => f.saveDraft(people.head, new Date("2026-12-29T00:00:00.000Z")), coded(400, "WORKFLOW_STATE_DENIED"));
});

test("Story 22.2: thu hồi/từ chối thiếu lý do bị chặn, trả lời 2 lần bị chặn, người được mời (trước & sau accept) không đọc được ethics-dossier và tệp", async () => {
  const f = await seedIrbFixture("22-2-B");
  const { people } = f;

  await f.saveDraft(people.head, new Date("2026-12-22T00:00:00.000Z"));
  const rev1 = await f.candidate("PGS Phản biện A");
  const rev2 = await f.candidate("TS Phản biện B");
  const replacement = await f.candidate("TS Phản biện Thay thế");

  const rev1SeatId = await f.invite(people.head, rev1, "reviewer");
  const rev2SeatId = await f.invite(people.board, rev2, "reviewer");

  // Trước khi nhận lời: chỉ thấy tên đề tài, mã, ngày họp dự kiến, ghế của chính mình; không thấy thành viên khác hay ethics-dossier
  const maskedBefore = await f.irb.getCouncil(rev1, f.project.id);
  assert.equal(maskedBefore.readsProject, false);
  assert.equal(maskedBefore.projectTitle, f.project.title);
  assert.equal(maskedBefore.projectCode, f.project.code);
  assert.equal(maskedBefore.plannedMeetingDate.slice(0, 10), "2026-12-22");
  assert.equal(maskedBefore.ethicsDossierStatus, null);
  assert.equal(maskedBefore.members.length, 1);
  assert.deepEqual(
    [maskedBefore.members[0].userId, maskedBefore.members[0].councilRole, maskedBefore.members[0].invitedByName, maskedBefore.members[0].invitationStatus],
    [rev1.id, "reviewer", people.head.displayName, "invited"]
  );
  await assert.rejects(() => f.ethics.getDossier(rev1, f.project.id), coded(403));
  await assert.rejects(() => f.files.downloadFile(rev1, f.dossierFile.id), coded(404));
  await assert.rejects(() => f.projects.getProject(rev1, f.project.id), coded(403));

  // Người khác không trả lời hộ lời mời
  await assert.rejects(() => f.respond(rev2, rev1SeatId, "accept"), coded(404));

  // rev1 nhận lời -> trả lời lần 2 bị chặn -> vẫn không đọc được ethics-dossier hay tải tệp khi hội đồng chưa ký thành lập
  const afterAccept = await f.respond(rev1, rev1SeatId, "accept");
  assert.equal(afterAccept.members[0].invitationStatus, "accepted");
  assert.ok(await db.userNotification.findFirst({ where: { userId: people.head.id, type: "irb-council.accepted" } }));
  await assert.rejects(() => f.respond(rev1, rev1SeatId, "accept"), coded(400, "INVITATION_NOT_PENDING"));
  await assert.rejects(() => f.respond(rev1, rev1SeatId, "decline", "Đổi ý"), coded(400, "INVITATION_NOT_PENDING"));
  await assert.rejects(() => f.ethics.getDossier(rev1, f.project.id), coded(403));
  await assert.rejects(() => f.files.downloadFile(rev1, f.dossierFile.id), coded(404));

  // rev2 từ chối: không có lý do bị chặn 400 DECLINE_REASON_REQUIRED; có lý do thì thông báo cho người mời và trả lời lần 2 bị chặn
  await assert.rejects(() => f.respond(rev2, rev2SeatId, "decline"), coded(400, "DECLINE_REASON_REQUIRED"));
  const declinedRes = await f.respond(rev2, rev2SeatId, "decline", "Bận công tác đột xuất");
  assert.equal(declinedRes.invitationStatus, "declined");
  assert.ok(await db.userNotification.findFirst({ where: { userId: people.board.id, type: "irb-council.declined" } }));
  await assert.rejects(() => f.respond(rev2, rev2SeatId, "accept"), coded(400, "INVITATION_NOT_PENDING"));
  await assert.rejects(() => f.irb.getCouncil(rev2, f.project.id), coded(403));

  // Thu hồi không lý do bị chặn 400; có lý do thì giữ lịch sử và giải phóng ghế để mời người thay thế
  await assert.rejects(() => f.revoke(people.head, rev2SeatId, "   "), coded(400));
  const afterRevoke = await f.revoke(people.head, rev2SeatId, "Đã từ chối, thay thành viên mới");
  const revokedRow = await db.irbCouncilMember.findUnique({ where: { id: rev2SeatId } });
  assert.deepEqual([revokedRow.invitationStatus, revokedRow.declineReason, revokedRow.revokeReason], ["revoked", "Bận công tác đột xuất", "Đã từ chối, thay thành viên mới"]);
  assert.ok(revokedRow.revokedAt instanceof Date);
  assert.ok(afterRevoke.members.some((m) => m.id === rev2SeatId && m.invitationStatus === "revoked"));

  // Ghế đã giải phóng: mời người thay thế vào vị trí reviewer thành công
  const replacementSeatId = await f.invite(people.head, replacement, "reviewer");
  assert.ok(replacementSeatId);

  // Người được mời vừa trở thành thành viên đề tài thì bị chặn trả lời accept (403 CONFLICT_DENIED)
  await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: replacement.id, name: replacement.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  await assert.rejects(() => f.respond(replacement, replacementSeatId, "accept"), coded(403, "CONFLICT_DENIED"));

  // Khi QT tích chọn CV trong cấu hình IRB, CV đang phụ trách lưu nháp và mời được; TP không được tích bị chặn
  await db.systemParameter.update({
    where: { key: "council_formation.IRB" },
    data: { value: JSON.stringify({ allowedRoles: ["RESEARCH_MANAGEMENT_STAFF"], memberCount: 5 }) }
  });
  await assert.rejects(() => f.saveDraft(people.head, new Date("2026-12-30T00:00:00.000Z")), coded(403, "COUNCIL_FORMATION_DENIED"));
  const staffDraft = await f.saveDraft(people.staff, new Date("2026-12-30T00:00:00.000Z"));
  assert.equal(staffDraft.plannedMeetingDate.slice(0, 10), "2026-12-30");
});
