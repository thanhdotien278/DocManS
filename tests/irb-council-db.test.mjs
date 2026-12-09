import "dotenv/config";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { IRB_COUNCIL_STRUCTURE } from "../dist/apps/api/proposals-shared/council-formation.js";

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

  // Draft review có thể sửa bình thường; khi đã submitted thì trigger chặn UPDATE và DELETE.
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

  // Draft conclusion có thể sửa; khi finalized thì trigger chặn UPDATE và DELETE.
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
    () => db.irbConclusion.delete({ where: { id: conclusion.id } }),
    /finalized irb conclusions are immutable/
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
});
