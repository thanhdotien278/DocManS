import "dotenv/config";
import "reflect-metadata";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../dist/apps/api/app.module.js";
import { ApprovedProjectsService } from "../dist/apps/api/approved-projects/approved-projects.service.js";
import { projectContextVersion } from "../dist/apps/api/approved-projects/project-capability-v1.js";
import { AuditLogService } from "../dist/apps/api/auth/audit-log.service.js";
import { AuthStore } from "../dist/apps/api/auth/auth.store.js";
import { PasswordService } from "../dist/apps/api/auth/password.service.js";
import { ConferenceInvitationsService } from "../dist/apps/api/conferences/conference-invitations.service.js";
import { ConferencePapersService } from "../dist/apps/api/conferences/conference-papers.service.js";
import { ConferenceProgramService } from "../dist/apps/api/conferences/conference-program.service.js";
import { ConferencesService } from "../dist/apps/api/conferences/conferences.service.js";
import { DocumentRealtimeController } from "../dist/apps/api/document-realtime/document-realtime.controller.js";
import { DocumentRealtimeService } from "../dist/apps/api/document-realtime/document-realtime.service.js";
import { AuthService } from "../dist/apps/api/auth/auth.service.js";
import { requestContextMiddleware, shouldLogRequest } from "../dist/apps/api/infrastructure/observability/request-context.js";
import { proposalContextVersion } from "../dist/apps/api/proposals-shared/proposal-mutation.js";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { FilesService } from "../dist/apps/api/modules/files/files.service.js";
import { NotificationsService } from "../dist/apps/api/notifications/notifications.service.js";
import { ProposalManagementOfficerService } from "../dist/apps/api/proposals-shared/proposal-management-officer.service.js";
import { ProposalReviewAccessService } from "../dist/apps/api/proposals-shared/proposal-review-access.service.js";
import { RelatedDocumentsService } from "../dist/apps/api/related-documents/related-documents.service.js";
import { ProposalParticipationService } from "../dist/apps/api/research-proposals/proposal-participation.service.js";
import { ResearchProposalsService } from "../dist/apps/api/research-proposals/research-proposals.service.js";
import { ScientificDocumentsService } from "../dist/apps/api/scientific-documents/scientific-documents.service.js";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";

const pdfFile = (name = "doc.pdf", tag = "doc") => {
  const buffer = Buffer.from(`%PDF-1.4 ${tag}`);
  return {
    originalname: name,
    mimetype: "application/pdf",
    size: buffer.length,
    buffer
  };
};

