import "dotenv/config";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { IRB_COUNCIL_STRUCTURE } from "../dist/apps/api/proposals-shared/council-formation.js";
import { AuditLogService } from "../dist/apps/api/auth/audit-log.service.js";
import { ApprovedProjectsService } from "../dist/apps/api/approved-projects/approved-projects.service.js";
import { AcceptanceDossiersService } from "../dist/apps/api/approved-projects/acceptance-dossiers.service.js";
import { EthicsDossiersService } from "../dist/apps/api/approved-projects/ethics-dossiers.service.js";
import { IrbCouncilService } from "../dist/apps/api/approved-projects/irb-council.service.js";
import { projectContextVersion } from "../dist/apps/api/approved-projects/project-capability-v1.js";
import { irbConclusionPipe, irbCouncilDraftPipe, irbCouncilInvitePipe, irbCouncilRespondPipe, irbReviewPipe, projectDecisionPipe, projectWithdrawPipe } from "../dist/apps/api/approved-projects/approved-projects.dto.js";
import { advanceApprovalSubmission, assertReadyForLeadership, returnApprovalSubmission } from "../dist/apps/api/proposals-shared/approval-routing.js";
import { FilesService } from "../dist/apps/api/modules/files/files.service.js";
import { NotificationsService } from "../dist/apps/api/notifications/notifications.service.js";
import { ApprovalRoutingService } from "../dist/apps/api/approvals/approval-routing.service.js";
import { DashboardService } from "../dist/apps/api/dashboard/dashboard.service.js";
import { ProposalManagementOfficerService } from "../dist/apps/api/proposals-shared/proposal-management-officer.service.js";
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