describe("Story 21.1 SSE realtime stream, permission filtering, notifications, and proxy/observability", () => {
  let database;
  let db;
  let authStore;
  let auditLog;
  let notifications;
  let realtime;
  let scientificDocuments;
  let relatedDocuments;
  let filesService;
  let conferences;
  let invitations;
  let papers;
  let program;
  let proposals;
  let projects;

  let unitA;
  let unitB;
  let headA;
  let officerA;
  let piUser;
  let memberUser;
  let guestAcceptedUser;
  let guestSentUser;
  let outsiderUser;
  let project;
  let conference;
  let speakerPaper;

  const objects = new Map();
  const storage = {
    putObject: async ({ objectKey, content }) => {
      objects.set(objectKey, Buffer.from(content));
    },
    getObject: async (objectKey) => {
      if (!objects.has(objectKey)) throw new Error("NoSuchKey");
      return objects.get(objectKey);
    },
    deleteObject: async (objectKey) => {
      objects.delete(objectKey);
    }
  };

  let seq = 0;
  const nextCode = (prefix) => `${prefix}-${++seq}`;

  async function makeUser(systemRole, orgUnit, email) {
    const username = `u21_${++seq}`;
    const user = await db.user.create({
      data: {
        username,
        usernameKey: username.toLowerCase(),
        displayName: `User ${username}`,
        passwordHash: "x",
        credentialEmail: email ?? `${username}@docmans.test`,
        status: "active",
        systemRole,
        unit: orgUnit?.name ?? "Ngoài",
        ...(orgUnit ? { organizationScopes: { create: [{ organizationUnitId: orgUnit.id, isPrimary: true }] } } : {})
      }
    });
    if (systemRole !== "SYSTEM_ADMIN" && systemRole !== "STUDENT_USER" && orgUnit) {
      await db.researcherProfile.create({
        data: {
          managementOrganizationUnitId: orgUnit.id,
          linkedUserId: user.id,
          profileType: systemRole === "EXTERNAL_RESEARCHER_USER" ? "EXTERNAL" : "INTERNAL",
          fullName: user.displayName,
          fullNameKey: user.displayName.toLowerCase(),
          createdById: user.id,
          updatedById: user.id
        }
      });
    }
    const found = await authStore.findUserById(user.id);
    return authStore.toSafeUser(found);
  }

  before(async () => {
    database = await createMigratedDatabase("document_realtime");
    const originalUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database.url;
    db = new PrismaService();
    process.env.DATABASE_URL = originalUrl;
    await db.$connect();

    authStore = new AuthStore(db);
    auditLog = new AuditLogService(db);
    const participation = new ProposalParticipationService(db);
    const reviewAccess = new ProposalReviewAccessService(db);
    const managementOfficers = new ProposalManagementOfficerService(db);
    const fileCfg = { allowedExtensions: [".pdf", ".docx", ".xlsx"], maxFileSizeBytes: 5 * 1024 * 1024 };

    proposals = new ResearchProposalsService(db, auditLog, participation, reviewAccess, managementOfficers);
    projects = new ApprovedProjectsService(db, auditLog);
    notifications = new NotificationsService(db, participation, reviewAccess, managementOfficers);
    realtime = new DocumentRealtimeService(db, projects, participation, reviewAccess, managementOfficers);

    scientificDocuments = new ScientificDocumentsService(db, auditLog, storage, fileCfg, realtime);
    relatedDocuments = new RelatedDocumentsService(db, auditLog, storage, projects, proposals, fileCfg, realtime);
    filesService = new FilesService(db, storage, auditLog, participation, reviewAccess, fileCfg, managementOfficers, realtime);
    conferences = new ConferencesService(db, auditLog);
    const mail = { sendMail: async () => ({ messageId: "m-1" }) };
    invitations = new ConferenceInvitationsService(db, auditLog, new PasswordService(), mail, notifications);
    papers = new ConferencePapersService(db, auditLog, storage, notifications, fileCfg, realtime);
    program = new ConferenceProgramService(db, auditLog, storage, fileCfg, realtime);

    unitA = await db.organizationUnit.create({ data: { code: nextCode("UA"), name: "Khoa Nội" } });
    unitB = await db.organizationUnit.create({ data: { code: nextCode("UB"), name: "Khoa Ngoại" } });

    headA = await makeUser("RESEARCH_MANAGEMENT_HEAD", unitA);
    officerA = await makeUser("RESEARCH_MANAGEMENT_STAFF", unitA);
    piUser = await makeUser("RESEARCHER_INTERNAL_USER", unitA);
    memberUser = await makeUser("RESEARCHER_INTERNAL_USER", unitA);
    guestAcceptedUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    guestSentUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    outsiderUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);

    const intake = await db.proposalIntakePeriod.create({
      data: {
        code: nextCode("DOT"),
        title: "Đợt 2026",
        startsAt: new Date("2026-01-01T00:00:00Z"),
        endsAt: new Date("2027-01-01T00:00:00Z"),
        status: "open",
        applicableOrganizationUnitId: unitA.id,
        applicableOrganizationUnitIds: [unitA.id],
        requiredPackage: [{ code: "proposal-form", label: "Thuyết minh", allowedMimeTypes: ["application/pdf"], maxSizeMb: 5 }]
      }
    });

    const proposalRow = await db.researchProposal.create({
      data: {
        code: nextCode("DX"),
        intakePeriodId: intake.id,
        ownerId: piUser.id,
        hostOrganizationUnitId: unitA.id,
        title: "Đề xuất cho đề tài 21.1",
        status: "approved",
        submittedAt: new Date()
      }
    });
    const subEv = await db.proposalSubmissionEvent.create({
      data: {
        proposalId: proposalRow.id,
        actorId: piUser.id,
        fromStatus: "draft",
        toStatus: "submitted",
        snapshot: { id: proposalRow.id, ownerId: piUser.id, title: proposalRow.title, members: [] }
      }
    });
    const dec = await db.proposalDecision.create({
      data: {
        proposalId: proposalRow.id,
        decision: "approved",
        decidedById: headA.id,
        fromStatus: "ready_for_approval",
        toStatus: "approved"
      }
    });
    project = await db.approvedProject.create({
      data: {
        code: nextCode("DT"),
        proposalId: proposalRow.id,
        sourceSubmissionEventId: subEv.id,
        sourceDecisionId: dec.id,
        hostOrganizationUnitId: unitA.id,
        title: "Đề tài realtime 21.1",
        scopeSnapshot: { title: "Đề tài realtime 21.1" },
        status: "executing",
        createdById: officerA.id,
        members: {
          create: [
            { userId: piUser.id, name: piUser.displayName, role: "TOPIC_PI", participationRole: "TOPIC_PI", status: "ACTIVE", effectiveFrom: new Date("2026-01-01"), createdById: officerA.id },
            { userId: memberUser.id, name: memberUser.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: new Date("2026-01-01"), createdById: officerA.id }
          ]
        }
      }
    });
    await db.projectManagementOfficer.create({
      data: {
        projectId: project.id,
        officerUserId: officerA.id,
        assignedById: headA.id,
        status: "ACTIVE",
        effectiveFrom: new Date("2026-01-01")
      }
    });

    const daysFromNow = (days) => new Date(Date.now() + days * 86_400_000);
    const createdConf = await conferences.create(headA, {
      title: "Hội nghị realtime 21.1",
      description: null,
      level: "academy",
      hostOrganizationUnitId: unitA.id,
      location: "Hội trường A",
      startsAt: daysFromNow(30),
      endsAt: daysFromNow(31),
      responseDeadline: null,
      abstractDeadline: daysFromNow(10),
      fullPaperDeadline: daysFromNow(20)
    });
    conference = createdConf.conference;
    await conferences.assignOfficer(headA, conference.id, { userId: officerA.id, version: conference.version });
    await invitations.addInvitations(officerA, conference.id, [
      { kind: "speaker", userId: guestAcceptedUser.id },
      { kind: "delegate", userId: guestSentUser.id }
    ]);
    const invRows = await db.conferenceInvitation.findMany({ where: { conferenceId: conference.id } });
    const invAccepted = invRows.find((i) => i.userId === guestAcceptedUser.id);
    const invSent = invRows.find((i) => i.userId === guestSentUser.id);
    await invitations.sendMailing(officerA, conference.id, { kind: "invitation", invitationIds: [invAccepted.id, invSent.id] });
    await invitations.respondInApp(guestAcceptedUser, invAccepted.id, { decision: "accept" });
    const myConfs = await papers.myConferences(guestAcceptedUser);
    speakerPaper = myConfs.find((c) => c.conference.id === conference.id).paper;
  });

  after(async () => {
    realtime?.onModuleDestroy();
    await db?.$disconnect();
    await database?.drop();
  });

  it("emits connected immediately and periodic heartbeat at configured interval", async () => {
    const received = [];
    const sub = realtime.streamForUser(outsiderUser, 20).subscribe((msg) => {
      received.push(msg);
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 75));
      assert.ok(received.length >= 3, `expected connected + >=2 heartbeats, got ${received.length}`);
      assert.equal(received[0].type, "connected");
      assert.ok(typeof received[0].data.connectedAt === "string");
      const heartbeats = received.filter((m) => m.type === "heartbeat");
      assert.ok(heartbeats.length >= 2);
      assert.ok(typeof heartbeats[0].data.ts === "string");
    } finally {
      sub.unsubscribe();
    }
  });

  it("streams ACTIVE scientific_document events to all users, redacts INACTIVE/deleted metadata to 'removed' for non-managers, and filters INACTIVE edits", async () => {
    const managerEvents = [];
    const regularEvents = [];
    const subMgr = realtime.streamForUser(headA, 0).subscribe((m) => {
      if (m.type === "document.changed") managerEvents.push(m.data);
    });
    const subUser = realtime.streamForUser(outsiderUser, 0).subscribe((m) => {
      if (m.type === "document.changed") regularEvents.push(m.data);
    });

    try {
      // 1. Create ACTIVE PLAN document -> both receive full event AND outsiderUser receives UserNotification
      const doc = await scientificDocuments.createDocument(
        headA,
        { documentNumber: "KH-21-01", title: "Kế hoạch NCKH 2026", category: "PLAN", planYear: 2026 },
        pdfFile("kh-21-01.pdf", "plan1")
      );

      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(managerEvents.length, 1);
      assert.equal(regularEvents.length, 1);
      assert.equal(regularEvents[0].action, "created");
      assert.equal(regularEvents[0].title, "Kế hoạch NCKH 2026");

      const notifRegularActive = await notifications.list(outsiderUser, 50);
      assert.ok(notifRegularActive.notifications.some((n) => n.title.includes("KH-21-01")));

      // 2. Transition ACTIVE -> INACTIVE (even with a new secret title in same PATCH)
      await scientificDocuments.updateDocument(headA, doc.id, {
        status: "INACTIVE",
        title: "Tiêu đề mật sau khi hết hiệu lực"
      });
      await new Promise((resolve) => setTimeout(resolve, 40));

      assert.equal(managerEvents.length, 2);
      assert.equal(managerEvents[1].action, "status_changed");
      assert.equal(managerEvents[1].title, "Tiêu đề mật sau khi hết hiệu lực");

      assert.equal(regularEvents.length, 2);
      assert.equal(regularEvents[1].action, "removed");
      assert.equal(regularEvents[1].documentId, doc.id);
      assert.equal(regularEvents[1].title, undefined);
      assert.equal(regularEvents[1].category, undefined);
      assert.equal(regularEvents[1].status, undefined);
      assert.equal(regularEvents[1].actorId, undefined);
      assert.equal(regularEvents[1].actorName, undefined);

      // 3. Updating while already INACTIVE is completely filtered out for non-managers
      await scientificDocuments.updateDocument(headA, doc.id, { title: "Tiêu đề sửa kín" });
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(managerEvents.length, 3);
      assert.equal(regularEvents.length, 2, "regular user must not receive updates on already-INACTIVE doc");

      // 4. NotificationsService.authorized hides INACTIVE scientific_document notifications from non-manager, keeps for manager
      const rawUserNotifs = await db.userNotification.findMany({ where: { userId: outsiderUser.id, sourceType: "scientific_document", sourceId: doc.id } });
      assert.equal(rawUserNotifs.length, 1);
      assert.equal((await notifications.authorized(outsiderUser, rawUserNotifs)).length, 0);
      assert.equal((await notifications.authorized(officerA, rawUserNotifs)).length, 1);
    } finally {
      subMgr.unsubscribe();
      subUser.unsubscribe();
    }
  });

  it("delivers related_document.changed and UserNotification only to authorized entity readers, and suppresses publish on rollback", async () => {
    const piEvents = [];
    const outsiderEvents = [];
    const acceptedGuestEvents = [];

    const subPi = realtime.streamForUser(piUser, 0).subscribe((m) => {
      if (m.type === "related_document.changed") piEvents.push(m.data);
    });
    const subOutsider = realtime.streamForUser(outsiderUser, 0).subscribe((m) => {
      if (m.type === "related_document.changed") outsiderEvents.push(m.data);
    });
    const subGuest = realtime.streamForUser(guestAcceptedUser, 0).subscribe((m) => {
      if (m.type === "related_document.changed") acceptedGuestEvents.push(m.data);
    });

    try {
      // Attach DECISION to approved_project as officerA
      const projRel = await relatedDocuments.createRelatedDocument(
        officerA,
        {
          entityType: "approved_project",
          entityId: project.id,
          documentKind: "DECISION",
          title: "Quyết định giao đề tài 21.1"
        },
        pdfFile("qd-21-1.pdf", "qd")
      );

      // Attach PLAN to scientific_conference as officerA
      const confRel = await relatedDocuments.createRelatedDocument(
        officerA,
        {
          entityType: "scientific_conference",
          entityId: conference.id,
          documentKind: "PLAN",
          title: "Kế hoạch tổ chức hội nghị 21.1"
        },
        pdfFile("kh-hn.pdf", "khhn")
      );

      await new Promise((resolve) => setTimeout(resolve, 60));

      assert.equal(piEvents.length, 1);
      assert.equal(piEvents[0].documentId, projRel.id);
      assert.equal(acceptedGuestEvents.length, 1);
      assert.equal(acceptedGuestEvents[0].documentId, confRel.id);
      assert.equal(outsiderEvents.length, 0, "outsider must not receive project or conference related_document events");

      // Check UserNotification created for project members & conference invitees (excluding actor officerA)
      const piInbox = await notifications.list(piUser, 50);
      assert.ok(piInbox.notifications.some((n) => n.title.includes("Quyết định giao đề tài 21.1")));
      const officerInbox = await notifications.list(officerA, 50);
      assert.ok(!officerInbox.notifications.some((n) => n.title.includes("Quyết định giao đề tài 21.1")), "actor excluded from own notification");

      // NotificationsService.authorized check for related_document
      const projNotifRow = await db.userNotification.findFirst({ where: { sourceType: "related_document", sourceId: projRel.id } });
      assert.ok(projNotifRow);
      assert.equal((await notifications.authorized(piUser, [projNotifRow])).length, 1);
      assert.equal((await notifications.authorized(outsiderUser, [projNotifRow])).length, 0);

      // Post-commit guarantee: if DB transaction fails, NO realtime event is published
      const failingPrisma = new Proxy(db, {
        get(target, prop) {
          if (prop === "$transaction") {
            return async (work) => {
              const fakeTx = new Proxy(target, {
                get(t, p) {
                  if (p === "relatedDocument") {
                    return {
                      create: async () => {
                        throw new Error("simulated tx failure");
                      }
                    };
                  }
                  return Reflect.get(t, p);
                }
              });
              return work(fakeTx);
            };
          }
          return Reflect.get(target, prop);
        }
      });
      const rollbackRel = new RelatedDocumentsService(failingPrisma, auditLog, storage, projects, proposals, undefined, realtime);
      await assert.rejects(
        () =>
          rollbackRel.createRelatedDocument(
            officerA,
            { entityType: "approved_project", entityId: project.id, documentKind: "DECISION", title: "Rollback" },
            pdfFile("rb.pdf", "rb")
          ),
        /simulated tx failure/
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(piEvents.length, 1, "rolled-back transaction must not emit realtime event");
    } finally {
      subPi.unsubscribe();
      subOutsider.unsubscribe();
      subGuest.unsubscribe();
    }
  });

  it("enforces FilesService, ConferencePapersService, and ConferenceProgramService entity_file.changed permissions", async () => {
    const piFileEvents = [];
    const memberFileEvents = [];
    const officerFileEvents = [];
    const acceptedGuestFileEvents = [];
    const sentGuestFileEvents = [];
    const outsiderFileEvents = [];

    const subs = [
      realtime.streamForUser(piUser, 0).subscribe((m) => m.type === "entity_file.changed" && piFileEvents.push(m.data)),
      realtime.streamForUser(memberUser, 0).subscribe((m) => m.type === "entity_file.changed" && memberFileEvents.push(m.data)),
      realtime.streamForUser(officerA, 0).subscribe((m) => m.type === "entity_file.changed" && officerFileEvents.push(m.data)),
      realtime.streamForUser(guestAcceptedUser, 0).subscribe((m) => m.type === "entity_file.changed" && acceptedGuestFileEvents.push(m.data)),
      realtime.streamForUser(guestSentUser, 0).subscribe((m) => m.type === "entity_file.changed" && sentGuestFileEvents.push(m.data)),
      realtime.streamForUser(outsiderUser, 0).subscribe((m) => m.type === "entity_file.changed" && outsiderFileEvents.push(m.data))
    ];

    try {
      // 1a. FilesService FUNDING_VOUCHER on approved_project: officer & PI (canViewFunding) see it, outsider does NOT
      const projectRow = await db.approvedProject.findUnique({ where: { id: project.id } });
      await filesService.uploadFile(officerA, {
        contextVersion: projectContextVersion(projectRow),
        relatedEntityType: "approved_project",
        relatedEntityId: project.id,
        filePurpose: "FUNDING_VOUCHER",
        fileName: "chung-tu.pdf",
        mimeType: "application/pdf",
        sizeBytes: pdfFile().size,
        content: pdfFile().buffer
      });

      // 1b. FilesService general project file uploaded by PI: PI & officer see it, another member & outsider do NOT
      await filesService.uploadFile(piUser, {
        contextVersion: projectContextVersion(projectRow),
        relatedEntityType: "approved_project",
        relatedEntityId: project.id,
        filePurpose: "PROJECT_EVIDENCE",
        fileName: "minh-chung-pi.pdf",
        mimeType: "application/pdf",
        sizeBytes: pdfFile().size,
        content: pdfFile().buffer
      });

      // 2. FilesService on scientific_conference: sent & accepted invitees + officer see it, outsider does NOT
      const confV = (await conferences.detail(officerA, conference.id)).conference.version;
      await filesService.uploadFile(officerA, {
        contextVersion: confV,
        relatedEntityType: "scientific_conference",
        relatedEntityId: conference.id,
        filePurpose: "CONFERENCE_NOTICE",
        fileName: "thong-bao-hn.pdf",
        mimeType: "application/pdf",
        sizeBytes: pdfFile().size,
        content: pdfFile().buffer
      });

      // 3. ConferencePapersService.submit with file: paper owner & officer see it, sent delegate & outsider do NOT
      await papers.submit(
        guestAcceptedUser,
        speakerPaper.id,
        { version: speakerPaper.version, kind: "abstract", title: "Tham luận 1", abstractText: "Nội dung", authors: [{ fullName: guestAcceptedUser.displayName }] },
        pdfFile("tom-tat.pdf", "abs")
      );

      // 4. ConferenceProgramService.uploadProceedings: close submission, create/publish program, upload proceedings
      //    -> accepted invitee & officer see it, sent-only invitee & outsider do NOT
      const confAfter = (await conferences.detail(officerA, conference.id)).conference;
      await conferences.transition(officerA, conference.id, "close-submission", { version: confAfter.version, reason: "Đủ bài" });
      await db.conferenceSession.create({
        data: {
          conferenceId: conference.id,
          kind: "plenary",
          name: "Phiên toàn thể",
          startsAt: new Date(confAfter.startsAt.getTime() + 60 * 60 * 1000),
          endsAt: new Date(confAfter.startsAt.getTime() + 3 * 60 * 60 * 1000)
        }
      });
      await program.publish(officerA, conference.id, { acknowledgeUnscheduled: true });
      await program.uploadProceedings(officerA, conference.id, { isbn: "978-1-23", note: "Kỷ yếu" }, pdfFile("ky-yeu.pdf", "proc"));

      await new Promise((resolve) => setTimeout(resolve, 60));

      assert.equal(piFileEvents.length, 2, "PI receives funding voucher and own project evidence");
      assert.equal(memberFileEvents.length, 1, "member receives funding voucher only, not PI's private evidence upload");
      assert.equal(outsiderFileEvents.length, 0, "outsider must not receive any entity_file event");
      assert.equal(officerFileEvents.length, 5, "officer receives funding voucher, PI evidence, conference file, paper file, and proceedings");
      assert.equal(acceptedGuestFileEvents.length, 3, "accepted speaker receives conference file, own paper file, and proceedings");
      assert.equal(sentGuestFileEvents.length, 1, "sent-only delegate receives general conference file only (not paper or proceedings)");
    } finally {
      for (const s of subs) s.unsubscribe();
    }
  });

  it("redacts actor for blind proposal reviewers, hides COUNCIL_MINUTES from participants, and authorizes proposal related_document notifications", async () => {
    const reviewerUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    const intakeRow = await db.proposalIntakePeriod.findFirst();
    const submittedAt = new Date();
    const underReviewProp = await db.researchProposal.create({
      data: {
        code: nextCode("DXR"),
        intakePeriodId: intakeRow.id,
        ownerId: piUser.id,
        hostOrganizationUnitId: unitA.id,
        title: "Đề xuất đang phản biện 21.1",
        status: "under_review",
        submittedAt
      }
    });
    const sub = await db.proposalSubmissionEvent.create({
      data: {
        proposalId: underReviewProp.id,
        actorId: piUser.id,
        fromStatus: "draft",
        toStatus: "submitted",
        submittedAt,
        snapshot: { id: underReviewProp.id, ownerId: piUser.id, title: underReviewProp.title, members: [], attachments: [], requiredPackage: [] }
      }
    });
    await db.proposalManagementOfficer.create({
      data: {
        proposalId: underReviewProp.id,
        officerUserId: officerA.id,
        assignedById: headA.id,
        status: "ACTIVE",
        effectiveFrom: new Date("2026-01-01")
      }
    });
    await db.proposalReviewAssignment.create({
      data: {
        proposalId: underReviewProp.id,
        reviewerUserId: reviewerUser.id,
        assignedById: headA.id,
        assignmentRole: "reviewer",
        status: "assigned",
        invitationStatus: "accepted",
        councilEstablishedAt: new Date(),
        reviewedSubmissionEventId: sub.id
      }
    });

    const reviewerEvents = [];
    const piPropEvents = [];
    const subRev = realtime.streamForUser(reviewerUser, 0).subscribe((m) => reviewerEvents.push(m.data));
    const subPi = realtime.streamForUser(piUser, 0).subscribe((m) => piPropEvents.push(m.data));
    try {
      const rel = await relatedDocuments.createRelatedDocument(
        officerA,
        {
          entityType: "research_proposal",
          entityId: underReviewProp.id,
          documentKind: "ANNOUNCEMENT",
          title: "Thông báo họp hội đồng"
        },
        pdfFile("tb.pdf", "tb")
      );
      realtime.publish({
        eventId: randomUUID(),
        type: "entity_file.changed",
        scope: "entity_file",
        entityType: "research_proposal",
        entityId: underReviewProp.id,
        documentId: "f-minutes",
        action: "created",
        title: "bien-ban.pdf",
        fileName: "bien-ban.pdf",
        status: "active",
        actorId: officerA.id,
        actorName: officerA.displayName,
        occurredAt: new Date().toISOString(),
        meta: { filePurpose: "COUNCIL_MINUTES", uploadedById: officerA.id }
      });

      await new Promise((resolve) => setTimeout(resolve, 60));

      const revRel = reviewerEvents.find((e) => e.type === "related_document.changed");
      assert.ok(revRel, "assigned reviewer receives proposal related_document event");
      assert.equal(revRel.actorId, "", "blind reviewer does not see actorId");
      assert.equal(revRel.actorName, "", "blind reviewer does not see actorName");
      assert.ok(!piPropEvents.some((e) => e.type === "entity_file.changed"), "participant does not receive COUNCIL_MINUTES event");

      const notifRow = await db.userNotification.findFirst({ where: { sourceType: "related_document", sourceId: rel.id } });
      assert.ok(notifRow);
      assert.equal((await notifications.authorized(piUser, [notifRow])).length, 1);
      assert.equal((await notifications.authorized(outsiderUser, [notifRow])).length, 0);
    } finally {
      subRev.unsubscribe();
      subPi.unsubscribe();
    }
  });

  it("handles errors in canDeliverTo fail-closed", async () => {
    const brokenRealtime = new DocumentRealtimeService({
      approvedProject: { findUnique: async () => { throw new Error("db error"); } }
    });
    const ok = await brokenRealtime.canDeliverTo(piUser, {
      eventId: randomUUID(),
      type: "related_document.changed",
      scope: "related_document",
      entityType: "approved_project",
      entityId: "missing",
      documentId: "d-1",
      action: "created",
      title: "T",
      documentKind: "DECISION",
      occurredAt: new Date().toISOString()
    });
    assert.equal(ok, false);
  });

  it("exposes GET /api/v1/documents/stream over HTTP with SessionAuthGuard (401 unauthenticated, 200 text/event-stream + X-Accel-Buffering: no + connected)", async () => {
    const originalUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database.url;
    let app;
    const ac = new AbortController();
    try {
      app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
      await app.listen(0, "127.0.0.1");
      const base = `${await app.getUrl()}/api/v1`;

      const unauth = await fetch(`${base}/documents/stream`);
      assert.equal(unauth.status, 401);

      const token = randomUUID();
      await db.session.create({
        data: {
          id: createHash("sha256").update(token).digest("hex"),
          userId: piUser.id,
          credentialVersion: 0,
          expiresAt: new Date(Date.now() + 60_000)
        }
      });

      const res = await fetch(`${base}/documents/stream`, {
        headers: { Cookie: `rtms_session=${token}` },
        signal: ac.signal
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type") ?? "", /^text\/event-stream/);
      assert.equal(res.headers.get("x-accel-buffering"), "no");
      assert.match(res.headers.get("cache-control") ?? "", /no-transform/);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (!buf.includes("event: connected")) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
      }
      assert.match(buf, /event: connected/);
      assert.match(buf, /"connectedAt"/);

      const appRealtime = app.get(DocumentRealtimeService);
      appRealtime.publish({
        eventId: randomUUID(),
        type: "document.changed",
        scope: "scientific_document",
        entityType: "scientific_document",
        entityId: "http-doc-1",
        documentId: "http-doc-1",
        action: "created",
        title: "Văn bản SSE HTTP",
        category: "PLAN",
        status: "ACTIVE",
        actorId: headA.id,
        actorName: headA.displayName,
        occurredAt: new Date().toISOString()
      });
      while (!buf.includes("event: document.changed")) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
      }
      assert.match(buf, /event: document\.changed/);
      assert.match(buf, /http-doc-1/);

      ac.abort();
      await reader.cancel().catch(() => undefined);
    } finally {
      ac.abort();
      await app?.close();
      process.env.DATABASE_URL = originalUrl;
    }
  });

  it("suppresses slow-request logging on SSE stream path and configures nginx no-buffering", () => {
    assert.equal(shouldLogRequest(undefined, 200, 60_000, "/api/v1/documents/stream"), false);
    assert.equal(shouldLogRequest(undefined, 200, 60_000, "/api/v1/documents/stream/"), false);
    assert.equal(shouldLogRequest(undefined, 500, 60_000, "/api/v1/documents/stream"), true);
    assert.equal(shouldLogRequest(undefined, 200, 1500, "/api/v1/scientific-documents"), true);

    const emitted = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    const origErrWrite = process.stderr.write.bind(process.stderr);
    const origHrtime = process.hrtime.bigint;
    let fakeTick = 0n;
    process.stdout.write = (chunk) => {
      emitted.push(String(chunk));
      return true;
    };
    process.stderr.write = (chunk) => {
      emitted.push(String(chunk));
      return true;
    };
    process.hrtime.bigint = () => {
      fakeTick = fakeTick === 0n ? 2_000_000_000n : 0n;
      return fakeTick;
    };
    try {
      const invokeSlowFinish = (originalUrl, statusCode) => {
        fakeTick = 2_000_000_000n;
        let finishCb;
        const req = { headers: {}, method: "GET", originalUrl, currentUser: { id: "u-req-1" } };
        const res = {
          statusCode,
          setHeader() {},
          on(ev, cb) {
            if (ev === "finish") finishCb = cb;
          }
        };
        requestContextMiddleware(undefined)(req, res, () => {});
        finishCb?.();
      };
      invokeSlowFinish("/api/v1/documents/stream?token=1", 200);
      invokeSlowFinish("/api/v1/documents/stream/", 200);
      assert.equal(emitted.length, 0, "requestContextMiddleware(undefined) must suppress slow-request log on SSE stream");
      invokeSlowFinish("/api/v1/scientific-documents", 200);
      assert.equal(emitted.length, 1);
      assert.match(emitted[0], /"path":"\/api\/v1\/scientific-documents"/);
      invokeSlowFinish("/api/v1/documents/stream", 500);
      assert.equal(emitted.length, 2);
      assert.match(emitted[1], /"status":500/);
    } finally {
      process.hrtime.bigint = origHrtime;
      process.stdout.write = origWrite;
      process.stderr.write = origErrWrite;
    }

    const nginxConf = readFileSync(new URL("../nginx/conf.d/rtms.conf", import.meta.url), "utf8");
    assert.match(nginxConf, /location = \/api\/v1\/documents\/stream/);
    assert.match(nginxConf, /proxy_buffering off;/);
    assert.match(nginxConf, /proxy_cache off;/);
    assert.match(nginxConf, /proxy_http_version 1\.1;/);
    assert.match(nginxConf, /proxy_set_header Connection "";/);
    assert.match(nginxConf, /proxy_read_timeout 3600s;/);

    assert.ok(DocumentRealtimeController);
  });

  it("handles deleting ACTIVE vs already-INACTIVE scientific_document and hides deleted doc notifications", async () => {
    const managerEvents = [];
    const regularEvents = [];
    const subMgr = realtime.streamForUser(headA, 0).subscribe((m) => {
      if (m.type === "document.changed") managerEvents.push(m.data);
    });
    const subReg = realtime.streamForUser(outsiderUser, 0).subscribe((m) => {
      if (m.type === "document.changed") regularEvents.push(m.data);
    });

    try {
      const activeDoc = await scientificDocuments.createDocument(
        headA,
        { documentNumber: nextCode("NQ-21"), title: "Quy chế nội bộ 21.1", category: "INTERNAL_REGULATION" },
        pdfFile("qc-21.pdf", "qc")
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
      const inboxBefore = await notifications.list(outsiderUser, 50);
      assert.ok(inboxBefore.notifications.some((n) => n.title.includes(activeDoc.documentNumber)));

      await scientificDocuments.deleteDocument(headA, activeDoc.id);
      await new Promise((resolve) => setTimeout(resolve, 40));

      const mgrDel = managerEvents.find((e) => e.documentId === activeDoc.id && e.action === "deleted");
      const regDel = regularEvents.find((e) => e.documentId === activeDoc.id && e.action === "removed");
      assert.ok(mgrDel);
      assert.ok(regDel);
      assert.equal(regDel.title, undefined);
      assert.equal(regDel.status, undefined);

      const inboxAfter = await notifications.list(outsiderUser, 50);
      assert.equal(inboxAfter.notifications.some((n) => n.title.includes(activeDoc.documentNumber)), false);

      const inactiveDoc = await scientificDocuments.createDocument(
        headA,
        { documentNumber: nextCode("LUAT-21"), title: "Văn bản chuyển ẩn", category: "LAW_REGULATION" },
        pdfFile("luat-21.pdf", "law")
      );
      await scientificDocuments.updateDocument(headA, inactiveDoc.id, { status: "INACTIVE" });
      await new Promise((resolve) => setTimeout(resolve, 40));
      const countBeforeInactiveDelete = regularEvents.length;

      await scientificDocuments.deleteDocument(headA, inactiveDoc.id);
      await new Promise((resolve) => setTimeout(resolve, 40));

      assert.ok(managerEvents.some((e) => e.documentId === inactiveDoc.id && e.action === "deleted"));
      assert.equal(
        regularEvents.length,
        countBeforeInactiveDelete,
        "regular user must NOT receive 'removed' when deleting an already-INACTIVE document"
      );
    } finally {
      subMgr.unsubscribe();
      subReg.unsubscribe();
    }
  });

  it("streams related_document updates/deletes, filters non-notifiable kinds, and handles conference guest notifications & revocation", async () => {
    const revokableGuest = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    await invitations.addInvitations(officerA, conference.id, [{ kind: "delegate", userId: revokableGuest.id }]);
    const invRow = await db.conferenceInvitation.findFirst({ where: { conferenceId: conference.id, userId: revokableGuest.id } });
    await invitations.sendMailing(officerA, conference.id, { kind: "invitation", invitationIds: [invRow.id] });
    await invitations.respondInApp(revokableGuest, invRow.id, { decision: "accept" });

    const piEvents = [];
    const outsiderEvents = [];
    const subPi = realtime.streamForUser(piUser, 0).subscribe((m) => {
      if (m.type === "related_document.changed") piEvents.push(m.data);
    });
    const subOut = realtime.streamForUser(outsiderUser, 0).subscribe((m) => {
      if (m.type === "related_document.changed") outsiderEvents.push(m.data);
    });

    try {
      const rel = await relatedDocuments.createRelatedDocument(
        officerA,
        { entityType: "approved_project", entityId: project.id, documentKind: "DECISION", title: "Quyết định ban đầu" },
        pdfFile("qd-upd.pdf", "qdu")
      );
      await relatedDocuments.updateRelatedDocument(officerA, rel.id, {
        title: "Quyết định sửa đổi",
        documentKind: "DECISION",
        status: "ARCHIVED"
      });
      await relatedDocuments.deleteRelatedDocument(officerA, rel.id);
      await new Promise((resolve) => setTimeout(resolve, 50));

      assert.ok(piEvents.some((e) => e.documentId === rel.id && e.action === "created"));
      assert.ok(piEvents.some((e) => e.documentId === rel.id && e.action === "updated" && e.title === "Quyết định sửa đổi" && e.status === "ARCHIVED"));
      assert.ok(piEvents.some((e) => e.documentId === rel.id && e.action === "deleted"));
      assert.equal(outsiderEvents.length, 0);

      const piInboxAfterDelete = await notifications.list(piUser, 50);
      assert.equal(piInboxAfterDelete.notifications.some((n) => n.title.includes("Quyết định ban đầu")), false);

      const contractRel = await relatedDocuments.createRelatedDocument(
        officerA,
        { entityType: "approved_project", entityId: project.id, documentKind: "CONTRACT", title: "Hợp đồng không thông báo" },
        pdfFile("hd.pdf", "hd")
      );
      const otherRel = await relatedDocuments.createRelatedDocument(
        officerA,
        { entityType: "approved_project", entityId: project.id, documentKind: "OTHER", title: "Tài liệu khác" },
        pdfFile("khac.pdf", "kh")
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.ok(piEvents.some((e) => e.documentId === contractRel.id));
      assert.ok(piEvents.some((e) => e.documentId === otherRel.id));
      assert.equal(
        await db.userNotification.count({ where: { sourceType: "related_document", sourceId: { in: [contractRel.id, otherRel.id] } } }),
        0
      );

      const confNotifRel = await relatedDocuments.createRelatedDocument(
        headA,
        { entityType: "scientific_conference", entityId: conference.id, documentKind: "PLAN", title: "Kế hoạch hội nghị cho khách mời" },
        pdfFile("kh-hn-guest.pdf", "khg")
      );
      assert.ok(confNotifRel.id);
      assert.ok((await notifications.list(officerA, 50)).notifications.some((n) => n.title.includes("Kế hoạch hội nghị cho khách mời")));
      assert.ok((await notifications.list(revokableGuest, 50)).notifications.some((n) => n.title.includes("Kế hoạch hội nghị cho khách mời")));
      assert.equal((await notifications.list(headA, 50)).notifications.some((n) => n.title.includes("Kế hoạch hội nghị cho khách mời")), false);
      assert.equal((await notifications.list(outsiderUser, 50)).notifications.some((n) => n.title.includes("Kế hoạch hội nghị cho khách mời")), false);

      await db.conferenceInvitation.update({ where: { id: invRow.id }, data: { status: "revoked" } });
      assert.equal((await notifications.list(revokableGuest, 50)).notifications.some((n) => n.title.includes("Kế hoạch hội nghị cho khách mời")), false);
    } finally {
      subPi.unsubscribe();
      subOut.unsubscribe();
    }
  });

  it("enforces file update/delete, oversight/leadership denials, conference paper isolation, COUNCIL_MINUTES upload, ethics_dossier, and acceptance_dossier permissions", async () => {
    const oversightUser = await makeUser("RESEARCH_OVERSIGHT_AUTHORITY", unitA);
    const leadershipUser = await makeUser("LEADERSHIP_APPROVAL_AUTHORITY", unitA);
    const deputyUser = await makeUser("RESEARCH_MANAGEMENT_DEPUTY_HEAD", unitA);
    const councilMemberUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    const guest2User = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    const councilSecretaryUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    const plainReviewerUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);

    const daysFromNow = (days) => new Date(Date.now() + days * 86_400_000);
    const conf2Created = await conferences.create(headA, {
      title: "Hội nghị cô lập báo cáo 21.1",
      description: null,
      level: "academy",
      hostOrganizationUnitId: unitA.id,
      location: "Phòng B",
      startsAt: daysFromNow(40),
      endsAt: daysFromNow(41),
      responseDeadline: null,
      abstractDeadline: daysFromNow(15),
      fullPaperDeadline: daysFromNow(25)
    });
    const conf2 = conf2Created.conference;
    await conferences.assignOfficer(headA, conf2.id, { userId: officerA.id, version: conf2.version });
    await invitations.addInvitations(officerA, conf2.id, [
      { kind: "speaker", userId: guestAcceptedUser.id },
      { kind: "speaker", userId: guest2User.id }
    ]);
    const inv2Rows = await db.conferenceInvitation.findMany({ where: { conferenceId: conf2.id } });
    await invitations.sendMailing(officerA, conf2.id, { kind: "invitation", invitationIds: inv2Rows.map((r) => r.id) });
    for (const u of [guestAcceptedUser, guest2User]) {
      const inv = inv2Rows.find((r) => r.userId === u.id);
      await invitations.respondInApp(u, inv.id, { decision: "accept" });
    }
    const speaker1Paper2 = (await papers.myConferences(guestAcceptedUser)).find((c) => c.conference.id === conf2.id).paper;

    const intakeRow = await db.proposalIntakePeriod.findFirst();
    const submittedAt = new Date();
    const prop2 = await db.researchProposal.create({
      data: {
        code: nextCode("DXM"),
        intakePeriodId: intakeRow.id,
        ownerId: piUser.id,
        hostOrganizationUnitId: unitA.id,
        title: "Đề xuất thử biên bản 21.1",
        status: "under_review",
        submittedAt
      }
    });
    const sub2 = await db.proposalSubmissionEvent.create({
      data: {
        proposalId: prop2.id,
        actorId: piUser.id,
        fromStatus: "draft",
        toStatus: "submitted",
        submittedAt,
        snapshot: { id: prop2.id, ownerId: piUser.id, title: prop2.title, members: [], attachments: [], requiredPackage: [] }
      }
    });
    await db.proposalManagementOfficer.create({
      data: { proposalId: prop2.id, officerUserId: officerA.id, assignedById: headA.id, status: "ACTIVE", effectiveFrom: new Date("2026-01-01") }
    });
    await db.proposalReviewAssignment.createMany({
      data: [
        {
          proposalId: prop2.id,
          reviewerUserId: councilSecretaryUser.id,
          assignedById: headA.id,
          assignmentRole: "council_secretary",
          status: "assigned",
          invitationStatus: "accepted",
          councilEstablishedAt: new Date(),
          reviewedSubmissionEventId: sub2.id
        },
        {
          proposalId: prop2.id,
          reviewerUserId: plainReviewerUser.id,
          assignedById: headA.id,
          assignmentRole: "reviewer",
          status: "assigned",
          invitationStatus: "accepted",
          councilEstablishedAt: new Date(),
          reviewedSubmissionEventId: sub2.id
        }
      ]
    });

    const ethicsDossier = await db.ethicsDossier.create({
      data: {
        projectId: project.id,
        applicantUserId: piUser.id,
        hostOrganizationUnitId: unitA.id,
        status: "draft",
        sections: {},
        sourceContext: {},
        createdById: piUser.id
      }
    });
    const acceptanceDossier = await db.acceptanceDossier.create({
      data: {
        projectId: project.id,
        status: "draft",
        sections: {},
        sourceContext: {},
        createdById: piUser.id
      }
    });
    await db.acceptanceCouncilMember.create({
      data: {
        projectId: project.id,
        userId: councilMemberUser.id,
        councilRole: "committee_member",
        invitationStatus: "accepted",
        invitedById: headA.id,
        councilEstablishedAt: new Date()
      }
    });

    const streams = new Map();
    const subs = [];
    for (const [key, user] of [
      ["pi", piUser],
      ["officer", officerA],
      ["oversight", oversightUser],
      ["leadership", leadershipUser],
      ["deputy", deputyUser],
      ["councilMember", councilMemberUser],
      ["outsider", outsiderUser],
      ["guest1", guestAcceptedUser],
      ["guest2", guest2User],
      ["secretary", councilSecretaryUser],
      ["reviewer", plainReviewerUser]
    ]) {
      const list = [];
      streams.set(key, list);
      subs.push(
        realtime.streamForUser(user, 0).subscribe((m) => {
          if (m.type === "entity_file.changed") list.push(m.data);
        })
      );
    }

    try {
      let projectRow = await db.approvedProject.findUnique({ where: { id: project.id } });
      const evFile = await filesService.uploadFile(piUser, {
        contextVersion: projectContextVersion(projectRow),
        relatedEntityType: "approved_project",
        relatedEntityId: project.id,
        filePurpose: "PROJECT_EVIDENCE",
        fileName: "ev-crud.pdf",
        mimeType: "application/pdf",
        sizeBytes: pdfFile().size,
        content: pdfFile().buffer
      });
      projectRow = await db.approvedProject.findUnique({ where: { id: project.id } });
      await filesService.updateFile(piUser, evFile.id, { contextVersion: projectContextVersion(projectRow), description: "Đã cập nhật mô tả" });
      projectRow = await db.approvedProject.findUnique({ where: { id: project.id } });
      await filesService.deleteFile(piUser, evFile.id, projectContextVersion(projectRow));

      projectRow = await db.approvedProject.findUnique({ where: { id: project.id } });
      const fvFile = await filesService.uploadFile(officerA, {
        contextVersion: projectContextVersion(projectRow),
        relatedEntityType: "approved_project",
        relatedEntityId: project.id,
        filePurpose: "FUNDING_VOUCHER",
        fileName: "voucher-restricted.pdf",
        mimeType: "application/pdf",
        sizeBytes: pdfFile().size,
        content: pdfFile().buffer
      });

      const submittedPaper = await papers.submit(
        guestAcceptedUser,
        speaker1Paper2.id,
        { version: speaker1Paper2.version, kind: "abstract", title: "Tham luận speaker 1", abstractText: "Tóm tắt", authors: [{ fullName: guestAcceptedUser.displayName }] },
        pdfFile("tl-speaker1.pdf", "sp1")
      );
      const conf2After = (await conferences.detail(officerA, conf2.id)).conference;
      await conferences.transition(officerA, conf2.id, "close-submission", { version: conf2After.version, reason: "Đủ bài" });
      await db.conferenceSession.create({
        data: {
          conferenceId: conf2.id,
          kind: "plenary",
          name: "Phiên 2",
          startsAt: new Date(conf2After.startsAt.getTime() + 60 * 60 * 1000),
          endsAt: new Date(conf2After.startsAt.getTime() + 2 * 60 * 60 * 1000)
        }
      });
      await program.publish(officerA, conf2.id, { acknowledgeUnscheduled: true });
      await program.uploadProceedings(officerA, conf2.id, { isbn: "978-9-99", note: "Kỷ yếu 2" }, pdfFile("ky-yeu-2.pdf", "ky2"));

      const minutesFile = await filesService.uploadFile(councilSecretaryUser, {
        contextVersion: proposalContextVersion(prop2),
        relatedEntityType: "research_proposal",
        relatedEntityId: prop2.id,
        filePurpose: "COUNCIL_MINUTES",
        fileName: "bien-ban-hd.pdf",
        mimeType: "application/pdf",
        sizeBytes: pdfFile().size,
        content: pdfFile().buffer
      });

      projectRow = await db.approvedProject.findUnique({ where: { id: project.id } });
      const ethicsFile = await filesService.uploadFile(piUser, {
        contextVersion: projectContextVersion(projectRow),
        relatedEntityType: "ethics_dossier",
        relatedEntityId: ethicsDossier.id,
        filePurpose: "ETHICS_APPLICATION",
        fileName: "don-dao-duc.pdf",
        mimeType: "application/pdf",
        sizeBytes: pdfFile().size,
        content: pdfFile().buffer
      });

      projectRow = await db.approvedProject.findUnique({ where: { id: project.id } });
      const acceptanceFile = await filesService.uploadFile(piUser, {
        contextVersion: projectContextVersion(projectRow),
        relatedEntityType: "acceptance_dossier",
        relatedEntityId: acceptanceDossier.id,
        filePurpose: "ACCEPTANCE_FINAL_REPORT",
        fileName: "bao-cao-nt.pdf",
        mimeType: "application/pdf",
        sizeBytes: pdfFile().size,
        content: pdfFile().buffer
      });

      await new Promise((resolve) => setTimeout(resolve, 60));

      assert.deepEqual(
        streams.get("pi").filter((e) => e.documentId === evFile.id).map((e) => e.action),
        ["created", "updated", "deleted"]
      );
      assert.deepEqual(
        streams.get("officer").filter((e) => e.documentId === evFile.id).map((e) => e.action),
        ["created", "updated", "deleted"]
      );
      assert.equal(streams.get("leadership").some((e) => e.documentId === evFile.id), false);
      assert.equal(streams.get("oversight").some((e) => e.documentId === evFile.id), false);
      assert.equal(streams.get("oversight").some((e) => e.documentId === fvFile.id), false);
      assert.ok(streams.get("pi").some((e) => e.documentId === fvFile.id));

      assert.ok(streams.get("guest1").some((e) => e.entityType === "scientific_conference" && e.entityId === conf2.id && e.title === "Tham luận speaker 1" && submittedPaper.versionId));
      assert.equal(streams.get("guest2").some((e) => e.entityType === "scientific_conference" && e.entityId === conf2.id && e.title === "Tham luận speaker 1"), false);
      assert.ok(streams.get("guest2").some((e) => e.entityType === "scientific_conference" && e.entityId === conf2.id && e.fileName === "ky-yeu-2.pdf"));

      assert.ok(streams.get("officer").some((e) => e.documentId === minutesFile.id));
      const secMin = streams.get("secretary").find((e) => e.documentId === minutesFile.id);
      assert.ok(secMin);
      assert.equal(secMin.actorId, "");
      assert.equal(secMin.actorName, "");
      assert.equal(streams.get("pi").some((e) => e.documentId === minutesFile.id), false);
      assert.equal(streams.get("reviewer").some((e) => e.documentId === minutesFile.id), false);

      assert.ok(streams.get("pi").some((e) => e.documentId === ethicsFile.id));
      assert.ok(streams.get("officer").some((e) => e.documentId === ethicsFile.id));
      assert.equal(streams.get("deputy").some((e) => e.documentId === ethicsFile.id), false);
      assert.equal(streams.get("oversight").some((e) => e.documentId === ethicsFile.id), false);
      assert.equal(streams.get("councilMember").some((e) => e.documentId === ethicsFile.id), false);
      assert.equal(streams.get("outsider").some((e) => e.documentId === ethicsFile.id), false);

      assert.ok(streams.get("pi").some((e) => e.documentId === acceptanceFile.id));
      assert.ok(streams.get("officer").some((e) => e.documentId === acceptanceFile.id));
      assert.ok(streams.get("councilMember").some((e) => e.documentId === acceptanceFile.id));
      assert.equal(streams.get("outsider").some((e) => e.documentId === acceptanceFile.id), false);
    } finally {
      for (const s of subs) s.unsubscribe();
    }
  });

  it("closes live stream when subscriber user becomes disabled", async () => {
    const tempUser = await makeUser("RESEARCHER_INTERNAL_USER", unitA);
    const received = [];
    let completed = false;
    const sub = realtime.streamForUser(tempUser, 0).subscribe({
      next: (msg) => received.push(msg),
      complete: () => {
        completed = true;
      }
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await db.user.update({ where: { id: tempUser.id }, data: { status: "disabled" } });
      realtime.publish({
        eventId: randomUUID(),
        type: "document.changed",
        scope: "scientific_document",
        entityType: "scientific_document",
        entityId: "disabled-check",
        documentId: "disabled-check",
        action: "created",
        title: "Should close",
        category: "PLAN",
        status: "ACTIVE",
        actorId: headA.id,
        actorName: headA.displayName,
        occurredAt: new Date().toISOString()
      });
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(received.some((m) => m.type === "document.changed"), false);
      assert.equal(completed, true);
    } finally {
      sub.unsubscribe();
    }
  });

  it("wires AppModule DI across all services, streams live HTTP SSE from controller mutations, and closes stream on session revocation", async () => {
    const originalUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database.url;
    let app;
    const ac = new AbortController();
    try {
      app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
      await app.listen(0, "127.0.0.1");
      const base = `${await app.getUrl()}/api/v1`;

      const appRealtime = app.get(DocumentRealtimeService);
      assert.equal(app.get(ScientificDocumentsService).realtime, appRealtime);
      assert.equal(app.get(RelatedDocumentsService).realtime, appRealtime);
      assert.equal(app.get(FilesService).realtime, appRealtime);
      assert.equal(app.get(ConferencePapersService).realtime, appRealtime);
      assert.equal(app.get(ConferenceProgramService).realtime, appRealtime);
      assert.equal(appRealtime.authService, app.get(AuthService));

      const piToken = randomUUID();
      const piTokenHash = createHash("sha256").update(piToken).digest("hex");
      const headToken = randomUUID();
      await db.session.createMany({
        data: [
          { id: piTokenHash, userId: piUser.id, credentialVersion: 0, expiresAt: new Date(Date.now() + 60_000) },
          { id: createHash("sha256").update(headToken).digest("hex"), userId: headA.id, credentialVersion: 0, expiresAt: new Date(Date.now() + 60_000) }
        ]
      });

      const sseRes = await fetch(`${base}/documents/stream`, {
        headers: { Cookie: `rtms_session=${piToken}` },
        signal: ac.signal
      });
      assert.equal(sseRes.status, 200);
      const reader = sseRes.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (!buf.includes("event: connected")) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
      }

      const dbSciDoc = await db.scientificDocument.create({
        data: {
          documentNumber: nextCode("HTTP-21"),
          title: "Văn bản kho HTTP DI",
          category: "PLAN",
          planYear: 2026,
          status: "ACTIVE",
          fileName: "http-di.pdf",
          fileSize: 100,
          mimeType: "application/pdf",
          storageObjectKey: `scientific-documents/${randomUUID()}.pdf`,
          createdById: headA.id
        }
      });

      const relRes = await fetch(`${base}/related-documents`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `rtms_session=${headToken}`
        },
        body: JSON.stringify({
          entityType: "approved_project",
          entityId: project.id,
          documentKind: "ANNOUNCEMENT",
          title: "Thông báo E2E DI HTTP",
          scientificDocumentId: dbSciDoc.id
        })
      });
      assert.equal(relRes.status, 201);

      const patchDocRes = await fetch(`${base}/scientific-documents/${dbSciDoc.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `rtms_session=${headToken}`
        },
        body: JSON.stringify({ title: "Văn bản sửa qua HTTP DI" })
      });
      assert.equal(patchDocRes.status, 200);

      while (!buf.includes("event: related_document.changed") || !buf.includes("event: document.changed")) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
      }
      assert.match(buf, /event: related_document\.changed/);
      assert.match(buf, /Thông báo E2E DI HTTP/);
      assert.match(buf, /event: document\.changed/);
      assert.match(buf, /Văn bản sửa qua HTTP DI/);

      const notifRes = await fetch(`${base}/notifications`, {
        headers: { Cookie: `rtms_session=${piToken}` }
      });
      assert.equal(notifRes.status, 200);
      const notifBody = await notifRes.json();
      assert.ok(notifBody.notifications.some((n) => n.title.includes("Thông báo E2E DI HTTP")));

      await db.session.update({ where: { id: piTokenHash }, data: { revokedAt: new Date() } });
      appRealtime.publish({
        eventId: randomUUID(),
        type: "document.changed",
        scope: "scientific_document",
        entityType: "scientific_document",
        entityId: "after-revoke",
        documentId: "after-revoke",
        action: "created",
        title: "Must not arrive after revoke",
        category: "PLAN",
        status: "ACTIVE",
        actorId: headA.id,
        actorName: headA.displayName,
        occurredAt: new Date().toISOString()
      });

      let postRevoke = "";
      let streamClosed = false;
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          streamClosed = true;
          break;
        }
        postRevoke += decoder.decode(value, { stream: true });
        if (postRevoke.includes("after-revoke")) break;
      }
      assert.equal(postRevoke.includes("after-revoke"), false, "revoked SSE session must not receive post-revocation events");
      assert.equal(streamClosed, true, "revoked SSE stream must terminate cleanly");
    } finally {
      ac.abort();
      await app?.close();
      process.env.DATABASE_URL = originalUrl;
    }
  });
});