async function seedIrbFixture(code, config = { allowedRoles: ["RESEARCH_MANAGEMENT_HEAD", "RESEARCH_BOARD_HEAD"], memberCount: 5 }, options = {}) {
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
    head2: await make("Trưởng phòng 2", "RESEARCH_MANAGEMENT_HEAD", { profile: true }),
    director: await make("Giám đốc", "LEADERSHIP_APPROVAL_AUTHORITY", { scoped: false, profile: true }),
    science: await make("Phó GĐ Khoa học", "SCIENCE_DEPUTY_DIRECTOR", { scoped: false, profile: true }),
    oversight: await make("Phó GĐ Thẩm định", "RESEARCH_OVERSIGHT_AUTHORITY", { scoped: false, profile: true }),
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
  const acceptance = new AcceptanceDossiersService(db, projects);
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
  await db.ethicsDossierSubmission.create({
    data: {
      dossierId: dossier.id,
      version: 1,
      actorId: people.pi.id,
      snapshot: {
        version: 1,
        sections: dossier.sections,
        files: [{ id: dossierFile.id, filePurpose: dossierFile.filePurpose, fileName: dossierFile.originalFileName }]
      },
      submittedAt: new Date()
    }
  });
  if (options.fullDossierFiles) {
    for (const extraPurpose of ["ETHICS_PROTOCOL", "ETHICS_DATA_TOOL", "ETHICS_CONSENT"]) {
      const extraFile = await db.fileRecord.create({
        data: {
          relatedEntityType: "ethics_dossier",
          relatedEntityId: dossier.id,
          filePurpose: extraPurpose,
          documentType: extraPurpose,
          originalFileName: `${extraPurpose.toLowerCase()}.pdf`,
          mimeType: "application/pdf",
          sizeBytes: 4,
          storageBucket: "rtms-files",
          storageObjectKey: `ethics/${dossier.id}/${extraPurpose}.pdf`,
          uploadedById: people.pi.id,
          status: "active"
        }
      });
      await storage.putObject({ objectKey: extraFile.storageObjectKey, content: Buffer.from("%PDF") });
    }
  }
  await storage.putObject({ objectKey: dossierFile.storageObjectKey, content: Buffer.from("%PDF") });

  const ctx = async () => projectContextVersion(await db.approvedProject.findUnique({ where: { id: project.id } }));
  const saveDraft = async (actor, plannedMeetingDate) => irb.saveDraft(actor, project.id, { plannedMeetingDate, contextVersion: await ctx() });
  const invite = async (actor, user, councilRole) => (await irb.invite(actor, project.id, { userId: user.id, councilRole, contextVersion: await ctx() })).members.find((row) => row.userId === user.id && row.invitationStatus === "invited").id;
  const revoke = async (actor, memberId, reason) => irb.revoke(actor, project.id, memberId, { reason, contextVersion: await ctx() });
  const respond = (user, memberId, decision, reason) => irb.respond(user, project.id, memberId, { decision, reason });
  const submit = async (actor, note) => irb.submit(actor, project.id, { note, contextVersion: await ctx() });
  const pendingApproval = () => db.approvalSubmission.findFirst({ where: { kind: "IRB_COUNCIL", subjectType: "project", subjectId: project.id, status: "PENDING" } });
  const advance = async (actor) => {
    const row = await pendingApproval();
    return db.$transaction((tx) => advanceApprovalSubmission(tx, actor, row.id, { expectedStage: row.stage }));
  };
  const giveBack = async (actor, note) => {
    const row = await pendingApproval();
    return db.$transaction((tx) => returnApprovalSubmission(tx, actor, row.id, { expectedStage: row.stage, note }));
  };
  const decide = async (actor, decision, reason, decisionNumber) => irb.decide(actor, project.id, decision, { reason, decisionNumber, contextVersion: await ctx() });
  const formFullCouncil = async (actor = people.head, overrides = {}) => {
    const roster = {};
    const roles = ["council_chair", "council_secretary", "reviewer", "reviewer", "committee_member"];
    let revIdx = 1;
    for (const role of roles) {
      const slotKey = role === "reviewer" ? `reviewer${revIdx++}` : role;
      const user = overrides[slotKey] ?? await candidate(`TV-${slotKey}`);
      const memberId = await invite(actor, user, role);
      await respond(user, memberId, "accept");
      roster[slotKey] = { user, memberId };
    }
    return roster;
  };

  return { org, people, project, dossier, dossierFile, projects, ethics, acceptance, irb, files, candidate, ctx, saveDraft, invite, revoke, respond, submit, pendingApproval, advance, giveBack, decide, formFullCouncil };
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

test("Story 22.3: chặn trình khi thiếu cơ cấu hoặc còn người chưa nhận lời (nêu tên từng người) và chặn thành viên hội đồng", async () => {
  const f = await seedIrbFixture("22-3-A");
  const { people } = f;

  // Chưa có thành viên nào -> 400 COUNCIL_NOT_READY nêu rõ vai trò còn thiếu
  const emptyErr = await f.submit(people.head).catch((e) => e);
  assert.equal(emptyErr.getStatus?.(), 400);
  assert.equal(emptyErr.response?.code, "COUNCIL_NOT_READY");
  assert.equal(emptyErr.response?.blockers.length, 4);

  const chair = await f.candidate("Nguyễn Văn Chủ tịch");
  const secretary = await f.candidate("Trần Thị Thư ký");
  const rev1 = await f.candidate("Lê Văn Phản biện Một");
  const rev2 = await f.candidate("Phạm Thị Phản biện Hai");
  const comm = await f.candidate("Hoàng Văn Ủy viên");

  const chairId = await f.invite(people.head, chair, "council_chair");
  const secId = await f.invite(people.head, secretary, "council_secretary");
  const rev1Id = await f.invite(people.head, rev1, "reviewer");
  const rev2Id = await f.invite(people.head, rev2, "reviewer");
  const commId = await f.invite(people.head, comm, "committee_member");

  await f.respond(chair, chairId, "accept");
  await f.respond(rev1, rev1Id, "accept");
  await f.respond(rev2, rev2Id, "decline", "Bận công tác");
  // secretary và comm vẫn đang invited, rev2 đã declined

  const notReadyErr = await f.submit(people.staff).catch((e) => e);
  assert.equal(notReadyErr.getStatus?.(), 400);
  assert.equal(notReadyErr.response?.code, "COUNCIL_NOT_READY");
  assert.deepEqual(notReadyErr.response?.pendingMemberNames.sort(), ["Hoàng Văn Ủy viên", "Phạm Thị Phản biện Hai", "Trần Thị Thư ký"]);
  assert.ok(notReadyErr.response?.blockers.some((b) => b.includes("Trần Thị Thư ký") && b.includes("Hoàng Văn Ủy viên")));
  assert.ok(notReadyErr.response?.blockers.some((b) => b.includes("Phạm Thị Phản biện Hai")));

  // Thu hồi người từ chối, mời người mới và nhận lời đủ 100%
  await f.revoke(people.head, rev2Id, "Thay phản biện");
  const rev2New = await f.candidate("Vũ Văn Phản biện Mới");
  await f.respond(rev2New, await f.invite(people.head, rev2New, "reviewer"), "accept");
  await f.respond(secretary, secId, "accept");
  await f.respond(comm, commId, "accept");

  // PI và người ngoài phạm vi bị chặn 403
  await assert.rejects(() => f.submit(people.pi), coded(403));

  // Thành viên hội đồng (ví dụ TP có ghế trong hội đồng ở test riêng) bị chặn trình & xử lý tờ trình
  await db.irbCouncilMember.update({ where: { id: commId }, data: { userId: people.board.id } });
  await assert.rejects(() => f.submit(people.board), coded(403, "CONFLICT_DENIED"));

  // CV phụ trách trình thành công -> TB có ghế trong hội đồng không được chuyển bước (actorConflicted)
  const submitted = await f.submit(people.staff, "Trình hội đồng IRB đủ 5 thành viên");
  assert.equal(submitted.status, "in_approval");
  assert.equal(submitted.approval?.stage, "BOARD_REVIEW");
  await assert.rejects(() => f.advance(people.board), coded(403, "APPROVAL_CONFLICT"));
  await assert.rejects(() => f.giveBack(people.board, "Thử trả lại khi xung đột"), coded(403, "APPROVAL_CONFLICT"));

  // Trả lại bởi TB sau khi bỏ ghế xung đột -> hội đồng về draft, giữ nguyên thành viên, ghi ProjectHistory
  await db.irbCouncilMember.update({ where: { id: commId }, data: { userId: comm.id } });
  await f.giveBack(people.board, "Cập nhật lại ngày họp dự kiến");
  const afterBoardReturn = await f.irb.getCouncil(people.head, f.project.id);
  assert.equal(afterBoardReturn.status, "draft");
  assert.equal(afterBoardReturn.members.filter((m) => m.invitationStatus === "accepted").length, 5);
  assert.ok(await db.projectHistory.findFirst({ where: { projectId: f.project.id, action: "irb-council.return", fromStatus: "in_approval", toStatus: "draft" } }));
});

test("Story 22.3: luồng 4 bước IRB_COUNCIL, chặn tự duyệt, chặn CV/PGĐ-TD ký, trả lại/từ chối và ký thành lập", async () => {
  const f = await seedIrbFixture("22-3-B");
  const { people } = f;
  const roster = await f.formFullCouncil(people.head, { committee_member: people.science });

  // TP lập tờ trình -> qua TB rà soát -> TP còn lại duyệt (người lập không tự duyệt) -> BGĐ ký
  const afterSubmit = await f.submit(people.head, "Kính trình thành lập hội đồng IRB");
  assert.equal(afterSubmit.status, "in_approval");
  assert.equal(afterSubmit.approval?.stage, "BOARD_REVIEW");
  assert.equal(afterSubmit.readsApproval, true);
  // Người không có quyền xem tờ trình (PI, PGĐ-TD) bị ẩn hoàn toàn `approval` và `lastNote`
  const scopedOvs = await f.candidate("PGĐ-TD 22.3", { scoped: true });
  await db.user.update({ where: { id: scopedOvs.id }, data: { systemRole: "RESEARCH_OVERSIGHT_AUTHORITY" } });
  const scopedOvsActor = { ...scopedOvs, systemRole: "RESEARCH_OVERSIGHT_AUTHORITY", organizationScopes: people.head.organizationScopes };
  const piView = await f.irb.getCouncil(people.pi, f.project.id);
  const oversightView = await f.irb.getCouncil(scopedOvsActor, f.project.id);
  assert.deepEqual([piView.readsApproval, piView.approval, oversightView.readsApproval, oversightView.approval], [false, null, false, null]);

  // Khóa mọi thay đổi thành phần (invite, revoke, saveDraft, submit) khi đang in_approval
  await assert.rejects(() => f.saveDraft(people.head, new Date("2026-12-29T00:00:00.000Z")), coded(400, "WORKFLOW_STATE_DENIED"));
  await assert.rejects(() => f.invite(people.head, people.director, "committee_member"), coded(400, "WORKFLOW_STATE_DENIED"));
  await assert.rejects(() => f.revoke(people.head, roster.committee_member.memberId, "Thử thu hồi khi đang trình"), coded(400, "WORKFLOW_STATE_DENIED"));
  await assert.rejects(() => f.submit(people.head), coded(400, "WORKFLOW_STATE_DENIED"));

  const boardNote = await db.userNotification.findFirst({ where: { userId: people.board.id, type: "approval.action-required" }, orderBy: { createdAt: "desc" } });
  assert.equal(boardNote?.link, `/projects/${f.project.id}/irb-council`);

  // Khi ở BOARD_REVIEW, nút ký BGĐ chưa mở (`WORKFLOW_STATE_DENIED` cho director)
  assert.equal((await f.irb.getCouncil(people.director, f.project.id)).allowedActions.includes("irb-council.sign"), false);

  // TP lập tờ trình thì TB chuyển thẳng sang LEADERSHIP (không kẹt ở HEAD_REVIEW); nếu CV lập thì đi đủ CV -> TB -> TP -> BGĐ
  await f.advance(people.board);
  assert.equal((await f.pendingApproval()).stage, "LEADERSHIP");

  // Kiểm tra allowedActions/blockedActions của `irb-council.sign` tại LEADERSHIP
  const dirLeadView = await f.irb.getCouncil(people.director, f.project.id);
  const sciLeadView = await f.irb.getCouncil(people.science, f.project.id);
  const ovsLeadView = await f.irb.getCouncil(scopedOvsActor, f.project.id);
  assert.equal(dirLeadView.allowedActions.includes("irb-council.sign"), true);
  assert.equal(sciLeadView.blockedActions.find((b) => b.action === "irb-council.sign")?.code, "CONFLICT_DENIED");
  assert.equal(ovsLeadView.blockedActions.find((b) => b.action === "irb-council.sign")?.code, "ACTION_NOT_GRANTED");

  // PGĐ-KH đang có ghế trong hội đồng -> bị chặn 403 APPROVAL_CONFLICT khi ký
  await assert.rejects(() => f.decide(people.science, "approve"), coded(403, "APPROVAL_CONFLICT"));

  // Đưa về draft bằng trả lại từ LEADERSHIP (cần lý do) để kiểm tra đường 4 bước của CV
  await assert.rejects(() => f.decide(people.director, "return"), coded(400, "APPROVAL_REASON_REQUIRED"));
  await assert.rejects(() => f.decide(people.director, "reject", "   "), coded(400, "APPROVAL_REASON_REQUIRED"));
  const returnedView = await f.decide(people.director, "return", "Điều chỉnh thành phần theo góp ý");
  assert.equal(returnedView.status, "draft");
  assert.equal(returnedView.members.filter((m) => m.invitationStatus === "accepted").length, 5);
  assert.ok(await db.auditLog.findFirst({ where: { action: "return-irb-council" } }));

  // Không gửi trùng 2 thông báo cho người lập (`head` chỉ nhận `approval.returned`; CV phụ trách `staff` nhận `irb-council.returned`)
  const notifications = new NotificationsService(db, new ProposalParticipationService(db), new ProposalReviewAccessService(db), new ProposalManagementOfficerService(db));
  const headReturnInbox = (await notifications.list(people.head, 50)).notifications.filter((n) => n.type.endsWith(".returned"));
  assert.deepEqual(headReturnInbox.map((n) => n.type), ["approval.returned"]);
  const staffReturnInbox = (await notifications.list(people.staff, 50)).notifications.filter((n) => n.type === "irb-council.returned");
  assert.equal(staffReturnInbox.length, 1);

  // Thay PGĐ-KH ra khỏi hội đồng để PGĐ-KH có thể ký sau đó; kiểm tra TB lập đi thẳng HEAD_REVIEW & chặn tự duyệt
  await f.revoke(people.head, roster.committee_member.memberId, "Thay người ký");
  const newComm = await f.candidate("TS Ủy viên mới");
  await f.respond(newComm, await f.invite(people.head, newComm, "committee_member"), "accept");

  // Kiểm tra TP ngoài đơn vị chủ trì nếu là TOPIC_PI bị chặn 403 CONFLICT_DENIED khi submit
  const outOfScopeHead = await f.candidate("TP Ngoài phạm vi");
  await db.user.update({ where: { id: outOfScopeHead.id }, data: { systemRole: "RESEARCH_MANAGEMENT_HEAD" } });
  const piOutScope = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: outOfScopeHead.id, name: outOfScopeHead.displayName, role: "TOPIC_PI", participationRole: "TOPIC_PI", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  await assert.rejects(() => f.submit({ ...outOfScopeHead, systemRole: "RESEARCH_MANAGEMENT_HEAD" }), coded(403, "CONFLICT_DENIED"));
  await db.approvedProjectMember.update({ where: { id: piOutScope.id }, data: { status: "REVOKED", effectiveUntil: new Date() } });

  // TB lập tờ trình -> mở ở HEAD_REVIEW -> kiểm tra people.head2 (TP không xung đột) duyệt được còn TP là thành viên đề tài bị chặn
  const byBoard = await f.submit(people.board, "TB trình");
  assert.equal(byBoard.approval?.stage, "HEAD_REVIEW");
  await assert.rejects(() => f.advance(people.board), coded(403));
  const headMember = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: people.head2.id, name: people.head2.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  await assert.rejects(() => f.advance(people.head2), coded(403, "APPROVAL_CONFLICT"));
  await db.approvedProjectMember.update({ where: { id: headMember.id }, data: { status: "REVOKED", effectiveUntil: new Date() } });
  await f.advance(people.head2);
  assert.equal((await f.pendingApproval()).stage, "LEADERSHIP");
  await f.decide(people.director, "return", "Đưa về cho CV trình lại 4 bước");

  // Kiểm tra xung đột phản biện đề xuất (`assertNoEvaluationConflict`) ở submit và decide
  const reviewAssign = await db.proposalReviewAssignment.create({
    data: { proposalId: f.project.proposalId, reviewerUserId: people.staff.id, assignedById: people.head.id, status: "assigned", invitationStatus: "accepted" }
  });
  await assert.rejects(() => f.submit(people.staff), coded(403, "CONFLICT_DENIED"));
  await db.proposalReviewAssignment.delete({ where: { id: reviewAssign.id } });

  // Tài khoản thành viên bị khóa (disabled) bị chặn ngay từ bước submit
  await db.user.update({ where: { id: newComm.id }, data: { status: "disabled" } });
  await assert.rejects(() => f.submit(people.staff), coded(400, "COUNCIL_MEMBER_INELIGIBLE"));
  await db.user.update({ where: { id: newComm.id }, data: { status: "active" } });

  await f.submit(people.staff, "CV trình lần 2");
  await assert.rejects(() => f.advance(people.staff), coded(403));
  await f.advance(people.board);
  assert.equal((await f.pendingApproval()).stage, "HEAD_REVIEW");
  await f.advance(people.head);
  assert.equal((await f.pendingApproval()).stage, "LEADERSHIP");

  // Thử reject có lý do ở LEADERSHIP -> về draft, giữ nguyên thành viên, sau đó trình lại
  const rejectedView = await f.decide(people.director, "reject", "Cần bổ sung ngày họp thực tế");
  assert.equal(rejectedView.status, "draft");
  assert.equal(rejectedView.members.filter((m) => m.invitationStatus === "accepted").length, 5);
  assert.ok(await db.auditLog.findFirst({ where: { action: "reject-irb-council" } }));
  assert.equal((await db.userNotification.count({ where: { userId: people.staff.id, type: "approval.rejected" } })), 1);

  await f.submit(people.staff, "CV trình lần 3");
  await f.advance(people.board);
  await f.advance(people.head);
  assert.equal((await f.pendingApproval()).stage, "LEADERSHIP");

  // Kiểm tra cache xung đột NotificationsService tách biệt theo `kind` (tờ trình PROJECT_EXTENSION không làm rò thông báo IRB_COUNCIL cho thành viên IRB)
  const extSub = await db.approvalSubmission.create({
    data: { kind: "PROJECT_EXTENSION", subjectType: "project", subjectId: f.project.id, subjectRef: "ext-1", title: "Gia hạn", hostOrganizationUnitId: f.org.id, stage: "LEADERSHIP", status: "PENDING", signer: "DIRECTOR_OR_SCIENCE_DEPUTY", submittedById: people.staff.id, authorRole: "RESEARCH_MANAGEMENT_STAFF" }
  });
  await db.userNotification.createMany({
    data: [
      { userId: people.science.id, type: "approval.action-required", title: "Gia hạn", body: "Gia hạn", sourceType: "approval", sourceId: extSub.id, idempotencyKey: `ext:${extSub.id}` },
      { userId: people.science.id, type: "approval.action-required", title: "IRB", body: "IRB", sourceType: "approval", sourceId: (await f.pendingApproval()).id, idempotencyKey: `irb-leak:${f.project.id}` }
    ]
  });
  // Thêm lại ghế IRB tạm cho `science` rồi kiểm tra: thấy `extSub` nhưng KHÔNG thấy thông báo `IRB_COUNCIL`
  const tempSciSeat = await db.irbCouncilMember.create({
    data: { councilId: afterSubmit.councilId, projectId: f.project.id, userId: people.science.id, councilRole: "committee_member", invitationStatus: "accepted", invitedById: people.head.id }
  });
  const sciApprovalInbox = (await notifications.list(people.science, 50)).notifications.filter((n) => n.sourceType === "approval" || n.title === "Gia hạn" || n.title === "IRB");
  assert.equal(sciApprovalInbox.some((n) => n.title === "Gia hạn"), true);
  assert.equal(sciApprovalInbox.some((n) => n.title === "IRB"), false);
  await db.irbCouncilMember.delete({ where: { id: tempSciSeat.id } });
  await db.approvalSubmission.delete({ where: { id: extSub.id } });

  // Chặn CV, TP, TB và PGĐ-TD (RESEARCH_OVERSIGHT_AUTHORITY) ký thành lập
  for (const denied of [people.staff, people.board, people.head, people.oversight]) {
    await assert.rejects(() => f.decide(denied, "approve"), coded(403, "APPROVAL_SIGNER_DENIED"), denied.displayName);
  }
  // Chặn người ký là thành viên đề tài và người từng phản biện đề xuất gốc
  const piLeadership = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: people.director.id, name: people.director.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  await assert.rejects(() => f.decide(people.director, "approve"), coded(403, "APPROVAL_CONFLICT"));
  await db.approvedProjectMember.update({ where: { id: piLeadership.id }, data: { status: "REVOKED", effectiveUntil: new Date() } });

  const dirReviewAssign = await db.proposalReviewAssignment.create({
    data: { proposalId: f.project.proposalId, reviewerUserId: people.director.id, assignedById: people.head.id, status: "assigned", invitationStatus: "accepted" }
  });
  await assert.rejects(() => f.decide(people.director, "approve"), coded(403, "CONFLICT_DENIED"));
  await db.proposalReviewAssignment.delete({ where: { id: dirReviewAssign.id } });

  // Thành viên hội đồng vừa vào đề tài hoặc tài khoản bị vô hiệu hóa sau khi trình -> bị chặn khi ký
  const lateMember = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: newComm.id, name: newComm.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  await assert.rejects(() => f.decide(people.science, "approve"), coded(400, "COUNCIL_MEMBER_INELIGIBLE"));
  await db.approvedProjectMember.update({ where: { id: lateMember.id }, data: { status: "REVOKED", effectiveUntil: new Date() } });

  await db.user.update({ where: { id: newComm.id }, data: { status: "disabled" } });
  await assert.rejects(() => f.decide(people.science, "approve"), coded(400, "COUNCIL_MEMBER_INELIGIBLE"));
  await db.user.update({ where: { id: newComm.id }, data: { status: "active" } });

  // Kiểm tra trùng số quyết định (`409 DECISION_NUMBER_TAKEN`) trước khi ký cấp số thủ công
  await db.proposalDecision.create({
    data: { proposalId: f.project.proposalId, decision: "approved", decisionNumber: "999/QĐ-TAKEN/2026", decidedById: people.director.id, fromStatus: "under_review", toStatus: "approved" }
  });
  await assert.rejects(() => f.decide(people.science, "approve", undefined, "999/QĐ-TAKEN/2026"), coded(409, "DECISION_NUMBER_TAKEN"));

  // PGĐ-KH ký thành lập thành công với số quyết định hợp lệ -> khớp cả IrbCouncil và ApprovalSubmission
  const established = await f.decide(people.science, "approve", undefined, "888/QĐ-IRB/2026");
  assert.equal(established.status, "established");
  assert.ok(established.establishedAt);
  assert.equal(established.establishmentDecisionNumber, "888/QĐ-IRB/2026");
  assert.equal(established.decidedByRole, "SCIENCE_DEPUTY_DIRECTOR");
  const approvedSub = await db.approvalSubmission.findFirst({ where: { kind: "IRB_COUNCIL", subjectId: f.project.id, status: "APPROVED" } });
  assert.equal(approvedSub?.decisionNumber, "888/QĐ-IRB/2026");
  assert.ok(await db.auditLog.findFirst({ where: { action: "establish-irb-council", targetEntityId: established.councilId } }));
  assert.ok(await db.projectHistory.findFirst({ where: { projectId: f.project.id, action: "irb-council.establish", toStatus: "established" } }));

  const memberRows = await db.irbCouncilMember.findMany({ where: { councilId: established.councilId } });
  assert.deepEqual(
    memberRows.map((r) => [r.invitationStatus, r.councilEstablishedAt !== null]).sort(),
    [["accepted", true], ["accepted", true], ["accepted", true], ["accepted", true], ["accepted", true], ["revoked", false]]
  );
  // Thông báo qua `NotificationsService.list` hiển thị cho thành viên `accepted` (kể cả không có project.read) và CV phụ trách; ẩn cho người đã `revoked`
  const chairInbox = await notifications.list(roster.council_chair.user, 50);
  assert.ok(chairInbox.notifications.some((n) => n.type === "irb-council.established" && n.link === `/projects/${f.project.id}/irb-council`));
  const newCommInbox = await notifications.list(newComm, 50);
  assert.ok(newCommInbox.notifications.some((n) => n.type === "irb-council.established"));
  const staffEstInbox = await notifications.list(people.staff, 50);
  assert.ok(staffEstInbox.notifications.some((n) => n.type === "irb-council.established"));
  const revokedInbox = await notifications.list(people.science, 50);
  assert.equal(revokedInbox.notifications.some((n) => n.type === "irb-council.established"), false);

  // Ký lại hoặc trả lại sau khi đã thành lập -> 400 APPROVAL_NOT_READY
  await assert.rejects(() => f.decide(people.director, "approve"), coded(400, "APPROVAL_NOT_READY"));
  assert.equal(projectDecisionPipe.transform({ reason: "ok" }).reason, "ok");
  assert.deepEqual(projectDecisionPipe.transform({ reason: "   ", note: "  ", decisionNumber: "" }), {
    reason: undefined,
    note: undefined,
    decisionNumber: undefined,
    responseDeadline: undefined,
    contextVersion: undefined
  });
});

test("Story 22.4: pipes validate irbReviewPipe và irbConclusionPipe", () => {
  assert.equal(irbReviewPipe.transform({ recommendation: "approved", comment: "Đạt" }).recommendation, "approved");
  assert.equal(irbReviewPipe.transform({ recommendation: null, comment: "" }).recommendation, null);
  assert.throws(() => irbReviewPipe.transform({ recommendation: "invalid_rec" }), coded(400));
  assert.throws(() => irbReviewPipe.transform({ comment: 123 }), coded(400));

  const parsedConclusion = irbConclusionPipe.transform({
    decision: "approved_with_conditions",
    riskLevel: "moderate",
    researchSubjects: "Bệnh nhân",
    meetingDate: "2026-12-28",
    summaryComment: "Cần sửa phiếu chấp thuận",
    conditionsOrRequirements: "Bổ sung mục 4",
    supplementDeadline: "2027-01-15"
  });
  assert.equal(parsedConclusion.decision, "approved_with_conditions");
  assert.equal(parsedConclusion.riskLevel, "moderate");
  assert.equal(parsedConclusion.meetingDate.toISOString(), "2026-12-28T00:00:00.000Z");
  assert.throws(() => irbConclusionPipe.transform({ decision: "bad" }), coded(400));
  assert.throws(() => irbConclusionPipe.transform({ riskLevel: "extreme" }), coded(400));
  assert.throws(() => irbConclusionPipe.transform({ meetingDate: "2026-02-30" }), coded(400));
});

test("Story 22.4: đọc hồ sơ y đức chỉ đọc sau thành lập, nhận xét thành viên (chặn Thư ký) và kết luận Thư ký khoá bất biến", async () => {
  const f = await seedIrbFixture("22-4");
  const { people } = f;

  const chair = await f.candidate("PGS Chủ tịch 22.4");
  const secretary = await f.candidate("TS Thư ký 22.4");
  const rev1 = await f.candidate("PGS Phản biện Một 22.4");
  const rev2 = await f.candidate("TS Phản biện Hai 22.4");
  const comm = await f.candidate("BS Ủy viên 22.4");
  const revokedUser = await f.candidate("TS Đã Thu Hồi 22.4");
  const declinedUser = await f.candidate("TS Đã Từ Chối 22.4");

  const revokedSeatId = await f.invite(people.head, revokedUser, "committee_member");
  await f.revoke(people.head, revokedSeatId, "Đổi nhân sự");

  const declinedSeatId = await f.invite(people.head, declinedUser, "reviewer");
  await f.respond(declinedUser, declinedSeatId, "decline", "Bận công tác");
  await f.revoke(people.head, declinedSeatId, "Thu hồi ghế đã từ chối");

  const chairSeatId = await f.invite(people.head, chair, "council_chair");
  const secSeatId = await f.invite(people.head, secretary, "council_secretary");
  const rev1SeatId = await f.invite(people.head, rev1, "reviewer");
  const rev2SeatId = await f.invite(people.head, rev2, "reviewer");
  const commSeatId = await f.invite(people.head, comm, "committee_member");

  await f.respond(chair, chairSeatId, "accept");
  await f.respond(secretary, secSeatId, "accept");
  await f.respond(rev1, rev1SeatId, "accept");
  await f.respond(comm, commSeatId, "accept");
  // rev2 đang ở trạng thái invited: không đọc được hồ sơ hay tệp
  await assert.rejects(() => f.ethics.getDossier(rev2, f.project.id), coded(403));
  await assert.rejects(() => f.files.downloadFile(rev2, f.dossierFile.id), coded(404));
  // Hội đồng chưa thành lập: thành viên đã accept vẫn chưa đọc được hồ sơ, chưa gửi được nhận xét
  await assert.rejects(() => f.ethics.getDossier(rev1, f.project.id), coded(403));
  await assert.rejects(() => f.irb.saveReviewDraft(rev1, f.project.id, { comment: "Thử sớm" }), coded(400, "WORKFLOW_STATE_DENIED"));

  await f.respond(rev2, rev2SeatId, "accept");
  await f.submit(people.head, "Trình thành lập hội đồng IRB 22.4");
  await f.advance(people.board);
  await f.decide(people.director, "approve");

  // AC 1: Sau khi thành lập, mọi thành viên accepted đọc được 6 mục (readOnly=true) và tải được tệp; bị chặn sửa/xóa
  for (const member of [chair, secretary, rev1, rev2, comm]) {
    const dossierView = await f.ethics.getDossier(member, f.project.id);
    assert.equal(dossierView.dossier.readOnly, true);
    assert.equal(dossierView.dossier.sections.methods, "Mô tả");
    assert.equal(dossierView.dossier.files.length, 1);
    assert.equal(dossierView.allowedActions.includes("ethics-dossier.read"), true);
    assert.equal(dossierView.allowedActions.includes("ethics-dossier.edit"), false);
    const downloaded = await f.files.downloadFile(member, f.dossierFile.id);
    assert.equal(downloaded.content.toString(), "%PDF");
    assert.equal(downloaded.canDelete, false);
    assert.equal(dossierView.readsProject, false);
    await assert.rejects(
      () => f.ethics.updateSection(member, f.project.id, { section: "methods", value: "Sửa lén", contextVersion: dossierView.contextVersion }),
      coded(403)
    );
    await assert.rejects(
      () => f.files.uploadFile(member, {
        contextVersion: dossierView.contextVersion,
        relatedEntityType: "ethics_dossier",
        relatedEntityId: f.dossier.id,
        filePurpose: "ETHICS_OTHER",
        fileName: "hack.pdf",
        mimeType: "application/pdf",
        sizeBytes: 4,
        content: Buffer.from("%PDF")
      }),
      coded(403)
    );
    await assert.rejects(
      () => f.files.updateFile(member, f.dossierFile.id, { description: "Sửa lén", contextVersion: dossierView.contextVersion }),
      coded(403)
    );
    await assert.rejects(() => f.files.deleteFile(member, f.dossierFile.id, dossierView.contextVersion), coded(403));
  }
  // Ghế đã thu hồi hoặc từ chối vẫn bị chặn sau thành lập; PGĐ-TD & PP trong phạm vi vẫn không đọc được hồ sơ y đức, tệp hay nhận xét/kết luận
  for (const outsider of [revokedUser, declinedUser, people.oversight]) {
    await assert.rejects(() => f.ethics.getDossier(outsider, f.project.id), coded(403));
    await assert.rejects(() => f.files.downloadFile(outsider, f.dossierFile.id), coded(404));
    await assert.rejects(() => f.irb.getCouncil(outsider, f.project.id), coded(403));
  }
  const scopedOversight = await f.candidate("PGĐ Thẩm định phạm vi", { scoped: true });
  await db.user.update({ where: { id: scopedOversight.id }, data: { systemRole: "RESEARCH_OVERSIGHT_AUTHORITY" } });
  const oversightActor = { ...scopedOversight, systemRole: "RESEARCH_OVERSIGHT_AUTHORITY", organizationScopes: people.head.organizationScopes };
  const scopedDeputyHead = await f.candidate("Phó phòng phạm vi", { scoped: true });
  await db.user.update({ where: { id: scopedDeputyHead.id }, data: { systemRole: "RESEARCH_MANAGEMENT_DEPUTY_HEAD" } });
  const deputyHeadActor = { ...scopedDeputyHead, systemRole: "RESEARCH_MANAGEMENT_DEPUTY_HEAD", organizationScopes: people.head.organizationScopes };
  for (const restricted of [oversightActor, deputyHeadActor]) {
    await assert.rejects(() => f.ethics.getDossier(restricted, f.project.id), coded(403));
    await assert.rejects(() => f.files.downloadFile(restricted, f.dossierFile.id), coded(404));
  }
  const oversightView = await f.irb.getCouncil(oversightActor, f.project.id);
  assert.equal(oversightView.readsProject, true);
  assert.equal(oversightView.readsEthicsDossier, false);
  assert.equal(oversightView.readsReviewEvidence, false);
  assert.equal(oversightView.ethicsDossierSummary, null);
  assert.equal(oversightView.reviewProgress.length, 0);
  assert.equal(oversightView.latestConclusion, null);

  // Xung đột projectMember phát sinh sau khi thành lập: ẩn toàn bộ dữ liệu thẩm định/hồ sơ và chặn mọi thao tác (403)
  const lateConflict = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: comm.id, name: comm.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  await assert.rejects(() => f.ethics.getDossier(comm, f.project.id), coded(403));
  await assert.rejects(() => f.files.downloadFile(comm, f.dossierFile.id), coded(404));
  const conflictedCommView = await f.irb.getCouncil(comm, f.project.id);
  assert.equal(conflictedCommView.readsEthicsDossier, false);
  assert.equal(conflictedCommView.readsReviewEvidence, false);
  assert.equal(conflictedCommView.ethicsDossierSummary, null);
  assert.equal(conflictedCommView.reviewProgress.length, 0);
  assert.equal(conflictedCommView.latestConclusion, null);
  await assert.rejects(() => f.irb.saveReviewDraft(comm, f.project.id, { comment: "Xung đột" }), coded(403, "CONFLICT_DENIED"));
  await assert.rejects(() => f.irb.submitReview(comm, f.project.id, { recommendation: "approved", comment: "Xung đột" }), coded(403, "CONFLICT_DENIED"));
  await db.approvedProjectMember.update({ where: { id: lateConflict.id }, data: { status: "REVOKED", effectiveUntil: new Date() } });

  // AC 2: Thư ký bị chặn 403 khi cố lưu nháp hoặc gửi nhận xét
  await assert.rejects(
    () => f.irb.saveReviewDraft(secretary, f.project.id, { recommendation: "approved", comment: "Thư ký thử lưu" }),
    coded(403, "ACTION_NOT_GRANTED")
  );
  await assert.rejects(
    () => f.irb.submitReview(secretary, f.project.id, { recommendation: "approved", comment: "Thư ký thử gửi" }),
    coded(403, "ACTION_NOT_GRANTED")
  );

  // Thành viên lưu nháp và sửa nháp; người khác không thấy nội dung nháp và không làm hỏng contextVersion của Thư ký
  const secretaryInitialCtx = (await f.irb.getCouncil(secretary, f.project.id)).contextVersion;
  await f.irb.saveReviewDraft(rev1, f.project.id, { recommendation: "approved_with_conditions", comment: "Nháp lần 1" });
  const afterDraft1 = await f.irb.saveReviewDraft(rev1, f.project.id, { comment: "Nháp lần 2 đã sửa" });
  assert.equal(afterDraft1.myReview?.status, "draft");
  assert.equal(afterDraft1.myReview?.comment, "Nháp lần 2 đã sửa");
  assert.deepEqual((await f.irb.getCouncil(secretary, f.project.id)).contextVersion, secretaryInitialCtx, "Lưu nháp nhận xét cá nhân không làm đổi contextVersion của Thư ký");
  const secViewDuringDraft = await f.irb.getCouncil(secretary, f.project.id);
  const rev1InProgress = secViewDuringDraft.reviewProgress.find((r) => r.userId === rev1.id);
  assert.equal(rev1InProgress?.status, "draft");
  assert.equal(rev1InProgress?.comment, null, "Không lộ nội dung nháp nhận xét cho thành viên khác");

  // Chủ tịch và Ủy viên lưu nháp; Chủ tịch gửi nhận xét
  await f.irb.saveReviewDraft(comm, f.project.id, { recommendation: "approved", comment: "Nháp ủy viên chưa gửi" });
  await f.irb.submitReview(chair, f.project.id, { recommendation: "approved", comment: "Nhất trí thông qua đề cương." });

  // Phản biện 1 gửi nhận xét -> cố sửa/gửi lại bị chặn ở service và trigger DB
  await assert.rejects(() => f.irb.submitReview(rev1, f.project.id, { recommendation: "approved", comment: "   " }), coded(400, "REVIEW_INCOMPLETE"));
  const rev1Submitted = await f.irb.submitReview(rev1, f.project.id, { recommendation: "approved_with_conditions", comment: "Cần làm rõ phiếu chấp thuận." });
  assert.equal(rev1Submitted.myReview?.status, "submitted");
  assert.equal(rev1Submitted.allowedActions.includes("irb-council.review"), false);
  await assert.rejects(() => f.irb.saveReviewDraft(rev1, f.project.id, { comment: "Sửa sau gửi" }), coded(400, "REVIEW_IMMUTABLE"));
  await assert.rejects(() => f.irb.submitReview(rev1, f.project.id, { recommendation: "approved", comment: "Gửi lại" }), coded(400, "REVIEW_IMMUTABLE"));

  const rev1Row = await db.irbReview.findUnique({ where: { councilId_memberId: { councilId: rev1Submitted.councilId, memberId: rev1SeatId } } });
  await assert.rejects(() => db.irbReview.update({ where: { id: rev1Row.id }, data: { comment: "Sửa trực tiếp DB" } }), /submitted irb reviews are immutable/);
  await assert.rejects(() => db.irbReview.delete({ where: { id: rev1Row.id } }), /submitted irb reviews are immutable/);
  assert.ok(await db.auditLog.findFirst({ where: { action: "submit-irb-review", targetEntityId: rev1Row.id } }));
  assert.ok(await db.projectHistory.findFirst({ where: { projectId: f.project.id, action: "irb-council.review.submit" } }));
  assert.ok(await db.userNotification.findFirst({ where: { userId: secretary.id, type: "irb-council.review-submitted" } }));

  // AC 3: Chủ tịch/Phản biện/Ủy viên/TP/CV/PI/GĐ bị chặn 403 khi cố lưu hoặc chốt kết luận
  for (const nonSecretary of [chair, rev1, comm, people.head, people.staff, people.pi, people.director]) {
    await assert.rejects(
      async () => f.irb.saveConclusionDraft(nonSecretary, f.project.id, {
        decision: "approved",
        riskLevel: "minimal",
        researchSubjects: "Bệnh nhân",
        meetingDate: new Date("2026-12-26T00:00:00.000Z"),
        summaryComment: "Thử lưu kết luận",
        contextVersion: await f.ctx()
      }),
      coded(403, "ACTION_NOT_GRANTED")
    );
    await assert.rejects(
      async () => f.irb.finalizeConclusion(nonSecretary, f.project.id, {
        decision: "approved",
        riskLevel: "minimal",
        researchSubjects: "Bệnh nhân",
        meetingDate: new Date("2026-12-26T00:00:00.000Z"),
        summaryComment: "Thử chốt kết luận",
        contextVersion: await f.ctx()
      }),
      coded(403, "ACTION_NOT_GRANTED")
    );
  }

  // Thư ký lưu nháp kết luận; bản nháp không lộ ra thành viên khác hay TP; chốt khi thiếu Phản biện -> 400 REVIEWERS_INCOMPLETE
  const staleSecretaryCtx = await f.ctx();
  await f.irb.saveConclusionDraft(secretary, f.project.id, {
    decision: "approved_with_conditions",
    riskLevel: "moderate",
    researchSubjects: "Bệnh nhân nội trú",
    meetingDate: new Date("2026-12-26T00:00:00.000Z"),
    summaryComment: "Đề nghị bổ sung mẫu chấp thuận",
    conditionsOrRequirements: "",
    contextVersion: staleSecretaryCtx
  });
  for (const viewer of [chair, rev1, people.head]) {
    assert.equal((await f.irb.getCouncil(viewer, f.project.id)).latestConclusion, null, "Không lộ bản nháp kết luận cho người khác Thư ký");
  }
  await assert.rejects(
    () => f.irb.saveConclusionDraft(secretary, f.project.id, { summaryComment: "Context cũ", contextVersion: staleSecretaryCtx }),
    coded(409, "CONTEXT_VERSION_MISMATCH")
  );
  await assert.rejects(
    () => f.irb.finalizeConclusion(secretary, f.project.id, { contextVersion: staleSecretaryCtx }),
    coded(409, "CONTEXT_VERSION_MISMATCH")
  );
  // Thư ký phát sinh xung đột projectMember bị chặn 403 CONFLICT_DENIED khi lưu/chốt và không còn thấy nháp kết luận
  const secConflict = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: secretary.id, name: secretary.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  assert.equal((await f.irb.getCouncil(secretary, f.project.id)).latestConclusion, null);
  await assert.rejects(async () => f.irb.saveConclusionDraft(secretary, f.project.id, { summaryComment: "Xung đột", contextVersion: await f.ctx() }), coded(403, "CONFLICT_DENIED"));
  await assert.rejects(async () => f.irb.finalizeConclusion(secretary, f.project.id, { contextVersion: await f.ctx() }), coded(403, "CONFLICT_DENIED"));
  await db.approvedProjectMember.update({ where: { id: secConflict.id }, data: { status: "REVOKED", effectiveUntil: new Date() } });
  const incompleteErr = await f.irb.finalizeConclusion(secretary, f.project.id, { contextVersion: await f.ctx() }).catch((e) => e);
  assert.equal(incompleteErr.getStatus?.(), 400);
  assert.equal(incompleteErr.response?.code, "REVIEWERS_INCOMPLETE");
  assert.ok(incompleteErr.response?.message.includes("TS Phản biện Hai 22.4"));
  assert.deepEqual(incompleteErr.response?.missingReviewerNames, ["TS Phản biện Hai 22.4"]);

  // Phản biện 2 gửi nhận xét (đủ 2/2 Phản biện; Ủy viên vẫn còn nháp) -> kiểm tra validation điều kiện & hạn bổ sung rồi chốt
  await f.irb.submitReview(rev2, f.project.id, { recommendation: "approved_with_conditions", comment: "Đồng ý nếu sửa phiếu chấp thuận." });
  await assert.rejects(
    async () => f.irb.finalizeConclusion(secretary, f.project.id, {
      decision: "approved_with_conditions",
      conditionsOrRequirements: "   ",
      contextVersion: await f.ctx()
    }),
    coded(400, "CONCLUSION_INCOMPLETE")
  );
  await assert.rejects(
    async () => f.irb.finalizeConclusion(secretary, f.project.id, {
      decision: "approved_with_conditions",
      conditionsOrRequirements: "Chỉnh sửa mục 4",
      supplementDeadline: new Date("2020-01-01T00:00:00.000Z"),
      contextVersion: await f.ctx()
    }),
    coded(400, "DEADLINE_INVALID")
  );

  const finalizedView = await f.irb.finalizeConclusion(secretary, f.project.id, {
    decision: "approved_with_conditions",
    riskLevel: "moderate",
    researchSubjects: "Bệnh nhân nội trú (50 ca)",
    meetingDate: new Date("2026-12-26T00:00:00.000Z"),
    summaryComment: "Hội đồng nhất trí thông qua với điều kiện chỉnh sửa phiếu cung cấp thông tin.",
    conditionsOrRequirements: "Cập nhật mục 4: bổ sung thông tin liên hệ ban điều hành.",
    supplementDeadline: new Date("2027-02-15T00:00:00.000Z"),
    contextVersion: await f.ctx()
  });
  assert.equal(finalizedView.concluded, true);
  assert.equal(finalizedView.latestConclusion?.status, "finalized");
  assert.equal(finalizedView.latestConclusion?.decision, "approved_with_conditions");
  assert.equal(finalizedView.allowedActions.includes("irb-council.conclude"), false);

  // Sau khi chốt: Ủy viên bị khóa bản nháp nhận xét; Thư ký bị chặn sửa/chốt lại; trigger DB bảo vệ irb_conclusions
  await assert.rejects(() => f.irb.saveReviewDraft(comm, f.project.id, { comment: "Cố sửa sau chốt" }), coded(400, "WORKFLOW_STATE_DENIED"));
  await assert.rejects(() => f.irb.submitReview(comm, f.project.id, { recommendation: "approved", comment: "Cố gửi sau chốt" }), coded(400, "WORKFLOW_STATE_DENIED"));
  await assert.rejects(
    () => f.irb.saveConclusionDraft(secretary, f.project.id, { summaryComment: "Sửa sau chốt", contextVersion: finalizedView.contextVersion }),
    coded(400, "CONCLUSION_IMMUTABLE")
  );
  await assert.rejects(
    () => f.irb.finalizeConclusion(secretary, f.project.id, { contextVersion: finalizedView.contextVersion }),
    coded(400, "CONCLUSION_IMMUTABLE")
  );

  const conclusionId = finalizedView.latestConclusion.id;
  await assert.rejects(() => db.irbConclusion.update({ where: { id: conclusionId }, data: { summaryComment: "Sửa trực tiếp DB" } }), /finalized irb conclusions are immutable/);
  await assert.rejects(() => db.irbConclusion.delete({ where: { id: conclusionId } }), /finalized irb conclusions are immutable/);
  assert.ok(await db.auditLog.findFirst({ where: { action: "finalize-irb-conclusion", targetEntityId: conclusionId } }));
  assert.ok(await db.projectHistory.findFirst({ where: { projectId: f.project.id, action: "irb-council.conclude", toStatus: "finalized" } }));
  assert.ok(await db.userNotification.findFirst({ where: { userId: people.staff.id, type: "irb-council.concluded" } }));
  assert.ok(await db.userNotification.findFirst({ where: { userId: people.head.id, type: "irb-council.concluded" } }));
});

async function setupEstablishedConcludedIrb(code, options = {}) {
  const f = await seedIrbFixture(code, undefined, { fullDossierFiles: options.fullDossierFiles });
  const { people } = f;
  if (options.endDate !== undefined) {
    await db.approvedProject.update({ where: { id: f.project.id }, data: { endDate: options.endDate } });
  }
  const roster = await f.formFullCouncil(people.head);
  await f.submit(people.staff, "Trình thành lập IRB");
  await f.advance(people.board);
  await f.advance(people.head);
  await f.decide(people.director, "approve");

  await f.irb.submitReview(roster.reviewer1.user, f.project.id, { recommendation: "approved", comment: "Đồng ý về đạo đức nghiên cứu." });
  await f.irb.submitReview(roster.reviewer2.user, f.project.id, { recommendation: "approved", comment: "Hồ sơ đầy đủ, an toàn." });

  if (options.finalize !== false) {
    const decision = options.decision ?? "approved";
    await f.irb.finalizeConclusion(roster.council_secretary.user, f.project.id, {
      decision,
      riskLevel: "low",
      researchSubjects: "Bệnh nhân điều trị nội trú (60 ca)",
      meetingDate: new Date("2026-12-26T00:00:00.000Z"),
      summaryComment: "Hội đồng nhất trí thông qua khía cạnh đạo đức nghiên cứu.",
      conditionsOrRequirements: decision === "approved_with_conditions" ? "Bổ sung mục 4" : null,
      supplementDeadline: decision === "approved" ? null : (options.supplementDeadline ?? new Date(Date.now() + 14 * 86400_000)),
      contextVersion: await f.ctx()
    });
  }

  const pendingCert = () => db.approvalSubmission.findFirst({ where: { kind: "IRB_CERTIFICATE", subjectType: "project", subjectId: f.project.id, status: "PENDING" } });
  const advanceCert = async (actor) => {
    const row = await pendingCert();
    return db.$transaction((tx) => advanceApprovalSubmission(tx, actor, row.id, { expectedStage: row.stage }));
  };
  const giveBackCert = async (actor, note) => {
    const row = await pendingCert();
    return db.$transaction((tx) => returnApprovalSubmission(tx, actor, row.id, { expectedStage: row.stage, note }));
  };

  return { ...f, roster, pendingCert, advanceCert, giveBackCert };
}

test("Story 22.5: tờ trình IRB_CERTIFICATE 4 bước, chặn thiếu endDate, trả lại tạo revision mới, chặn CV/PGĐ-TD ký và cấp giấy", async () => {
  // Kết luận không phải approved thì không trình được IRB_CERTIFICATE
  const cond = await setupEstablishedConcludedIrb("22-5-cond", { decision: "approved_with_conditions" });
  await assert.rejects(
    async () => cond.irb.submitCertificate(cond.people.staff, cond.project.id, { note: "Thử trình", contextVersion: await cond.ctx() }),
    coded(400, "WORKFLOW_STATE_DENIED")
  );

  // Đề tài chưa có endDate bị chặn CERTIFICATE_VALID_UNTIL_REQUIRED (D-IRB-4)
  const f = await setupEstablishedConcludedIrb("22-5-main", { endDate: null });
  const { people, roster } = f;
  const oversightScoped = { ...people.oversight, organizationScopes: people.head.organizationScopes };
  const secretary = roster.council_secretary.user;

  await assert.rejects(
    async () => f.irb.submitCertificate(people.staff, f.project.id, { note: "Thiếu endDate", contextVersion: await f.ctx() }),
    coded(400, "CERTIFICATE_VALID_UNTIL_REQUIRED")
  );

  // endDate đã qua hạn bị chặn CERTIFICATE_VALID_UNTIL_INVALID
  await db.approvedProject.update({
    where: { id: f.project.id },
    data: { startDate: new Date("2019-01-01T00:00:00.000Z"), endDate: new Date("2020-01-01T00:00:00.000Z") }
  });
  await assert.rejects(
    async () => f.irb.submitCertificate(people.staff, f.project.id, { note: "Quá hạn endDate", contextVersion: await f.ctx() }),
    coded(400, "CERTIFICATE_VALID_UNTIL_INVALID")
  );

  // Cập nhật endDate hợp lệ
  const projectEndDate = new Date("2028-06-30T00:00:00.000Z");
  await db.approvedProject.update({
    where: { id: f.project.id },
    data: { startDate: new Date("2026-01-01T00:00:00.000Z"), endDate: projectEndDate }
  });

  // PI và thành viên hội đồng IRB bị chặn trình IRB_CERTIFICATE (403); quản lý có ghế IRB/thành viên đề tài cũng bị chặn CONFLICT_DENIED
  await assert.rejects(
    async () => f.irb.submitCertificate(people.pi, f.project.id, { note: "PI thử", contextVersion: await f.ctx() }),
    coded(403)
  );
  await assert.rejects(
    async () => f.irb.submitCertificate(secretary, f.project.id, { note: "Thư ký thử", contextVersion: await f.ctx() }),
    coded(403)
  );
  await db.irbCouncilMember.update({ where: { id: roster.committee_member.memberId }, data: { userId: people.board.id } });
  await assert.rejects(
    async () => f.irb.submitCertificate(people.board, f.project.id, { note: "TB có ghế IRB", contextVersion: await f.ctx() }),
    coded(403, "CONFLICT_DENIED")
  );
  await db.irbCouncilMember.update({ where: { id: roster.committee_member.memberId }, data: { userId: roster.committee_member.user.id } });
  const headConflict = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: people.head.id, name: people.head.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  await assert.rejects(
    async () => f.irb.submitCertificate(people.head, f.project.id, { note: "TP là thành viên đề tài", contextVersion: await f.ctx() }),
    coded(403, "CONFLICT_DENIED")
  );
  await db.approvedProjectMember.update({ where: { id: headConflict.id }, data: { status: "REVOKED", effectiveUntil: new Date() } });

  // CV phụ trách trình IRB_CERTIFICATE -> BOARD_REVIEW; TB trả lại không lý do bị chặn; có lý do tạo revision=2 nháp
  const sub1 = await f.irb.submitCertificate(people.staff, f.project.id, { note: "Kính trình cấp Giấy chứng nhận IRB", contextVersion: await f.ctx() });
  assert.equal(sub1.certificateApproval?.stage, "BOARD_REVIEW");
  assert.equal(sub1.readsApproval, true);
  const piDuringSubmit = await f.irb.getCouncil(people.pi, f.project.id);
  const oversightDuringSubmit = await f.irb.getCouncil(oversightScoped, f.project.id);
  assert.equal(piDuringSubmit.readsApproval, false);
  assert.equal(piDuringSubmit.certificateApproval, null, "Không rò rỉ thông tin tờ trình cho PI");
  assert.equal(oversightDuringSubmit.readsProject, true);
  assert.equal(oversightDuringSubmit.readsApproval, false);
  assert.equal(oversightDuringSubmit.certificateApproval, null, "Không rò rỉ thông tin tờ trình cho PGĐ-TD");

  await assert.rejects(() => f.giveBackCert(people.board, "   "), coded(400, "APPROVAL_REASON_REQUIRED"));
  const certSub1 = await f.pendingCert();
  await f.giveBackCert(people.board, "Cần bổ sung rõ phạm vi đối tượng nghiên cứu");

  // Bản revision=1 vẫn finalized bất biến; bản revision=2 ở trạng thái draft cho Thư ký sửa
  const rev1AfterReturn = await db.irbConclusion.findFirst({ where: { councilId: sub1.councilId, revision: 1 } });
  const rev2Draft = await db.irbConclusion.findFirst({ where: { councilId: sub1.councilId, revision: 2 } });
  assert.equal(rev1AfterReturn.status, "finalized");
  assert.equal(rev2Draft.status, "draft");
  assert.equal(rev2Draft.returnReason, "Cần bổ sung rõ phạm vi đối tượng nghiên cứu");
  assert.ok(await db.projectHistory.findFirst({ where: { projectId: f.project.id, action: "irb-certificate.return", toStatus: "draft" } }));

  const notifications = new NotificationsService(
    db,
    new ProposalParticipationService(db),
    new ProposalReviewAccessService(db),
    new ProposalManagementOfficerService(db)
  );
  const secInboxAfterReturn = await notifications.list(secretary, 50);
  const secReturnNotif = secInboxAfterReturn.notifications.find((n) => n.type === "irb-certificate.returned");
  assert.ok(secReturnNotif, "Thông báo irb-certificate.returned hiển thị qua NotificationsService.list()");
  assert.equal(secReturnNotif.link, `/projects/${f.project.id}/irb-council`);
  assert.ok(!secReturnNotif.body.includes("Cần bổ sung rõ"), "Story 11.1: không chép lý do vào thông báo");
  const outsiderUser = await f.candidate("Người ngoài không quyền thông báo");
  assert.equal((await notifications.list(outsiderUser, 50)).notifications.length, 0);

  // Thư ký sửa và chốt revision=2 -> CV trình lại -> TB chuyển TP -> TP trả lại ở HEAD_REVIEW -> Thư ký chốt rev=3 -> trình tới LEADERSHIP
  const secDraftView = await f.irb.getCouncil(secretary, f.project.id);
  assert.equal(secDraftView.conclusionInRevision, true);
  assert.equal(secDraftView.latestConclusion?.revision, 2);
  assert.equal(secDraftView.latestConclusion?.status, "draft");
  await assert.rejects(
    async () => f.irb.submitCertificate(people.staff, f.project.id, { note: "Chưa chốt rev 2", contextVersion: await f.ctx() }),
    coded(400, "WORKFLOW_STATE_DENIED")
  );
  await f.irb.finalizeConclusion(secretary, f.project.id, {
    researchSubjects: "Bệnh nhân điều trị nội trú tại khoa Nội (60 ca, 18–65 tuổi)",
    summaryComment: "Đã làm rõ phạm vi đối tượng nghiên cứu, nhất trí thông qua.",
    contextVersion: await f.ctx()
  });

  await f.irb.submitCertificate(people.staff, f.project.id, { note: "Trình lại lần 2", contextVersion: await f.ctx() });
  await f.advanceCert(people.board);
  assert.equal((await f.pendingCert()).stage, "HEAD_REVIEW");
  await f.giveBackCert(people.head, "TP yêu cầu chuẩn hóa phần rủi ro");
  const rev3FromHead = await db.irbConclusion.findFirst({ where: { councilId: sub1.councilId, revision: 3 } });
  assert.equal(rev3FromHead.status, "draft");
  await f.irb.finalizeConclusion(secretary, f.project.id, {
    riskLevel: "minimal",
    summaryComment: "Đã chuẩn hóa mức độ rủi ro tối thiểu.",
    contextVersion: await f.ctx()
  });
  await f.irb.submitCertificate(people.staff, f.project.id, { note: "Trình lại sau trả lại TP", contextVersion: await f.ctx() });
  await f.advanceCert(people.board);
  assert.equal((await f.pendingCert()).stage, "HEAD_REVIEW");
  await f.advanceCert(people.head);
  assert.equal((await f.pendingCert()).stage, "LEADERSHIP");

  // BGĐ trả lại không lý do bị chặn 400; có lý do tạo revision=4, giữ rev1..3 bất biến
  await assert.rejects(
    async () => f.irb.decideCertificate(people.director, f.project.id, "return", { reason: "  ", contextVersion: await f.ctx() }),
    coded(400, "APPROVAL_REASON_REQUIRED")
  );
  const afterLeadReturn = await f.irb.decideCertificate(people.director, f.project.id, "return", {
    reason: "Cập nhật đánh giá mức độ rủi ro",
    contextVersion: await f.ctx()
  });
  assert.equal(afterLeadReturn.conclusionInRevision, true);
  assert.ok(await db.auditLog.findFirst({ where: { action: "return-irb-certificate" } }));

  const rev4Draft = await db.irbConclusion.findFirst({ where: { councilId: sub1.councilId, revision: 4 } });
  assert.equal(rev4Draft.status, "draft");
  assert.equal((await db.irbConclusion.findFirst({ where: { councilId: sub1.councilId, revision: 3 } })).status, "finalized");

  // Thư ký chốt revision=4 -> trình lại lên LEADERSHIP
  await f.irb.finalizeConclusion(secretary, f.project.id, {
    riskLevel: "minimal",
    summaryComment: "Đã chuẩn hóa mức độ rủi ro tối thiểu và thông qua toàn văn.",
    contextVersion: await f.ctx()
  });
  await f.irb.submitCertificate(people.staff, f.project.id, { note: "Trình lần 4", contextVersion: await f.ctx() });
  await f.advanceCert(people.board);
  await f.advanceCert(people.head);
  assert.equal((await f.pendingCert()).stage, "LEADERSHIP");

  // Kiểm tra chiều dương capability irb-council.sign-certificate tại LEADERSHIP
  assert.equal((await f.irb.getCouncil(people.director, f.project.id)).allowedActions.includes("irb-council.sign-certificate"), true);
  assert.equal((await f.irb.getCouncil(people.science, f.project.id)).allowedActions.includes("irb-council.sign-certificate"), true);
  assert.equal((await f.irb.getCouncil(oversightScoped, f.project.id)).allowedActions.includes("irb-council.sign-certificate"), false);

  // CV, TB, TP và PGĐ-TD (RESEARCH_OVERSIGHT_AUTHORITY) bị chặn 403 khi cố ký cấp Giấy chứng nhận
  for (const denied of [people.staff, people.board, people.head, people.oversight]) {
    await assert.rejects(
      async () => f.irb.decideCertificate(denied, f.project.id, "approve", { contextVersion: await f.ctx() }),
      coded(403, "APPROVAL_SIGNER_DENIED"),
      denied.displayName
    );
  }
  // Thành viên đề tài và thành viên hội đồng bị chặn 403 (kèm capability CONFLICT_DENIED)
  const piLeadership = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: people.director.id, name: people.director.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  const conflictedDirectorView = await f.irb.getCouncil(people.director, f.project.id);
  assert.equal(conflictedDirectorView.blockedActions.find((b) => b.action === "irb-council.sign-certificate")?.code, "CONFLICT_DENIED");
  await assert.rejects(
    async () => f.irb.decideCertificate(people.director, f.project.id, "approve", { contextVersion: await f.ctx() }),
    coded(403, "APPROVAL_CONFLICT")
  );
  await db.approvedProjectMember.update({ where: { id: piLeadership.id }, data: { status: "REVOKED", effectiveUntil: new Date() } });

  await db.irbCouncilMember.update({ where: { id: roster.committee_member.memberId }, data: { userId: people.director.id } });
  await assert.rejects(
    async () => f.irb.decideCertificate(people.director, f.project.id, "approve", { contextVersion: await f.ctx() }),
    coded(403, "APPROVAL_CONFLICT")
  );
  await db.irbCouncilMember.update({ where: { id: roster.committee_member.memberId }, data: { userId: roster.committee_member.user.id } });

  // Kiểm tra endDate quá hạn tại bước ký bị chặn CERTIFICATE_VALID_UNTIL_INVALID
  await db.approvedProject.update({
    where: { id: f.project.id },
    data: { startDate: new Date("2019-01-01T00:00:00.000Z"), endDate: new Date("2020-01-01T00:00:00.000Z") }
  });
  await assert.rejects(
    async () => f.irb.decideCertificate(people.science, f.project.id, "approve", { contextVersion: await f.ctx() }),
    coded(400, "CERTIFICATE_VALID_UNTIL_INVALID")
  );
  await db.approvedProject.update({
    where: { id: f.project.id },
    data: { startDate: new Date("2026-01-01T00:00:00.000Z"), endDate: projectEndDate }
  });

  // PGĐ-KH ký cấp Giấy chứng nhận thành công
  const issuedView = await f.irb.decideCertificate(people.science, f.project.id, "approve", {
    note: "Đồng ý cấp Giấy chứng nhận",
    contextVersion: await f.ctx()
  });
  const cert = issuedView.certificate;
  assert.ok(cert);
  assert.match(cert.certificateNumber, /^IRB-[A-Z0-9]+-\d{4}-\d{3}$/);
  assert.equal(cert.conclusionId, rev4Draft.id);
  assert.equal(cert.signerTitle, "Phó Giám đốc phụ trách Khoa học");
  assert.equal(cert.validFrom, cert.issuedAt);
  assert.equal(cert.validUntil, projectEndDate.toISOString());
  assert.equal(cert.snapshot.riskLevelLabel, "Tối thiểu");
  assert.equal(cert.snapshot.researchSubjects, "Bệnh nhân điều trị nội trú tại khoa Nội (60 ca, 18–65 tuổi)");

  assert.ok(await db.auditLog.findFirst({ where: { action: "issue-irb-certificate", targetEntityId: cert.id } }));
  assert.ok(await db.projectHistory.findFirst({ where: { projectId: f.project.id, action: "irb-certificate.issue", toStatus: "issued" } }));

  for (const recipient of [people.pi, secretary, people.staff]) {
    const inbox = await notifications.list(recipient, 50);
    assert.ok(
      inbox.notifications.some((item) => item.type === "irb-certificate.issued" && item.link === `/projects/${f.project.id}/irb-council`),
      `Thông báo cấp giấy hiển thị qua NotificationsService.list cho ${recipient.displayName}`
    );
  }
  assert.equal((await notifications.list(outsiderUser, 50)).notifications.length, 0);

  // Người có quyền đọc đề tài (PI) và thành viên IRB đã nhận lời đều xem được Giấy chứng nhận
  assert.equal((await f.irb.getCouncil(people.pi, f.project.id)).certificate?.certificateNumber, cert.certificateNumber);
  assert.equal((await f.irb.getCouncil(roster.council_chair.user, f.project.id)).certificate?.certificateNumber, cert.certificateNumber);

  // Không trình lại hoặc ký lại khi đã cấp giấy (kiểm tra trên vai trò trình & ký)
  const staffAfterIssue = await f.irb.getCouncil(people.staff, f.project.id);
  assert.equal(staffAfterIssue.allowedActions.includes("irb-council.submit-certificate"), false);
  await assert.rejects(
    async () => f.irb.submitCertificate(people.staff, f.project.id, { contextVersion: await f.ctx() }),
    coded(400, "WORKFLOW_STATE_DENIED")
  );
  assert.equal(issuedView.allowedActions.includes("irb-council.submit-certificate"), false);
  assert.equal(issuedView.allowedActions.includes("irb-council.sign-certificate"), false);
});

test("Story 22.5: ký đồng thời nhiều Giấy chứng nhận IRB tạo số tăng dần không trùng nhau", async () => {
  const f1 = await setupEstablishedConcludedIrb("22-5-conc-1");
  const f2 = await setupEstablishedConcludedIrb("22-5-conc-2");

  await f1.irb.submitCertificate(f1.people.staff, f1.project.id, { contextVersion: await f1.ctx() });
  await f1.advanceCert(f1.people.board);
  await f1.advanceCert(f1.people.head);

  await f2.irb.submitCertificate(f2.people.staff, f2.project.id, { contextVersion: await f2.ctx() });
  await f2.advanceCert(f2.people.board);
  await f2.advanceCert(f2.people.head);

  const [ctx1, ctx2] = await Promise.all([f1.ctx(), f2.ctx()]);
  const [res1, res2] = await Promise.all([
    f1.irb.decideCertificate(f1.people.director, f1.project.id, "approve", { contextVersion: ctx1 }),
    f2.irb.decideCertificate(f2.people.science, f2.project.id, "approve", { contextVersion: ctx2 })
  ]);

  const num1 = res1.certificate?.certificateNumber;
  const num2 = res2.certificate?.certificateNumber;
  assert.ok(num1 && num2);
  assert.notEqual(num1, num2);

  const seq1 = Number(num1.split("-").pop());
  const seq2 = Number(num2.split("-").pop());
  assert.equal(Math.abs(seq1 - seq2), 1, `Số cấp đồng thời phải tăng dần liên tiếp (${num1}, ${num2})`);
  assert.equal(res1.certificate.signerTitle, "Giám đốc");
  assert.equal(res2.certificate.signerTitle, "Phó Giám đốc phụ trách Khoa học");
});

test("Story 22.6 (nhánh approved_with_conditions): chốt điều kiện mở bổ sung -> PI nộp lại v2 -> Thư ký chốt rev 2 và trình cấp Giấy chứng nhận không cần lập lại hội đồng", async () => {
  const f = await setupEstablishedConcludedIrb("22-6-cond", { finalize: false, fullDossierFiles: true });
  const { people, roster } = f;
  const secretary = roster.council_secretary.user;

  // Chốt approved_with_conditions thiếu hạn bổ sung bị chặn 400 DEADLINE_INVALID
  await assert.rejects(
    async () => f.irb.finalizeConclusion(secretary, f.project.id, {
      decision: "approved_with_conditions",
      riskLevel: "moderate",
      researchSubjects: "Bệnh nhân điều trị nội trú (60 ca)",
      meetingDate: new Date("2026-12-26T00:00:00.000Z"),
      summaryComment: "Thông qua có điều kiện",
      conditionsOrRequirements: "Chỉnh sửa quy trình chấp thuận mục 4",
      contextVersion: await f.ctx()
    }),
    coded(400, "DEADLINE_INVALID")
  );

  // Chốt approved_with_conditions có hạn bổ sung tương lai -> tự mở supplement_requested + reset commitment
  const deadline = new Date(Date.now() + 14 * 86400_000);
  await f.irb.finalizeConclusion(secretary, f.project.id, {
    decision: "approved_with_conditions",
    riskLevel: "moderate",
    researchSubjects: "Bệnh nhân điều trị nội trú (60 ca)",
    meetingDate: new Date("2026-12-26T00:00:00.000Z"),
    summaryComment: "Thông qua có điều kiện chỉnh sửa mục 4",
    conditionsOrRequirements: "Bổ sung cam kết bảo mật dữ liệu tại mục 4 và 5",
    supplementDeadline: deadline,
    contextVersion: await f.ctx()
  });

  const dossierAfterConclude = await f.ethics.getDossier(people.pi, f.project.id);
  assert.equal(dossierAfterConclude.dossier.status, "supplement_requested");
  assert.equal(dossierAfterConclude.dossier.sections.commitment, false);
  assert.equal(dossierAfterConclude.dossier.activeSupplementRequest?.source, "irb_conditional");

  // [R8] DashboardService phân loại đúng approved_with_conditions -> supplementRequested=1, established=0 (không đếm trùng)
  const dashboardCond = new DashboardService(
    db,
    f.projects,
    new ProposalParticipationService(db),
    new ProposalReviewAccessService(db),
    new ProposalManagementOfficerService(db)
  );
  const condStats = await dashboardCond.getStats(people.head, { unitId: f.org.id });
  assert.equal(condStats.irb.established, 0);
  assert.equal(condStats.irb.supplementRequested, 1);

  // Tệp v1 được ghim không xóa được
  await assert.rejects(
    async () => f.files.deleteFile(people.pi, f.dossierFile.id, await f.ctx()),
    coded(400, "EVIDENCE_PINNED")
  );

  // PI sửa mục 5, tải thêm tệp, tích lại commitment và nộp lại -> version = 2
  await f.ethics.updateSection(people.pi, f.project.id, { section: "dataProtection", value: "Mã hóa AES-256 và ẩn danh ID bệnh nhân", contextVersion: await f.ctx() });
  await f.files.uploadFile(people.pi, {
    relatedEntityType: "ethics_dossier",
    relatedEntityId: f.dossier.id,
    filePurpose: "ETHICS_OTHER",
    fileName: "giai-trinh-chinh-sua.pdf",
    mimeType: "application/pdf",
    sizeBytes: 4,
    content: Buffer.from("%PDF"),
    contextVersion: await f.ctx()
  });
  await f.ethics.updateSection(people.pi, f.project.id, { section: "commitment", value: true, contextVersion: await f.ctx() });
  const resubmitted = await f.ethics.submit(people.pi, f.project.id, { contextVersion: await f.ctx() });
  assert.equal(resubmitted.dossier.version, 2);
  assert.equal(resubmitted.dossier.status, "submitted");

  // Hội đồng cũ giữ nguyên thành phần, Thư ký nhận thông báo và có ngay bản nháp revision=2 gắn dossierVersion=2
  // (không gán nhầm conclusionInRevision = true và không sao chép conditionsOrRequirements cũ)
  const secView = await f.irb.getCouncil(secretary, f.project.id);
  assert.equal(secView.roundNumber, 1);
  assert.equal(secView.conclusionInRevision, false);
  assert.equal(secView.latestConclusion?.revision, 2);
  assert.equal(secView.latestConclusion?.dossierVersion, 2);
  assert.equal(secView.latestConclusion?.status, "draft");
  assert.equal(secView.latestConclusion?.conditionsOrRequirements, null);
  assert.ok(await db.userNotification.findFirst({ where: { userId: secretary.id, type: "irb-council.dossier-resubmitted", sourceId: f.project.id } }));

  // Thư ký chốt revision=2 (approved) -> trình & cấp Giấy chứng nhận gắn dossierVersion=2 và không dính điều kiện cũ
  const concluded = await f.irb.finalizeConclusion(secretary, f.project.id, {
    decision: "approved",
    summaryComment: "Đã hoàn thiện đầy đủ theo điều kiện của hội đồng IRB.",
    contextVersion: await f.ctx()
  });
  assert.equal(concluded.latestConclusion?.conditionsOrRequirements, null);
  await f.irb.submitCertificate(people.staff, f.project.id, { note: "Trình cấp giấy sau chỉnh sửa", contextVersion: await f.ctx() });
  await f.advanceCert(people.board);
  await f.advanceCert(people.head);
  const issued = await f.irb.decideCertificate(people.director, f.project.id, "approve", { contextVersion: await f.ctx() });
  assert.equal(issued.certificate?.dossierVersion, 2);
  assert.equal(issued.certificate?.snapshot?.dossierVersion, 2);
  assert.equal(issued.certificate?.snapshot?.conditionsOrRequirements, null);
});

test("Story 22.6 (nhánh rejected / D-IRB-5): chặn nghiệm thu cho tới khi nộp lại v2, lập vòng IRB mới và cấp Giấy chứng nhận", async () => {
  const f = await setupEstablishedConcludedIrb("22-6-rej", { decision: "rejected", fullDossierFiles: true });
  const { people } = f;

  // Chuẩn bị sẵn hồ sơ nghiệm thu đủ điều kiện thông thường
  const accCreated = await f.acceptance.createDossier(people.pi, f.project.id, { contextVersion: await f.ctx() });
  for (const [section, value] of [
    ["results", "Đạt mục tiêu nghiên cứu"],
    ["products", [{ name: "Bài báo khoa học", type: "Tạp chí", description: "Đã đăng" }]],
    ["summary", "Tóm tắt nghiệm thu"]
  ]) {
    await f.acceptance.updateSection(people.pi, f.project.id, { section, value, contextVersion: await f.ctx() });
  }
  for (const purpose of ["ACCEPTANCE_FINAL_REPORT", "ACCEPTANCE_PRODUCT_EVIDENCE"]) {
    await f.files.uploadFile(people.pi, {
      relatedEntityType: "acceptance_dossier",
      relatedEntityId: accCreated.dossier.id,
      filePurpose: purpose,
      fileName: `${purpose}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 4,
      content: Buffer.from("%PDF"),
      contextVersion: await f.ctx()
    });
  }

  // Project detail và AcceptanceDossiersService.getDossier trả irbRejection; PGĐ-TD không bị lộ irbRejection
  const projectWhileRejected = await f.projects.getProject(people.pi, f.project.id);
  assert.equal(projectWhileRejected.irbRejection?.roundNumber, 1);
  assert.equal(projectWhileRejected.irbRejection?.dossierVersion, 1);
  assert.equal(accCreated.irbRejection?.roundNumber, 1);
  const scopedOversight = { ...people.oversight, organizationScopes: [{ id: f.project.hostOrganizationUnitId }] };
  const oversightWhileRejected = await f.projects.getProject(scopedOversight, f.project.id);
  assert.equal(oversightWhileRejected.irbRejection, null);
  await assert.rejects(
    async () => f.acceptance.submit(people.pi, f.project.id, { contextVersion: await f.ctx() }),
    coded(400, "ETHICS_IRB_REJECTED")
  );

  // Hồ sơ y đức mở bổ sung với nguồn irb_rejected -> PI sửa và nộp lại v2
  const dossierView = await f.ethics.getDossier(people.pi, f.project.id);
  assert.equal(dossierView.dossier.status, "supplement_requested");
  assert.equal(dossierView.dossier.activeSupplementRequest?.source, "irb_rejected");
  await f.ethics.updateSection(people.pi, f.project.id, { section: "methods", value: "Thiết kế lại quy trình bảo đảm an toàn người tham gia", contextVersion: await f.ctx() });
  await f.ethics.updateSection(people.pi, f.project.id, { section: "commitment", value: true, contextVersion: await f.ctx() });
  const resubmitted = await f.ethics.submit(people.pi, f.project.id, { contextVersion: await f.ctx() });
  assert.equal(resubmitted.dossier.version, 2);

  // Vòng 1 chuyển superseded kèm audit/history/relationshipVersion; khi chưa có Giấy chứng nhận vòng mới thì nghiệm thu vẫn bị chặn
  assert.ok(await db.projectHistory.findFirst({ where: { projectId: f.project.id, action: "irb-council.supersede", toStatus: "superseded" } }));
  assert.ok(await db.auditLog.findFirst({ where: { action: "supersede-irb-council" } }));
  await assert.rejects(
    async () => f.acceptance.submit(people.pi, f.project.id, { contextVersion: await f.ctx() }),
    coded(400, "ETHICS_IRB_REJECTED")
  );

  // Lập vòng IRB mới (roundNumber = 2, dossierVersion = 2); PGĐ-TD không thấy decision/summaryComment trong previousRounds
  const round2Empty = await f.irb.getCouncil(people.head, f.project.id);
  assert.equal(round2Empty.roundNumber, 2);
  assert.equal(round2Empty.previousRounds?.length, 1);
  assert.equal(round2Empty.previousRounds[0].roundNumber, 1);
  assert.equal(round2Empty.previousRounds[0].decision, "rejected");
  const oversightCouncil = await f.irb.getCouncil(scopedOversight, f.project.id);
  assert.equal(oversightCouncil.previousRounds?.length, 1);
  assert.equal(oversightCouncil.previousRounds[0].decision, null);
  assert.equal(oversightCouncil.previousRounds[0].summaryComment, null);

  const roster2 = await f.formFullCouncil(people.head);
  await f.submit(people.staff, "Trình thành lập IRB vòng 2");
  await f.advance(people.board);
  await f.advance(people.head);
  await f.decide(people.director, "approve");

  await f.irb.submitReview(roster2.reviewer1.user, f.project.id, { recommendation: "approved", comment: "Phiên bản 2 đã khắc phục hoàn toàn." });
  await f.irb.submitReview(roster2.reviewer2.user, f.project.id, { recommendation: "approved", comment: "Đạt yêu cầu đạo đức." });
  await f.irb.finalizeConclusion(roster2.council_secretary.user, f.project.id, {
    decision: "approved",
    riskLevel: "low",
    researchSubjects: "Bệnh nhân điều trị nội trú (60 ca)",
    meetingDate: new Date("2026-12-27T00:00:00.000Z"),
    summaryComment: "Hội đồng vòng 2 thông qua hồ sơ y đức phiên bản 2.",
    contextVersion: await f.ctx()
  });

  await f.irb.submitCertificate(people.staff, f.project.id, { note: "Trình cấp giấy vòng 2", contextVersion: await f.ctx() });
  await f.advanceCert(people.board);
  await f.advanceCert(people.head);
  const certRound2 = await f.irb.decideCertificate(people.science, f.project.id, "approve", { contextVersion: await f.ctx() });
  assert.equal(certRound2.roundNumber, 2);
  assert.equal(certRound2.certificate?.dossierVersion, 2);

  // Nếu Giấy chứng nhận đã hết hạn (validUntil < now) thì vẫn chặn nghiệm thu (D1)
  const issuedCertId = certRound2.certificate.id;
  const originalValidUntil = new Date(certRound2.certificate.validUntil);
  await db.irbCertificate.update({ where: { id: issuedCertId }, data: { validUntil: new Date(Date.now() - 86400_000) } });
  await assert.rejects(
    async () => f.acceptance.submit(people.pi, f.project.id, { contextVersion: await f.ctx() }),
    coded(400, "ETHICS_IRB_REJECTED")
  );
  await db.irbCertificate.update({ where: { id: issuedCertId }, data: { validUntil: originalValidUntil } });

  // Sau khi có Giấy chứng nhận hợp lệ còn hạn vòng mới: hết cảnh báo irbRejection và nộp nghiệm thu thành công
  const projectCleared = await f.projects.getProject(people.pi, f.project.id);
  assert.equal(projectCleared.irbRejection, null);
  const accViewCleared = await f.acceptance.getDossier(people.pi, f.project.id);
  assert.equal(accViewCleared.irbRejection, null);
  const accSubmitted = await f.acceptance.submit(people.pi, f.project.id, { contextVersion: await f.ctx() });
  assert.equal(accSubmitted.dossier.status, "submitted");
  assert.equal(accSubmitted.irbRejection, null);
});

test("Story 22.7: ApprovalRoutingService.queue() trả IRB_COUNCIL/IRB_CERTIFICATE ở LEADERSHIP cho GĐ/PGĐ-KH, ẩn PGĐ-TD/CV và ẩn khi xung đột", async () => {
  const f = await seedIrbFixture("22-7-Q");
  const { people } = f;
  const routing = new ApprovalRoutingService(db, new AuditLogService(db));

  // Lập hội đồng IRB đầy đủ (5 người), trình và đẩy lên LEADERSHIP
  const roster = await f.formFullCouncil(people.head);
  await f.submit(people.staff, "Trình thành lập IRB 22.7");
  await f.advance(people.board);
  await f.advance(people.head);

  const findCouncilSub = async (actor) =>
    (await routing.queue(actor)).submissions.find((s) => s.kind === "IRB_COUNCIL" && s.subjectId === f.project.id);

  const forDirector = await findCouncilSub(people.director);
  const forScience = await findCouncilSub(people.science);
  assert.ok(forDirector, "GĐ thấy tờ trình IRB_COUNCIL ở LEADERSHIP");
  assert.equal(forDirector.actions.sign, true);
  assert.equal(forDirector.actionHref, `/projects/${f.project.id}/irb-council`);
  assert.ok(forScience, "PGĐ-KH thấy tờ trình IRB_COUNCIL ở LEADERSHIP");
  assert.equal(forScience.actions.sign, true);
  assert.equal(forScience.actionHref, `/projects/${f.project.id}/irb-council`);
  assert.equal(await findCouncilSub(people.oversight), undefined, "PGĐ-TD không bao giờ thấy hàng đợi ký");
  assert.equal(await findCouncilSub(people.staff), undefined, "CV không thấy bước LEADERSHIP");
  assert.equal(await findCouncilSub(people.head), undefined, "TP không thấy bước LEADERSHIP");

  // Nếu PGĐ-KH là thành viên hội đồng IRB của chính đề tài này thì bị ẩn khỏi queue
  const seatDir = await db.irbCouncilMember.findFirst({ where: { projectId: f.project.id, councilRole: "committee_member" } });
  const prevMemberUserId = seatDir.userId;
  await db.irbCouncilMember.update({ where: { id: seatDir.id }, data: { userId: people.science.id } });
  assert.equal(await findCouncilSub(people.science), undefined, "PGĐ-KH là thành viên hội đồng IRB không được thấy/ký");
  await db.irbCouncilMember.update({ where: { id: seatDir.id }, data: { userId: prevMemberUserId } });

  // Nếu GĐ là thành viên đề tài thì cũng bị ẩn khỏi queue (kể cả khi bật ngoại lệ D-041 participantManage) và bị assertReadyForLeadership chặn
  const prevPolicy = await db.systemParameter.findUnique({ where: { key: "participant_policy" } });
  await db.systemParameter.upsert({
    where: { key: "participant_policy" },
    create: { key: "participant_policy", value: JSON.stringify({ roles: ["LEADERSHIP_APPROVAL_AUTHORITY"] }), label: "D-041" },
    update: { value: JSON.stringify({ roles: ["LEADERSHIP_APPROVAL_AUTHORITY"] }) }
  });
  const conflictMember = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: people.director.id, name: people.director.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  assert.equal(await findCouncilSub(people.director), undefined, "GĐ là thành viên đề tài bị xung đột không được thấy/ký dù bật D-041");
  await assert.rejects(
    () => db.$transaction((tx) => assertReadyForLeadership(tx, people.director, { kind: "IRB_COUNCIL", subjectType: "project", subjectId: f.project.id, subjectRef: seatDir.councilId })),
    coded(403, "APPROVAL_CONFLICT")
  );
  await db.approvedProjectMember.delete({ where: { id: conflictMember.id } });
  if (prevPolicy) await db.systemParameter.update({ where: { key: "participant_policy" }, data: { value: prevPolicy.value } });
  else await db.systemParameter.delete({ where: { key: "participant_policy" } });

  // [P4] & [R1] Nếu GĐ từng phản biện đề xuất nguồn của đề tài thì bị ẩn khỏi queue, bị assertReadyForLeadership chặn và bị lọc thông báo approval ở LEADERSHIP
  const evalAssignment = await db.proposalReviewAssignment.create({
    data: {
      proposalId: f.project.proposalId,
      reviewerUserId: people.director.id,
      assignmentRole: "reviewer",
      status: "assigned",
      invitationStatus: "accepted",
      assignedById: people.head.id
    }
  });
  assert.equal(await findCouncilSub(people.director), undefined, "GĐ từng phản biện đề xuất nguồn không được thấy/ký ở LEADERSHIP");
  await assert.rejects(
    () => db.$transaction((tx) => assertReadyForLeadership(tx, people.director, { kind: "IRB_COUNCIL", subjectType: "project", subjectId: f.project.id, subjectRef: seatDir.councilId })),
    coded(403, "CONFLICT_DENIED")
  );
  const pendingCouncilSub = await f.pendingApproval();
  const notifSvcQ = new NotificationsService(db, new ProposalParticipationService(db), new ProposalReviewAccessService(db), new ProposalManagementOfficerService(db));
  await db.userNotification.create({
    data: {
      userId: people.director.id,
      type: "approval.action-required",
      title: "Tờ trình IRB test R1",
      body: f.project.title,
      link: `/projects/${f.project.id}/irb-council`,
      sourceType: "approval",
      sourceId: pendingCouncilSub.id,
      idempotencyKey: `test-r1-approval:${pendingCouncilSub.id}`
    }
  });
  assert.equal((await notifSvcQ.list(people.director, 50)).notifications.some((n) => n.title === "Tờ trình IRB test R1"), false);
  await db.proposalReviewAssignment.delete({ where: { id: evalAssignment.id } });
  assert.equal((await notifSvcQ.list(people.director, 50)).notifications.some((n) => n.title === "Tờ trình IRB test R1"), true);

  // [P15] Khi IRB_COUNCIL đang PENDING: pendingApproval hiện cho CV/TP, ẩn với PI và PGĐ-TD
  const oversightScoped = { ...people.oversight, organizationScopes: people.head.organizationScopes };
  assert.equal((await f.projects.getProject(people.staff, f.project.id)).irbSummary?.pendingApproval?.kind, "IRB_COUNCIL");
  assert.equal((await f.projects.getProject(people.pi, f.project.id)).irbSummary?.pendingApproval, null);
  assert.equal((await f.projects.getProject(oversightScoped, f.project.id)).irbSummary?.pendingApproval, null);

  // Ký thành lập, gửi đủ nhận xét, chốt kết luận và trình IRB_CERTIFICATE lên LEADERSHIP
  await f.decide(people.science, "approve");
  await f.irb.submitReview(roster.reviewer1.user, f.project.id, { recommendation: "approved", comment: "Đạt yêu cầu." });
  await f.irb.submitReview(roster.reviewer2.user, f.project.id, { recommendation: "approved", comment: "Nhất trí thông qua." });
  await f.irb.finalizeConclusion(roster.council_secretary.user, f.project.id, {
    decision: "approved",
    riskLevel: "minimal",
    researchSubjects: "Người bệnh nội trú (40 người)",
    meetingDate: new Date("2026-12-28T00:00:00.000Z"),
    summaryComment: "Thông qua hồ sơ đạo đức.",
    contextVersion: await f.ctx()
  });
  await f.irb.submitCertificate(people.staff, f.project.id, { note: "Trình cấp Giấy chứng nhận", contextVersion: await f.ctx() });
  const advanceCert = async (actor) => {
    const row = await db.approvalSubmission.findFirst({ where: { kind: "IRB_CERTIFICATE", subjectType: "project", subjectId: f.project.id, status: "PENDING" } });
    return db.$transaction((tx) => advanceApprovalSubmission(tx, actor, row.id, { expectedStage: row.stage }));
  };
  await advanceCert(people.board);
  await advanceCert(people.head);

  // [P15] Khi IRB_CERTIFICATE đang PENDING: pendingApproval hiện cho TP, ẩn với PI và PGĐ-TD
  assert.equal((await f.projects.getProject(people.head, f.project.id)).irbSummary?.pendingApproval?.kind, "IRB_CERTIFICATE");
  assert.equal((await f.projects.getProject(people.pi, f.project.id)).irbSummary?.pendingApproval, null);
  assert.equal((await f.projects.getProject(oversightScoped, f.project.id)).irbSummary?.pendingApproval, null);

  const findCertSub = async (actor) =>
    (await routing.queue(actor)).submissions.find((s) => s.kind === "IRB_CERTIFICATE" && s.subjectId === f.project.id);
  const certDirector = await findCertSub(people.director);
  const certScience = await findCertSub(people.science);
  assert.ok(certDirector && certDirector.actions.sign && certDirector.actionHref === `/projects/${f.project.id}/irb-council`);
  assert.ok(certScience && certScience.actions.sign && certScience.actionHref === `/projects/${f.project.id}/irb-council`);
  assert.equal(await findCertSub(people.oversight), undefined);
  assert.equal(await findCertSub(people.staff), undefined);
});

test("Story 22.7: mySeats, NotificationsService lọc ghế bị thu hồi, irbSummary trên ProjectDetail và DashboardService", async () => {
  const f = await seedIrbFixture("22-7-N");
  const { people } = f;
  const notifications = new NotificationsService(
    db,
    new ProposalParticipationService(db),
    new ProposalReviewAccessService(db),
    new ProposalManagementOfficerService(db)
  );
  const dashboard = new DashboardService(
    db,
    f.projects,
    new ProposalParticipationService(db),
    new ProposalReviewAccessService(db),
    new ProposalManagementOfficerService(db)
  );

  // Mời 2 người (acceptedMember sẽ nhận lời, revokedMember sẽ bị thu hồi) + các vị trí còn lại
  await f.saveDraft(people.head, new Date("2026-12-26T00:00:00.000Z"));
  const chair = await f.candidate("BS Chủ tịch 22.7");
  const secretary = await f.candidate("ThS Thư ký 22.7");
  const rev1 = await f.candidate("PGS PB1 22.7");
  const rev2 = await f.candidate("TS PB2 22.7");
  const revokable = await f.candidate("TS Bị thu hồi");
  const comm = await f.candidate("BS Ủy viên thay thế");

  const chairSeat = await f.invite(people.head, chair, "council_chair");
  const secSeat = await f.invite(people.head, secretary, "council_secretary");
  const r1Seat = await f.invite(people.head, rev1, "reviewer");
  const r2Seat = await f.invite(people.head, rev2, "reviewer");
  const revokableSeat = await f.invite(people.head, revokable, "committee_member");

  // Trước khi trả lời: mySeats chỉ trả ghế của chính người gọi, che projectStatus/myReviewStatus/conclusions trước thành lập; NotificationsService chỉ hiển thị irb-council.invited
  const revokableSeatsBefore = await f.irb.mySeats(revokable);
  assert.equal(revokableSeatsBefore.length, 1);
  assert.deepEqual(
    [
      revokableSeatsBefore[0].projectId,
      revokableSeatsBefore[0].invitationStatus,
      revokableSeatsBefore[0].councilRole,
      revokableSeatsBefore[0].projectStatus,
      revokableSeatsBefore[0].canRespond,
      revokableSeatsBefore[0].myReviewStatus,
      revokableSeatsBefore[0].latestConclusionStatus,
      revokableSeatsBefore[0].reviewsLocked,
      revokableSeatsBefore[0].hasCertificate
    ],
    [f.project.id, "invited", "committee_member", null, true, null, null, false, false]
  );
  assert.equal((await f.irb.mySeats(people.oversight)).length, 0);
  const inboxBeforeRevoke = await notifications.list(revokable, 50);
  assert.ok(inboxBeforeRevoke.notifications.some((n) => n.type === "irb-council.invited" && n.link === `/projects/${f.project.id}/irb-council`));

  // [R2] Ghế invited tiền thành lập bị chặn xem thông báo hậu thành lập (irb-council.concluded)
  await db.userNotification.create({
    data: {
      userId: revokable.id,
      type: "irb-council.concluded",
      title: "Kết luận vòng trước",
      body: "Bí mật",
      link: `/projects/${f.project.id}/irb-council`,
      sourceType: "irb_council",
      sourceId: f.project.id,
      idempotencyKey: `test-r2-pre-est:${f.project.id}`
    }
  });
  assert.equal((await notifications.list(revokable, 50)).notifications.some((n) => n.type === "irb-council.concluded"), false);

  // Dashboard stats cho người được mời thấy myPendingInvitations === 1
  const statsInvitee = await dashboard.getStats(revokable, {});
  assert.equal(statsInvitee.irb.myPendingInvitations, 1);

  // Thu hồi ghế của revokable -> biến mất khỏi mySeats, NotificationsService và myPendingInvitations về 0
  await f.revoke(people.head, revokableSeat, "Thay thành viên phù hợp chuyên môn hơn");
  assert.equal((await f.irb.mySeats(revokable)).length, 0, "Ghế đã thu hồi không còn trong mySeats");
  assert.equal((await dashboard.getStats(revokable, {})).irb.myPendingInvitations, 0, "Sau khi thu hồi ghế, myPendingInvitations phải về 0");
  const inboxAfterRevoke = await notifications.list(revokable, 50);
  assert.equal(inboxAfterRevoke.notifications.some((n) => n.link === `/projects/${f.project.id}/irb-council`), false, "Thông báo irb_council phải bị ẩn sau khi thu hồi ghế");

  // [P5] Người có project.read (head2) được mời rồi thu hồi ghế: không còn thấy irb-council.invited dù vẫn đọc được đề tài
  const head2Seat = await f.invite(people.head, people.head2, "committee_member");
  assert.ok((await notifications.list(people.head2, 50)).notifications.some((n) => n.type === "irb-council.invited" && n.link === `/projects/${f.project.id}/irb-council`));
  await f.revoke(people.head, head2Seat, "Không tham gia hội đồng");
  assert.equal((await notifications.list(people.head2, 50)).notifications.some((n) => n.type === "irb-council.invited" && n.link === `/projects/${f.project.id}/irb-council`), false);

  // Mời thay thế, nhận lời toàn bộ và thành lập hội đồng
  const commSeat = await f.invite(people.head, comm, "committee_member");
  await f.respond(chair, chairSeat, "accept");
  await f.respond(secretary, secSeat, "accept");
  await f.respond(rev1, r1Seat, "accept");
  await f.respond(rev2, r2Seat, "accept");
  await f.respond(comm, commSeat, "accept");

  await f.submit(people.staff, "Trình thành lập IRB 22.7-N");
  await f.advance(people.board);
  await f.advance(people.head);
  await f.decide(people.director, "approve");

  // Sau thành lập: Phản biện thấy myPendingReviews === 1 và projectStatus đã hiện; Thư ký thấy myPendingConclusions === 1
  const rev1Seats = await f.irb.mySeats(rev1);
  assert.equal(rev1Seats[0].councilStatus, "established");
  assert.equal(rev1Seats[0].myReviewStatus, "pending");
  assert.equal(rev1Seats[0].projectStatus, "executing");
  assert.equal(rev1Seats[0].reviewsLocked, false);
  const rev1Stats = await dashboard.getStats(rev1, {});
  assert.equal(rev1Stats.irb.myPendingReviews, 1);
  const secStats = await dashboard.getStats(secretary, {});
  assert.equal(secStats.irb.myPendingConclusions, 1);

  // Phản biện gửi nhận xét -> mySeats cập nhật submitted và myPendingReviews về 0; Thư ký lưu nháp kết luận (không lộ qua irbSummary)
  await f.irb.submitReview(rev1, f.project.id, { recommendation: "approved", comment: "Đồng ý" });
  await f.irb.submitReview(rev2, f.project.id, { recommendation: "approved", comment: "Đồng ý" });
  assert.equal((await f.irb.mySeats(rev1))[0].myReviewStatus, "submitted");
  assert.equal((await dashboard.getStats(rev1, {})).irb.myPendingReviews, 0);

  await f.irb.saveConclusionDraft(secretary, f.project.id, {
    decision: "approved",
    riskLevel: "minimal",
    researchSubjects: "Dữ liệu hồi cứu",
    meetingDate: new Date("2026-12-26T00:00:00.000Z"),
    summaryComment: "Bản nháp chưa chốt",
    conditionsOrRequirements: null,
    supplementDeadline: null,
    contextVersion: await f.ctx()
  });
  const detailBeforeFinalize = await f.projects.getProject(people.pi, f.project.id);
  assert.equal(detailBeforeFinalize.irbSummary?.finalizedConclusion, null, "irbSummary không lộ kết luận nháp");

  await f.irb.finalizeConclusion(secretary, f.project.id, {
    decision: "approved",
    riskLevel: "minimal",
    researchSubjects: "Dữ liệu hồi cứu",
    meetingDate: new Date("2026-12-26T00:00:00.000Z"),
    summaryComment: "Chốt thông qua",
    conditionsOrRequirements: null,
    supplementDeadline: null,
    contextVersion: await f.ctx()
  });
  assert.equal((await f.irb.mySeats(secretary))[0].latestConclusionStatus, "finalized");
  assert.equal((await f.irb.mySeats(secretary))[0].myReviewStatus, null);
  assert.equal((await dashboard.getStats(secretary, {})).irb.myPendingConclusions, 0);
  assert.equal((await f.irb.mySeats(chair))[0].reviewsLocked, true);
  assert.equal((await dashboard.getStats(chair, {})).irb.myPendingReviews, 0);

  // [P2] Trả lại IRB_CERTIFICATE (mở revision 2 draft trong khi revision 1 vẫn finalized): chair chưa gửi phiếu vẫn bị khóa nhận xét, myPendingReviews phải = 0
  await f.irb.submitCertificate(people.staff, f.project.id, { note: "Trình cấp giấy lần 1", contextVersion: await f.ctx() });
  const advanceCert = async (actor) => {
    const row = await db.approvalSubmission.findFirst({ where: { kind: "IRB_CERTIFICATE", subjectType: "project", subjectId: f.project.id, status: "PENDING" } });
    return db.$transaction((tx) => advanceApprovalSubmission(tx, actor, row.id, { expectedStage: row.stage }));
  };
  await advanceCert(people.board);
  await advanceCert(people.head);
  await f.irb.decideCertificate(people.director, f.project.id, "return", { reason: "Bổ sung căn cứ kết luận", contextVersion: await f.ctx() });

  assert.equal((await f.irb.mySeats(chair))[0].reviewsLocked, true);
  assert.equal((await dashboard.getStats(chair, {})).irb.myPendingReviews, 0, "Kết luận rev 2 nháp nhưng rev 1 đã finalized thì nhận xét vẫn khóa");
  assert.equal((await dashboard.getStats(secretary, {})).irb.myPendingConclusions, 1, "Thư ký có việc lập kết luận rev 2");

  // Chốt lại kết luận rev 2 và cấp Giấy chứng nhận
  await f.irb.finalizeConclusion(secretary, f.project.id, {
    decision: "approved",
    riskLevel: "minimal",
    researchSubjects: "Dữ liệu hồi cứu",
    meetingDate: new Date("2026-12-26T00:00:00.000Z"),
    summaryComment: "Chốt thông qua rev 2",
    conditionsOrRequirements: null,
    supplementDeadline: null,
    contextVersion: await f.ctx()
  });
  await f.irb.submitCertificate(people.staff, f.project.id, { note: "Trình cấp giấy lần 2", contextVersion: await f.ctx() });
  await advanceCert(people.board);
  await advanceCert(people.head);
  await f.irb.decideCertificate(people.director, f.project.id, "approve", { contextVersion: await f.ctx() });

  const detailCertified = await f.projects.getProject(people.pi, f.project.id);
  assert.ok(detailCertified.irbSummary?.certificate?.certificateNumber?.startsWith("IRB-"));
  assert.equal(detailCertified.irbSummary?.finalizedConclusion?.decision, "approved");
  assert.equal((await f.irb.mySeats(secretary))[0].hasCertificate, true);

  // [P1], [D1] & [R7] PGĐ-TD và PP không thấy finalizedConclusion và DashboardService trả irb === null khi không có ghế IRB cá nhân
  const oversightScoped = { ...people.oversight, organizationScopes: people.head.organizationScopes };
  const deputyRow = await db.user.create({
    data: {
      username: "deputy-22-7-n",
      usernameKey: "deputy-22-7-n",
      displayName: "Phó phòng 22.7",
      passwordHash: "x",
      status: "active",
      systemRole: "RESEARCH_MANAGEMENT_DEPUTY_HEAD",
      unit: f.org.name,
      organizationScopes: { create: [{ organizationUnitId: f.org.id, isPrimary: true }] }
    }
  });
  const deputyScoped = { id: deputyRow.id, username: deputyRow.username, displayName: deputyRow.displayName, systemRole: deputyRow.systemRole, unit: deputyRow.unit, organizationScopes: people.head.organizationScopes };
  const oversightDetail = await f.projects.getProject(oversightScoped, f.project.id);
  assert.equal(oversightDetail.irbSummary?.finalizedConclusion, null, "PGĐ-TD không được thấy kết luận IRB đã chốt");
  const oversightStats = await dashboard.getStats(oversightScoped, {});
  assert.equal(oversightStats.irb, null, "PGĐ-TD không thấy phân rã số liệu hồ sơ y đức/IRB khi không có ghế IRB cá nhân");
  assert.equal((await dashboard.getStats(deputyScoped, {})).irb, null, "PP không thấy phân rã số liệu hồ sơ y đức/IRB khi không có ghế IRB cá nhân");

  // Cho PP quyền project.read hợp lệ (qua ApprovedProjectMember) để xác nhận PP có project.read vẫn bị che finalizedConclusion và lọc thông báo IRB
  const deputyProjMember = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: deputyScoped.id, name: deputyScoped.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  const deputyDetail = await f.projects.getProject(deputyScoped, f.project.id);
  assert.equal(deputyDetail.irbSummary?.finalizedConclusion, null, "PP không được thấy kết luận IRB đã chốt");

  // [R5] Chèn trực tiếp thông báo irb_certificate & irb_council hậu thành lập cho PGĐ-TD và PP (đều có project.read nhưng thiếu ethics-dossier.read) -> phải bị lọc bỏ
  await db.userNotification.createMany({
    data: [
      { userId: oversightScoped.id, type: "irb-certificate.issued", title: "GCN PGĐ-TD", body: f.project.title, link: `/projects/${f.project.id}/irb-council`, sourceType: "irb_certificate", sourceId: f.project.id, idempotencyKey: `test-r5-cert-ov:${f.project.id}` },
      { userId: oversightScoped.id, type: "irb-council.concluded", title: "KL PGĐ-TD", body: f.project.title, link: `/projects/${f.project.id}/irb-council`, sourceType: "irb_council", sourceId: f.project.id, idempotencyKey: `test-r5-conc-ov:${f.project.id}` },
      { userId: deputyScoped.id, type: "irb-certificate.issued", title: "GCN PP", body: f.project.title, link: `/projects/${f.project.id}/irb-council`, sourceType: "irb_certificate", sourceId: f.project.id, idempotencyKey: `test-r5-cert-pp:${f.project.id}` },
      { userId: deputyScoped.id, type: "irb-council.concluded", title: "KL PP", body: f.project.title, link: `/projects/${f.project.id}/irb-council`, sourceType: "irb_council", sourceId: f.project.id, idempotencyKey: `test-r5-conc-pp:${f.project.id}` }
    ]
  });
  assert.equal((await notifications.list(oversightScoped, 50)).notifications.some((n) => n.sourceType === "irb_certificate" || n.type === "irb-council.concluded" || n.title === "GCN PGĐ-TD" || n.title === "KL PGĐ-TD"), false);
  assert.equal((await notifications.list(deputyScoped, 50)).notifications.some((n) => n.title === "GCN PP" || n.title === "KL PP"), false);
  await db.approvedProjectMember.delete({ where: { id: deputyProjMember.id } });

  // Thông báo irb_certificate chỉ hiện cho người có quyền đọc (PI/Thư ký/CV), ẩn với người ngoài/bị thu hồi/PGĐ-TD/PP
  assert.ok((await notifications.list(people.pi, 50)).notifications.some((n) => n.type === "irb-certificate.issued"));
  assert.ok((await notifications.list(secretary, 50)).notifications.some((n) => n.type === "irb-certificate.issued"));
  assert.equal((await notifications.list(revokable, 50)).notifications.some((n) => n.type === "irb-certificate.issued"), false);

  // DashboardService.getStats trả số liệu IRB khớp phạm vi quyền (outsider không thấy đề tài này)
  const headStats = await dashboard.getStats(people.head, {});
  assert.ok(headStats.irb.certified >= 1);
  const outsider = await f.candidate("NCV ngoài đơn vị");
  const outsiderStats = await dashboard.getStats(outsider, {});
  assert.equal(outsiderStats.projects.total, 0);
  assert.equal(outsiderStats.irb.totalDossiers, 0);
  assert.equal(outsiderStats.irb.certified, 0);
});

test("Story 22.7 (bổ sung): loại trừ vòng superseded trong mySeats/Dashboard, không đếm trùng supplement_requested và cô lập cache subjectRef", async () => {
  const f = await seedIrbFixture("22-7-MR", undefined, { fullDossierFiles: true });
  const { people } = f;
  const futureDeadline = new Date(Date.now() + 14 * 86400_000);
  const notifications = new NotificationsService(
    db,
    new ProposalParticipationService(db),
    new ProposalReviewAccessService(db),
    new ProposalManagementOfficerService(db)
  );
  const dashboard = new DashboardService(
    db,
    f.projects,
    new ProposalParticipationService(db),
    new ProposalReviewAccessService(db),
    new ProposalManagementOfficerService(db)
  );

  // Kiểm tra các bucket trung gian: pendingEthics -> inApproval -> established -> rejected + supplementRequested
  const headBefore = await dashboard.getStats(people.head, { unitId: f.org.id });
  assert.equal(headBefore.irb.pendingEthics, 1);
  assert.equal(headBefore.irb.inApproval, 0);

  const roster1 = await f.formFullCouncil(people.head);
  await f.submit(people.staff, "Trình vòng 1");
  const headInApproval = await dashboard.getStats(people.head, { unitId: f.org.id });
  assert.equal(headInApproval.irb.inApproval, 1);
  assert.equal(headInApproval.irb.pendingEthics, 0);

  await f.advance(people.board);
  await f.advance(people.head);
  await f.decide(people.director, "approve");
  const headEstablished = await dashboard.getStats(people.head, { unitId: f.org.id });
  assert.equal(headEstablished.irb.established, 1);

  // Chốt rejected -> supplement_requested + irbRejection: chỉ đếm vào rejected, không đếm trùng vào supplementRequested hay established
  await f.irb.submitReview(roster1.reviewer1.user, f.project.id, { recommendation: "rejected", comment: "Không đạt" });
  await f.irb.submitReview(roster1.reviewer2.user, f.project.id, { recommendation: "rejected", comment: "Không đạt" });
  await f.irb.finalizeConclusion(roster1.council_secretary.user, f.project.id, {
    decision: "rejected",
    riskLevel: "high",
    researchSubjects: "Bệnh nhân nội trú",
    meetingDate: new Date("2026-12-27T00:00:00.000Z"),
    summaryComment: "Không thông qua vòng 1",
    supplementDeadline: futureDeadline,
    contextVersion: await f.ctx()
  });
  const headRejected = await dashboard.getStats(people.head, { unitId: f.org.id });
  assert.equal(headRejected.irb.rejected, 1);
  assert.equal(headRejected.irb.established, 0);
  assert.equal(headRejected.irb.supplementRequested, 0);

  // PI nộp lại hồ sơ -> vòng 1 thành superseded -> ghế vòng 1 biến mất khỏi mySeats & Dashboard
  const round1Council = await db.irbCouncil.findFirst({ where: { projectId: f.project.id, roundNumber: 1 } });
  await f.ethics.updateSection(people.pi, f.project.id, { section: "commitment", value: true, contextVersion: await f.ctx() });
  await f.ethics.submit(people.pi, f.project.id, { contextVersion: await f.ctx() });
  assert.equal((await f.irb.mySeats(roster1.council_chair.user)).length, 0, "Ghế ở vòng superseded bị loại khỏi mySeats");
  assert.equal((await f.irb.mySeats(roster1.council_secretary.user)).length, 0);
  assert.equal((await dashboard.getStats(roster1.council_chair.user, {})).irb.myPendingReviews, 0);

  // [P17] Cô lập cache xung đột theo subjectRef trên thông báo approval cùng projectId & kind IRB_COUNCIL
  const r2Member = await f.candidate("Thành viên vòng 2");
  await f.saveDraft(people.head, new Date("2027-01-05T00:00:00.000Z"));
  const round2Council = await db.irbCouncil.findFirst({ where: { projectId: f.project.id, roundNumber: 2 } });
  // Thêm people.director vào ghế hội đồng vòng 1 (superseded) KHÔNG đủ; giả lập 2 tờ trình IRB_COUNCIL khác subjectRef:
  // Ở vòng 1, people.science có ghế trên round1Council; ở vòng 2, people.science KHÔNG có ghế trên round2Council.
  await db.irbCouncilMember.update({
    where: { id: roster1.committee_member.memberId },
    data: { userId: people.science.id }
  });
  const sub1 = await db.approvalSubmission.findFirst({ where: { kind: "IRB_COUNCIL", subjectId: f.project.id, subjectRef: round1Council.id } });
  const sub2 = await db.approvalSubmission.create({
    data: {
      kind: "IRB_COUNCIL",
      subjectType: "project",
      subjectId: f.project.id,
      subjectRef: round2Council.id,
      title: f.project.title,
      hostOrganizationUnitId: f.org.id,
      stage: "LEADERSHIP",
      status: "PENDING",
      signer: "DIRECTOR_OR_SCIENCE_DEPUTY",
      submittedById: people.staff.id,
      authorRole: "RESEARCH_MANAGEMENT_STAFF"
    }
  });
  await db.userNotification.createMany({
    data: [
      {
        userId: people.science.id,
        type: "approval.action-required",
        title: "Tờ trình IRB vòng 1",
        body: "Vòng 1 xung đột",
        link: `/projects/${f.project.id}/irb-council`,
        sourceType: "approval",
        sourceId: sub1.id,
        idempotencyKey: `test-subjref-r1:${sub1.id}`
      },
      {
        userId: people.science.id,
        type: "approval.action-required",
        title: "Tờ trình IRB vòng 2",
        body: "Vòng 2 hợp lệ",
        link: `/projects/${f.project.id}/irb-council`,
        sourceType: "approval",
        sourceId: sub2.id,
        idempotencyKey: `test-subjref-r2:${sub2.id}`
      }
    ]
  });
  const scienceInbox = await notifications.list(people.science, 50);
  assert.equal(scienceInbox.notifications.some((n) => n.title === "Tờ trình IRB vòng 1"), false, "Thông báo vòng 1 xung đột phải bị ẩn");
  assert.equal(scienceInbox.notifications.some((n) => n.title === "Tờ trình IRB vòng 2"), true, "Thông báo vòng 2 không xung đột vẫn phải hiển thị");

  // [P6] & [R6] Trên ghế invited khả dụng (submitted + draft): kiểm tra myPendingInvitations=1 & irb-council.invited trước/sau khi thành ApprovedProjectMember hiệu lực
  await db.approvalSubmission.delete({ where: { id: sub2.id } });
  const r2MemberSeatId = await f.invite(people.head, r2Member, "committee_member");
  assert.equal((await dashboard.getStats(r2Member, {})).irb.myPendingInvitations, 1);
  assert.ok((await notifications.list(r2Member, 50)).notifications.some((n) => n.type === "irb-council.invited" && n.link === `/projects/${f.project.id}/irb-council`));
  const tempProjectMember = await db.approvedProjectMember.create({
    data: { projectId: f.project.id, userId: r2Member.id, name: r2Member.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date(Date.now() - 1000), createdById: people.head.id }
  });
  assert.equal((await f.irb.mySeats(r2Member)).length, 0, "Người trở thành thành viên đề tài không còn trong mySeats");
  assert.equal((await dashboard.getStats(r2Member, {})).irb.myPendingInvitations, 0, "Dashboard loại ghế bị xung đột thành viên đề tài");
  assert.equal((await notifications.list(r2Member, 50)).notifications.some((n) => n.type === "irb-council.invited" && n.link === `/projects/${f.project.id}/irb-council`), false, "Notifications ẩn lời mời khi người nhận trở thành thành viên đề tài");
  await db.approvedProjectMember.delete({ where: { id: tempProjectMember.id } });

  // [R7] Khi PGĐ-TD có ghế IRB cá nhân khả dụng (hasOwnIrbTasks=true): trả restricted=true, đếm myPendingInvitations=1 và mọi số liệu danh mục vẫn bằng 0
  const oversightScopedMr = { ...people.oversight, organizationScopes: people.head.organizationScopes };
  const ovSeatId = await f.invite(people.head, oversightScopedMr, "council_chair");
  const ovStatsWithSeat = await dashboard.getStats(oversightScopedMr, { unitId: f.org.id });
  assert.ok(ovStatsWithSeat.irb);
  assert.equal(ovStatsWithSeat.irb.restricted, true);
  assert.equal(ovStatsWithSeat.irb.myPendingInvitations, 1);
  assert.equal(ovStatsWithSeat.irb.totalDossiers, 0);
  assert.equal(ovStatsWithSeat.irb.pendingEthics, 0);
  assert.equal(ovStatsWithSeat.irb.certified, 0);
  await f.revoke(people.head, ovSeatId, "Chỉ dùng cho test R7");

  // Khi hồ sơ chuyển supplement_requested trong lúc hội đồng draft đang có ghế invited -> canRespond=false & myPendingInvitations=0
  await f.ethics.requestSupplement(people.staff, f.project.id, { reason: "Bổ sung vòng 2", deadline: futureDeadline, contextVersion: await f.ctx() });
  const seatsSupplement = await f.irb.mySeats(r2Member);
  assert.equal(seatsSupplement[0].memberId, r2MemberSeatId);
  assert.equal(seatsSupplement[0].canRespond, false);
  assert.equal((await dashboard.getStats(r2Member, {})).irb.myPendingInvitations, 0);
});

test("Story 22.6 (bổ sung): cổng chặn requestSupplement theo trạng thái IRB/ghế hội đồng, syncIrbAfterResubmit cho draft và deadline rejected", async () => {
  const f = await seedIrbFixture("22-6-gate", undefined, { fullDossierFiles: true });
  const { people } = f;
  const futureDeadline = new Date(Date.now() + 14 * 86400_000);

  // Khi hội đồng IRB đang ở trạng thái draft: nộp lại sau bổ sung phải cập nhật dossierVersion lên 2;
  // đồng thời thành viên có ghế trên hội đồng draft bị chặn requestSupplement nếu có quyền quản lý
  await f.saveDraft(people.head, new Date("2026-12-26T00:00:00.000Z"));
  const supDraft = await f.ethics.requestSupplement(people.staff, f.project.id, {
    reason: "Bổ sung khi hội đồng IRB còn ở bản nháp",
    deadline: futureDeadline,
    contextVersion: await f.ctx()
  });
  assert.equal(supDraft.dossier.status, "supplement_requested");
  await f.ethics.updateSection(people.pi, f.project.id, { section: "commitment", value: true, contextVersion: await f.ctx() });
  await f.ethics.submit(people.pi, f.project.id, { contextVersion: await f.ctx() });
  const draftAfterResubmit = await f.irb.getCouncil(people.head, f.project.id);
  assert.equal(draftAfterResubmit.ethicsDossierVersion, 2);
  const councilRow = await db.irbCouncil.findFirst({ where: { projectId: f.project.id, status: "draft" } });
  assert.equal(councilRow?.dossierVersion, 2);

  // Lập đủ 5 người, trình thành lập -> in_approval -> requestSupplement bị chặn 400 WORKFLOW_STATE_DENIED
  const roster = await f.formFullCouncil(people.head);
  await f.submit(people.staff, "Trình thành lập IRB");
  await assert.rejects(
    async () => f.ethics.requestSupplement(people.staff, f.project.id, { reason: "Đang trình", deadline: futureDeadline, contextVersion: await f.ctx() }),
    coded(400, "WORKFLOW_STATE_DENIED")
  );

  // Ký thành lập -> established -> requestSupplement bị chặn 400 WORKFLOW_STATE_DENIED
  await f.advance(people.board);
  await f.advance(people.head);
  await f.decide(people.director, "approve");
  await assert.rejects(
    async () => f.ethics.requestSupplement(people.staff, f.project.id, { reason: "Đã thành lập", deadline: futureDeadline, contextVersion: await f.ctx() }),
    coded(400, "WORKFLOW_STATE_DENIED")
  );

  // Chốt rejected thiếu hoặc quá hạn supplementDeadline bị chặn 400 DEADLINE_INVALID
  await f.irb.submitReview(roster.reviewer1.user, f.project.id, { recommendation: "rejected", comment: "Chưa đạt" });
  await f.irb.submitReview(roster.reviewer2.user, f.project.id, { recommendation: "rejected", comment: "Cần làm lại" });
  await assert.rejects(
    async () => f.irb.finalizeConclusion(roster.council_secretary.user, f.project.id, {
      decision: "rejected",
      riskLevel: "high",
      researchSubjects: "Bệnh nhân (22-6-gate)",
      meetingDate: new Date("2026-12-26T00:00:00.000Z"),
      summaryComment: "Không thông qua",
      supplementDeadline: new Date(Date.now() - 86400_000),
      contextVersion: await f.ctx()
    }),
    coded(400, "DEADLINE_INVALID")
  );
});
