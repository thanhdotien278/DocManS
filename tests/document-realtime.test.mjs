import "dotenv/config";
import "reflect-metadata";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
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

const waitFor = async (predicate, timeoutMs = 2000) => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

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

      await waitFor(() => managerEvents.length >= 1 && regularEvents.length >= 1);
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
      await waitFor(() => managerEvents.length >= 2 && regularEvents.length >= 2);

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
      await waitFor(() => managerEvents.length >= 3);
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

      await waitFor(() => piEvents.length >= 1 && acceptedGuestEvents.length >= 1);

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

      await waitFor(
        () =>
          piFileEvents.length >= 2 &&
          memberFileEvents.length >= 1 &&
          officerFileEvents.length >= 5 &&
          acceptedGuestFileEvents.length >= 3 &&
          sentGuestFileEvents.length >= 1
      );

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

      await waitFor(() => reviewerEvents.some((e) => e.type === "related_document.changed"));
      await new Promise((resolve) => setTimeout(resolve, 30));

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
      await waitFor(() => piEvents.length >= 3);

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
      await waitFor(() => piEvents.some((e) => e.documentId === contractRel.id) && piEvents.some((e) => e.documentId === otherRel.id));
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

      await waitFor(
        () =>
          streams.get("pi").filter((e) => e.documentId === evFile.id).length >= 3 &&
          streams.get("officer").filter((e) => e.documentId === evFile.id).length >= 3 &&
          streams.get("pi").some((e) => e.documentId === fvFile.id) &&
          streams.get("guest1").some((e) => e.entityType === "scientific_conference" && e.entityId === conf2.id && e.title === "Tham luận speaker 1") &&
          streams.get("guest2").some((e) => e.entityType === "scientific_conference" && e.entityId === conf2.id && e.fileName === "ky-yeu-2.pdf") &&
          streams.get("officer").some((e) => e.documentId === minutesFile.id) &&
          streams.get("secretary").some((e) => e.documentId === minutesFile.id) &&
          streams.get("pi").some((e) => e.documentId === ethicsFile.id) &&
          streams.get("officer").some((e) => e.documentId === ethicsFile.id) &&
          streams.get("pi").some((e) => e.documentId === acceptanceFile.id) &&
          streams.get("officer").some((e) => e.documentId === acceptanceFile.id) &&
          streams.get("councilMember").some((e) => e.documentId === acceptanceFile.id),
        3000
      );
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

const nodeRequire = createRequire(import.meta.url);
const jsxRuntime = nodeRequire("react/jsx-runtime");
const { renderToStaticMarkup } = nodeRequire("react-dom/server");

function transpileWebTs(relPath, jsx = false) {
  const source = readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      ...(jsx ? { jsx: ts.JsxEmit.ReactJSX } : {})
    }
  }).outputText;
}

function loadMiscEnDict() {
  const ctx = {
    exports: {},
    require(specifier) {
      if (specifier === "@/lib/institution") return { INSTITUTION_NAME: "DocManS Research Institute" };
      throw new Error(`Unexpected import in misc dict: ${specifier}`);
    }
  };
  vm.runInNewContext(transpileWebTs("apps/web/src/lib/i18n-dict/misc.ts"), ctx);
  return ctx.exports.EN;
}

function createRealtimeHookRunner() {
  const states = [];
  const refs = [];
  const memos = [];
  const lastEffectDeps = [];
  const effectCleanups = [];
  let pendingEffects = [];
  let stateCursor = 0;
  let refCursor = 0;
  let memoCursor = 0;
  let effectCursor = 0;
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));

  const reactStub = {
    useState(initial) {
      const idx = stateCursor++;
      if (!(idx in states)) states[idx] = typeof initial === "function" ? initial() : initial;
      return [
        states[idx],
        (val) => {
          states[idx] = typeof val === "function" ? val(states[idx]) : val;
        }
      ];
    },
    useRef(initial) {
      const idx = refCursor++;
      if (!(idx in refs)) refs[idx] = { current: initial };
      return refs[idx];
    },
    useMemo(fn, deps) {
      const idx = memoCursor++;
      if (!(idx in memos) || depsChanged(memos[idx].deps, deps)) {
        memos[idx] = { value: fn(), deps };
      }
      return memos[idx].value;
    },
    useCallback(fn, deps) {
      const idx = memoCursor++;
      if (!(idx in memos) || depsChanged(memos[idx].deps, deps)) {
        memos[idx] = { value: fn, deps };
      }
      return memos[idx].value;
    },
    useEffect(fn, deps) {
      const idx = effectCursor++;
      if (depsChanged(lastEffectDeps[idx], deps)) {
        lastEffectDeps[idx] = deps;
        pendingEffects.push({ idx, fn });
      }
    }
  };

  const resetCursors = () => {
    stateCursor = 0;
    refCursor = 0;
    memoCursor = 0;
    effectCursor = 0;
  };
  const runEffects = () => {
    while (pendingEffects.length > 0) {
      const queue = pendingEffects;
      pendingEffects = [];
      for (const { idx, fn } of queue) {
        if (typeof effectCleanups[idx] === "function") effectCleanups[idx]();
        effectCleanups[idx] = fn();
      }
    }
  };
  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };
  const flush = async () => {
    for (let round = 0; round < 3; round += 1) {
      runEffects();
      await flushMicrotasks();
    }
  };
  const unmount = () => {
    for (let i = 0; i < effectCleanups.length; i += 1) {
      if (typeof effectCleanups[i] === "function") {
        effectCleanups[i]();
        effectCleanups[i] = undefined;
      }
    }
  };
  return { reactStub, resetCursors, flush, flushMicrotasks, unmount };
}

function createFakeSseEnvironment() {
  const sources = [];
  const timers = [];
  const dispatchedEvents = [];
  let nextTimerId = 1;

  class MockEventSource {
    constructor(url, init) {
      this.url = url;
      this.init = init;
      this.closed = false;
      this.listeners = new Map();
      sources.push(this);
    }
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(listener);
    }
    removeEventListener(type, listener) {
      this.listeners.get(type)?.delete(listener);
    }
    close() {
      this.closed = true;
    }
    emit(type, payload) {
      const set = this.listeners.get(type);
      if (!set) return;
      const event = payload === undefined ? {} : { data: typeof payload === "string" ? payload : JSON.stringify(payload) };
      for (const fn of [...set]) fn(event);
    }
  }

  class MockEvent {
    constructor(type) {
      this.type = type;
    }
  }

  const setTimer = (cb, delayMs = 0) => {
    const id = nextTimerId++;
    timers.push({ id, cb, delayMs, cleared: false, fired: false });
    return id;
  };
  const clearTimer = (id) => {
    const entry = timers.find((t) => t.id === id);
    if (entry) entry.cleared = true;
  };
  const windowListeners = new Map();
  const windowMock = {
    EventSource: MockEventSource,
    setTimeout: setTimer,
    clearTimeout: clearTimer,
    addEventListener(type, listener) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      windowListeners.get(type)?.delete(listener);
    },
    dispatchEvent(ev) {
      dispatchedEvents.push(ev.type);
      return true;
    }
  };
  const emitWindowEvent = (type) => {
    for (const fn of [...(windowListeners.get(type) ?? [])]) fn({ type });
  };
  const firePendingTimers = (predicate = () => true) => {
    for (const timer of [...timers]) {
      if (!timer.cleared && !timer.fired && predicate(timer)) {
        timer.fired = true;
        timer.cb();
      }
    }
  };

  return { sources, timers, dispatchedEvents, windowMock, emitWindowEvent, MockEventSource, MockEvent, setTimer, clearTimer, firePendingTimers };
}

function loadWebModule(relPath, customRequire, env) {
  const ctx = {
    exports: {},
    ...(env
      ? {
          window: env.windowMock,
          Event: env.MockEvent,
          EventSource: env.MockEventSource,
          setTimeout: env.setTimer,
          clearTimeout: env.clearTimer
        }
      : {}),
    Error,
    FormData: function FormDataCompat(form) {
      if (form === undefined) return new FormData();
      if (form instanceof FormData) return form;
      return new FormData(form);
    },
    File,
    URL,
    URLSearchParams,
    Intl,
    Date,
    require: customRequire
  };
  vm.runInNewContext(transpileWebTs(relPath, relPath.endsWith(".tsx")), ctx);
  return ctx.exports;
}

function findWebElements(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) findWebElements(child, predicate, out);
    return out;
  }
  if ("type" in node && "props" in node) {
    if (predicate(node)) out.push(node);
    if (node.props?.children !== undefined) findWebElements(node.props.children, predicate, out);
    if (node.props?.action !== undefined) findWebElements(node.props.action, predicate, out);
  }
  return out;
}

describe("Story 21.2 useDocumentRealtime hook, UI realtime sync, and EN translations", () => {
  it("manages EventSource lifecycle, scope/entity filtering, dedupe/eviction, validation, heartbeat, online & entity-change recovery", async () => {
    const runner = createRealtimeHookRunner();
    const env = createFakeSseEnvironment();
    const realtimeMod = loadWebModule(
      "apps/web/src/lib/document-realtime.ts",
      (specifier) => {
        if (specifier === "react") return runner.reactStub;
        if (specifier === "@/lib/notifications-api") return { NOTIFICATIONS_CHANGED_EVENT: "notifications-changed" };
        if (specifier === "@/lib/session") return { getApiBaseUrl: () => "https://api.example.test/api/v1" };
        throw new Error(`Unexpected import: ${specifier}`);
      },
      env
    );
    const { useDocumentRealtime } = realtimeMod;

    const received = [];
    const renderHook = (opts) => {
      runner.resetCursors();
      return useDocumentRealtime(opts);
    };

    const opts = {
      enabled: true,
      scopes: ["related_document", "entity_file"],
      entityType: "approved_project",
      entityId: "proj-1",
      onEvent: (ev) => received.push(ev)
    };

    assert.equal(renderHook(opts).status, "connecting");
    await runner.flush();
    assert.equal(env.sources.length, 1);
    assert.equal(env.sources[0].url, "https://api.example.test/api/v1/documents/stream");
    assert.equal(env.sources[0].init?.withCredentials, true);

    // heartbeat recovers from "connecting" to "live" as well as connected
    env.sources[0].emit("heartbeat", { ts: "2026-12-04T02:00:00Z" });
    assert.equal(renderHook(opts).status, "live");

    // Malformed JSON, empty eventId, non-string optional fields, and non-matching scope/entity are ignored
    env.sources[0].emit("document.changed", "{bad-json");
    env.sources[0].emit("related_document.changed", {
      eventId: "   ",
      type: "related_document.changed",
      scope: "related_document",
      entityType: "approved_project",
      entityId: "proj-1",
      documentId: "rd-bad-id",
      action: "created",
      title: "Bad id",
      documentKind: "DECISION",
      occurredAt: "2026-12-04T02:00:01Z"
    });
    env.sources[0].emit("related_document.changed", {
      eventId: "e-bad-title",
      type: "related_document.changed",
      scope: "related_document",
      entityType: "approved_project",
      entityId: "proj-1",
      documentId: "rd-bad-title",
      action: "created",
      title: 123,
      documentKind: "DECISION",
      occurredAt: "2026-12-04T02:00:01Z"
    });
    env.sources[0].emit("entity_file.changed", {
      eventId: "e-bad-filename",
      type: "entity_file.changed",
      scope: "entity_file",
      entityType: "approved_project",
      entityId: "proj-1",
      documentId: "f-bad",
      action: "created",
      fileName: null,
      occurredAt: "2026-12-04T02:00:01Z"
    });
    env.sources[0].emit("entity_file.changed", {
      eventId: "e-bad-actor",
      type: "entity_file.changed",
      scope: "entity_file",
      entityType: "approved_project",
      entityId: "proj-1",
      documentId: "f-bad-actor",
      action: "created",
      actorName: { name: "bad" },
      occurredAt: "2026-12-04T02:00:01Z"
    });
    env.sources[0].emit("document.changed", {
      eventId: "e-sci",
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: "doc-1",
      documentId: "doc-1",
      action: "created",
      occurredAt: "2026-12-04T02:00:01Z"
    });
    env.sources[0].emit("related_document.changed", {
      eventId: "e-other",
      type: "related_document.changed",
      scope: "related_document",
      entityType: "approved_project",
      entityId: "proj-other",
      documentId: "rd-other",
      action: "created",
      title: "Other",
      documentKind: "PLAN",
      occurredAt: "2026-12-04T02:00:02Z"
    });
    assert.equal(received.length, 0);
    assert.equal(env.dispatchedEvents.length, 0);

    // Matching event triggers onEvent and NOTIFICATIONS_CHANGED_EVENT; duplicate eventId is ignored
    const matching = {
      eventId: "e-match-1",
      type: "related_document.changed",
      scope: "related_document",
      entityType: "approved_project",
      entityId: "proj-1",
      documentId: "rd-1",
      action: "created",
      title: "Quyết định giao nhiệm vụ",
      documentKind: "DECISION",
      occurredAt: "2026-12-04T02:00:03Z"
    };
    env.sources[0].emit("related_document.changed", matching);
    env.sources[0].emit("related_document.changed", matching);
    assert.equal(received.length, 1);
    assert.equal(received[0].documentId, "rd-1");
    assert.deepEqual([...env.dispatchedEvents], ["notifications-changed"]);

    // SEEN_EVENT_IDS_LIMIT (200) eviction: emitting 200 more unique IDs evicts "e-match-1" while retaining recent IDs
    for (let i = 0; i < 200; i += 1) {
      env.sources[0].emit("related_document.changed", {
        ...matching,
        eventId: `e-bulk-${i}`,
        documentId: `rd-bulk-${i}`
      });
    }
    assert.equal(received.length, 201);
    // Recent ID still deduped; evicted "e-match-1" accepted again
    env.sources[0].emit("related_document.changed", { ...matching, eventId: "e-bulk-199", documentId: "rd-bulk-199" });
    assert.equal(received.length, 201);
    env.sources[0].emit("related_document.changed", matching);
    assert.equal(received.length, 202);

    // Exponential backoff on repeated errors: 1000ms -> 2000ms -> reset after connected
    env.sources[0].emit("error");
    assert.equal(env.sources[0].closed, true);
    assert.equal(renderHook(opts).status, "reconnecting");
    assert.equal(env.timers.at(-1).delayMs, 1000);

    env.firePendingTimers((t) => t.delayMs === 1000);
    assert.equal(env.sources.length, 2);
    env.sources[1].emit("error");
    assert.equal(env.sources[1].closed, true);
    assert.equal(env.timers.at(-1).delayMs, 2000);

    env.firePendingTimers((t) => t.delayMs === 2000);
    assert.equal(env.sources.length, 3);
    env.sources[2].emit("connected", { connectedAt: "2026-12-04T02:00:10Z" });
    assert.equal(renderHook(opts).status, "live");

    // Disabling closes the active EventSource cleanly
    renderHook({ ...opts, enabled: false });
    await runner.flush();
    assert.equal(env.sources[2].closed, true);
    assert.equal(renderHook({ ...opts, enabled: false }).status, "closed");

    // Exhausting max reconnect attempts (8) caps at 30000ms and settles on "closed"
    renderHook(opts);
    await runner.flush();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      env.sources.at(-1).emit("error");
      assert.equal(renderHook(opts).status, "reconnecting");
      const lastTimer = env.timers.at(-1);
      assert.equal(lastTimer.delayMs, Math.min(30_000, 1000 * 2 ** attempt));
      env.firePendingTimers((t) => t.id === lastTimer.id);
    }
    env.sources.at(-1).emit("error");
    assert.equal(renderHook(opts).status, "closed");

    // window "online" event recovers from "closed"
    const countBeforeOnline = env.sources.length;
    env.emitWindowEvent("online");
    assert.equal(env.sources.length, countBeforeOnline + 1);
    env.sources.at(-1).emit("connected", { connectedAt: "2026-12-04T02:02:00Z" });
    assert.equal(renderHook(opts).status, "live");

    // Changing entityId after hitting "closed" opens a fresh EventSource
    for (let attempt = 0; attempt <= 8; attempt += 1) {
      env.sources.at(-1).emit("error");
      const lastTimer = env.timers.at(-1);
      if (attempt < 8) env.firePendingTimers((t) => t.id === lastTimer.id);
    }
    assert.equal(renderHook(opts).status, "closed");
    const countBeforeEntityChange = env.sources.length;
    renderHook({ ...opts, entityId: "proj-2" });
    await runner.flush();
    assert.equal(env.sources.length, countBeforeEntityChange + 1);
    assert.equal(renderHook({ ...opts, entityId: "proj-2" }).status, "connecting");

    // Unmount closes source and clears pending reconnect timer
    const reopened = env.sources.at(-1);
    reopened.emit("error");
    const pendingTimer = env.timers.at(-1);
    assert.equal(pendingTimer.delayMs, 1000);
    runner.unmount();
    assert.equal(reopened.closed, true);
    assert.equal(pendingTimer.cleared, true);
  });

  it("syncs ScientificDocumentsPanel (non-manager & manager, submit guard, tab/reconnect catch-up) and DocumentRealtimeBanner EN/cap/dismiss", async () => {
    const enDict = loadMiscEnDict();
    const makeTranslator = (lang) => {
      const base = (vi) => vi.split("|")[0];
      const t = (vi) => (lang === "en" ? enDict[vi] ?? enDict[base(vi)] ?? base(vi) : base(vi));
      const tf = (vi, vars) => t(vi).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
      return { t, tf };
    };
    const { jsx, jsxs } = jsxRuntime;
    const iconProxy = new Proxy({}, { get: (_, name) => (p) => jsx("svg", { "data-icon": String(name), ...p }) });

    // 1. DocumentRealtimeBanner EN rendering, 5-entry cap, and dismiss
    const bannerEnv = createFakeSseEnvironment();
    const bannerRunner = createRealtimeHookRunner();
    const bannerRealtimeMod = loadWebModule(
      "apps/web/src/lib/document-realtime.ts",
      (s) => {
        if (s === "react") return bannerRunner.reactStub;
        if (s === "@/lib/notifications-api") return { NOTIFICATIONS_CHANGED_EVENT: "notifications-changed" };
        if (s === "@/lib/session") return { getApiBaseUrl: () => "https://api.example.test/api/v1" };
        throw new Error(`Unexpected import: ${s}`);
      },
      bannerEnv
    );
    const enTr = makeTranslator("en");
    const enStatusMod = loadWebModule("apps/web/src/components/documents/document-realtime-status.tsx", (s) => {
      if (s === "react/jsx-runtime") return jsxRuntime;
      if (s === "@/lib/i18n") return { useI18n: () => ({ ...enTr, lang: "en" }) };
      throw new Error(`Unexpected import: ${s}`);
    });
    let logs = [];
    for (let i = 1; i <= 7; i += 1) {
      const ev = {
        eventId: `cap-${i}`,
        type: "document.changed",
        scope: "scientific_document",
        entityType: "scientific_document",
        entityId: `d-${i}`,
        documentId: `d-${i}`,
        action: "created",
        title: `Doc ${i}`,
        actorName: `Actor ${i}`,
        occurredAt: `2026-12-04T02:0${i}:00Z`
      };
      const summary = bannerRealtimeMod.describeDocumentRealtimeEvent(ev, enTr.t, enTr.tf);
      logs = bannerRealtimeMod.appendDocumentRealtimeLog(logs, ev, summary);
    }
    assert.equal(logs.length, 5);
    assert.equal(logs[0].eventId, "cap-7");
    assert.equal(logs[4].eventId, "cap-3");
    let dismissed = false;
    const enBadgeHtml = renderToStaticMarkup(enStatusMod.DocumentRealtimeBadge({ status: "live" }));
    assert.match(enBadgeHtml, /Live \(Real-time\)/);
    assert.doesNotMatch(enBadgeHtml, /aria-live=/);
    const enBannerTree = enStatusMod.DocumentRealtimeBanner({
      logs,
      onDismiss: () => {
        dismissed = true;
      }
    });
    const enBannerHtml = renderToStaticMarkup(enBannerTree);
    assert.match(enBannerHtml, /Just updated: New document published: Doc 7/);
    assert.match(enBannerHtml, /Dismiss/);
    assert.match(enBannerHtml, /Session change log/);
    assert.doesNotMatch(enBannerHtml, /Doc 2/);
    assert.match(enBannerHtml, /AM|PM/);
    findWebElements(enBannerTree, (el) => el.type === "button")[0].props.onClick();
    assert.equal(dismissed, true);

    // 2. Non-manager ScientificDocumentsPanel: 300ms debounce, removed-doc cleanup with pageError notice
    const viTr = makeTranslator("vi");
    const setupPanel = (account, customApi = {}) => {
      const runner = createRealtimeHookRunner();
      const env = createFakeSseEnvironment();
      let docs = [
        { id: "d1", documentNumber: "01/KH", title: "Kế hoạch 2026", category: "PLAN", status: "ACTIVE", fileName: "kh.pdf", fileSize: 100, version: 1 }
      ];
      let listCalls = 0;
      let detailCalls = 0;
      let resolveSlowUpdate;

      const realtimeMod = loadWebModule(
        "apps/web/src/lib/document-realtime.ts",
        (s) => {
          if (s === "react") return runner.reactStub;
          if (s === "@/lib/notifications-api") return { NOTIFICATIONS_CHANGED_EVENT: "notifications-changed" };
          if (s === "@/lib/session") return { getApiBaseUrl: () => "https://api.example.test/api/v1" };
          throw new Error(`Unexpected import: ${s}`);
        },
        env
      );
      const statusMod = loadWebModule(
        "apps/web/src/components/documents/document-realtime-status.tsx",
        (s) => {
          if (s === "react/jsx-runtime") return jsxRuntime;
          if (s === "@/lib/i18n") return { useI18n: () => ({ ...viTr, lang: "vi" }) };
          throw new Error(`Unexpected import: ${s}`);
        },
        env
      );
      const panelMod = loadWebModule(
        "apps/web/src/components/documents/scientific-documents-panel.tsx",
        (s) => {
          if (s === "react") return runner.reactStub;
          if (s === "react/jsx-runtime") return jsxRuntime;
          if (s === "lucide-react") return iconProxy;
          if (s === "@/components/auth/session-provider") return { useSession: () => ({ account }) };
          if (s === "@/components/documents/related-documents-directory") return { RelatedDocumentsDirectory: () => jsx("div", { "data-testid": "related-dir" }) };
          if (s === "@/components/documents/document-realtime-status") return statusMod;
          if (s === "@/lib/document-realtime") return realtimeMod;
          if (s === "@/components/ui/confirm-dialog") return { useConfirm: () => async () => false };
          if (s === "@/components/ui/dialog") return { Dialog: ({ label, children }) => jsx("dialog", { "aria-label": label, children }) };
          if (s === "@/components/ui/empty-state") return { EmptyState: ({ title, message }) => jsxs("div", { children: [title, message] }) };
          if (s === "@/components/ui/section-card") return { SectionCard: ({ title, subtitle, action, children }) => jsxs("section", { children: [jsx("h2", { children: viTr.t(title) }), subtitle ? jsx("p", { children: viTr.t(subtitle) }) : null, action, children] }) };
          if (s === "@/lib/i18n") return { useI18n: () => ({ ...viTr, lang: "vi" }) };
          if (s === "@/lib/researcher-profiles-api") return { loadResearcherProfileCatalogs: async () => ({ organizationUnitOptions: [] }) };
          if (s === "@/lib/scientific-documents-api") {
            return {
              listScientificDocuments: async () => {
                listCalls += 1;
                return docs;
              },
              getScientificDocument: async (id) => {
                detailCalls += 1;
                return { ...docs.find((d) => d.id === id), versions: [] };
              },
              createScientificDocument: async () => ({}),
              updateScientificDocument: () =>
                new Promise((resolve) => {
                  resolveSlowUpdate = () => resolve({ document: { id: "d1" } });
                }),
              deleteScientificDocument: async () => ({}),
              getScientificDocumentDownloadUrl: (id) => `/dl/${id}`,
              getScientificDocumentVersionDownloadUrl: (docId, verId) => `/dl/${docId}/v/${verId}`,
              ...customApi
            };
          }
          throw new Error(`Unexpected import: ${s}`);
        },
        env
      );
      const renderPanel = () => {
        runner.resetCursors();
        const tree = panelMod.ScientificDocumentsPanel();
        return { tree, html: renderToStaticMarkup(tree) };
      };
      return {
        runner,
        env,
        renderPanel,
        setDocs: (next) => {
          docs = next;
        },
        getDocs: () => docs,
        getCounts: () => ({ listCalls, detailCalls }),
        resolveSlowUpdate: () => resolveSlowUpdate?.()
      };
    };

    const res = setupPanel({ id: "u-res", systemRole: "RESEARCHER_INTERNAL_USER", organizationScopes: [] });
    res.renderPanel();
    await res.runner.flush();
    let view = res.renderPanel();
    assert.equal(res.getCounts().listCalls, 1);
    res.env.sources[0].emit("connected", { connectedAt: "2026-12-04T02:00:00Z" });
    view = res.renderPanel();
    assert.match(view.html, /Trực tiếp \(Real-time\)/);

    findWebElements(view.tree, (el) => el.type === "button" && JSON.stringify(el.props.children).includes("Chi tiết"))[0].props.onClick();
    await res.runner.flushMicrotasks();

    res.setDocs([
      ...res.getDocs(),
      { id: "d2", documentNumber: "02/KH", title: "Kế hoạch mới", category: "PLAN", status: "ACTIVE", fileName: "kh2.pdf", fileSize: 200, version: 1 }
    ]);
    res.env.sources[0].emit("document.changed", {
      eventId: "ev-1",
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: "d1",
      documentId: "d1",
      action: "updated",
      title: "Kế hoạch 2026",
      status: "ACTIVE",
      actorName: "Cán bộ A",
      occurredAt: "2026-12-04T02:01:00Z"
    });
    res.env.sources[0].emit("document.changed", {
      eventId: "ev-2",
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: "d2",
      documentId: "d2",
      action: "created",
      title: "Kế hoạch mới",
      status: "ACTIVE",
      actorName: "Cán bộ A",
      occurredAt: "2026-12-04T02:01:01Z"
    });
    assert.equal(res.getCounts().listCalls, 1);
    assert.equal(res.env.timers.filter((tm) => !tm.cleared && !tm.fired && tm.delayMs === 300).length, 1);

    res.env.firePendingTimers((tm) => tm.delayMs === 300);
    await res.runner.flush();
    view = res.renderPanel();
    assert.equal(res.getCounts().listCalls, 2);
    assert.equal(res.getCounts().detailCalls, 2);

    // "removed" closes detail modal, sets concise pageError preserved across debounced refresh
    res.setDocs(res.getDocs().filter((d) => d.id !== "d1"));
    res.env.sources[0].emit("document.changed", {
      eventId: "ev-3",
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: "d1",
      documentId: "d1",
      action: "removed",
      occurredAt: "2026-12-04T02:02:00Z"
    });
    res.env.firePendingTimers((tm) => tm.delayMs === 300);
    await res.runner.flush();
    view = res.renderPanel();
    assert.doesNotMatch(view.html, /<dialog /);
    assert.match(view.html, /Văn bản bạn đang xem hoặc chỉnh sửa đã bị xóa hoặc ngừng hiệu lực\./);

    // Tab switch repository -> related -> repository catches up when SSE was active
    findWebElements(view.tree, (el) => el.type === "button" && el.props?.id === "documents-tab-related")[0].props.onClick();
    view = res.renderPanel();
    await res.runner.flush();
    assert.equal(res.env.sources[0].closed, true);
    const listBeforeReturn = res.getCounts().listCalls;
    findWebElements(view.tree, (el) => el.type === "button" && el.props?.id === "documents-tab-repository")[0].props.onClick();
    view = res.renderPanel();
    await res.runner.flush();
    assert.equal(res.getCounts().listCalls, listBeforeReturn + 1);
    res.runner.unmount();

    // 3. Manager role: status_changed INACTIVE keeps edit modal open; deleted skipped while isSubmitting, closes when idle with pageError; reconnecting->live catches up
    const mgr = setupPanel({ id: "u-mgr", systemRole: "RESEARCH_MANAGEMENT_STAFF", organizationScopes: [] });
    mgr.renderPanel();
    await mgr.runner.flush();
    let mgrView = mgr.renderPanel();
    mgr.env.sources[0].emit("connected", { connectedAt: "2026-12-04T02:00:00Z" });
    const listAfterMount = mgr.getCounts().listCalls;

    // status_changed -> INACTIVE for manager leaves edit modal open
    findWebElements(mgrView.tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Chỉnh sửa 01/KH")[0].props.onClick();
    await mgr.runner.flushMicrotasks();
    mgrView = mgr.renderPanel();
    assert.match(mgrView.html, /<dialog /);
    mgr.env.sources[0].emit("document.changed", {
      eventId: "mgr-ev-1",
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: "d1",
      documentId: "d1",
      action: "status_changed",
      title: "Kế hoạch 2026",
      status: "INACTIVE",
      occurredAt: "2026-12-04T02:03:00Z"
    });
    mgrView = mgr.renderPanel();
    assert.match(mgrView.html, /<dialog /);

    // Start submit (isSubmitting=true) -> deleted event must NOT close edit modal mid-submit
    const editForm = findWebElements(mgrView.tree, (el) => el.type === "form")[0];
    const editFd = new FormData();
    editFd.set("category", "PLAN");
    editFd.set("file", new File([], ""));
    editForm.props.onSubmit({ preventDefault() {}, currentTarget: editFd });
    mgrView = mgr.renderPanel();
    mgr.env.sources[0].emit("document.changed", {
      eventId: "mgr-ev-2",
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: "d1",
      documentId: "d1",
      action: "deleted",
      title: "Kế hoạch 2026",
      status: "DELETED",
      occurredAt: "2026-12-04T02:03:05Z"
    });
    mgrView = mgr.renderPanel();
    assert.match(mgrView.html, /<dialog /);

    mgr.resolveSlowUpdate();
    await mgr.runner.flush();
    mgrView = mgr.renderPanel();

    // Open edit again when idle -> deleted closes modal and sets pageError
    mgr.setDocs([{ id: "d1", documentNumber: "01/KH", title: "Kế hoạch 2026", category: "PLAN", status: "ACTIVE", fileName: "kh.pdf", fileSize: 100, version: 1 }]);
    mgr.env.firePendingTimers((tm) => tm.delayMs === 300);
    await mgr.runner.flush();
    mgrView = mgr.renderPanel();
    findWebElements(mgrView.tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Chỉnh sửa 01/KH")[0].props.onClick();
    await mgr.runner.flushMicrotasks();
    mgrView = mgr.renderPanel();
    assert.match(mgrView.html, /<dialog /);
    mgr.env.sources[0].emit("document.changed", {
      eventId: "mgr-ev-3",
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: "d1",
      documentId: "d1",
      action: "deleted",
      title: "Kế hoạch 2026",
      status: "DELETED",
      occurredAt: "2026-12-04T02:03:10Z"
    });
    mgrView = mgr.renderPanel();
    assert.doesNotMatch(mgrView.html, /<dialog /);
    assert.match(mgrView.html, /Văn bản bạn đang xem hoặc chỉnh sửa đã bị xóa hoặc ngừng hiệu lực\./);

    // reconnecting -> live catches up missed events
    mgr.env.sources[0].emit("error");
    mgr.renderPanel();
    await mgr.runner.flush();
    mgr.env.firePendingTimers((tm) => tm.delayMs === 1000);
    const listBeforeReconnect = mgr.getCounts().listCalls;
    mgr.env.sources.at(-1).emit("connected", { connectedAt: "2026-12-04T02:04:00Z" });
    mgr.renderPanel();
    await mgr.runner.flush();
    assert.ok(mgr.getCounts().listCalls > listBeforeReconnect && listAfterMount >= 1);
    mgr.runner.unmount();
  });

  it("syncs RelatedDocumentsDirectory (entity filter & reconnect), RelatedDocumentsSection (edit-close guard), ProjectDetail, ProjectFundingSection, and ConferenceProgramPanel", async () => {
    const enDict = loadMiscEnDict();
    for (const key of [
      "Trực tiếp (Real-time)",
      "Đang kết nối lại",
      "Đang kết nối...",
      "Đã ngắt kết nối",
      "Trạng thái đồng bộ thời gian thực: {status}",
      "Vừa có cập nhật mới: {summary}",
      "Nhật ký thay đổi trong phiên",
      "Ẩn thông báo",
      "Vừa thêm văn bản liên quan: {title}",
      "Vừa tải lên tệp mới: {title}",
      "Văn bản bạn đang xem hoặc chỉnh sửa đã bị xóa hoặc ngừng hiệu lực.",
      "Văn bản liên quan đang chỉnh sửa đã bị xóa."
    ]) {
      assert.ok(enDict[key], `missing EN translation for "${key}"`);
    }

    const base = (vi) => vi.split("|")[0];
    const t = (vi) => base(vi);
    const tf = (vi, vars) => t(vi).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
    const { jsx, jsxs } = jsxRuntime;
    const iconProxy = new Proxy({}, { get: (_, name) => (p) => jsx("svg", { "data-icon": String(name), ...p }) });

    // 1. RelatedDocumentsDirectory skips logs/refresh for filtered-out entityType and catches up on reconnecting->live
    const dirRunner = createRealtimeHookRunner();
    const dirEnv = createFakeSseEnvironment();
    let dirListCalls = 0;
    const dirRealtimeMod = loadWebModule(
      "apps/web/src/lib/document-realtime.ts",
      (s) => {
        if (s === "react") return dirRunner.reactStub;
        if (s === "@/lib/notifications-api") return { NOTIFICATIONS_CHANGED_EVENT: "notifications-changed" };
        if (s === "@/lib/session") return { getApiBaseUrl: () => "https://api.example.test/api/v1" };
        throw new Error(`Unexpected import: ${s}`);
      },
      dirEnv
    );
    const dirStatusMod = loadWebModule(
      "apps/web/src/components/documents/document-realtime-status.tsx",
      (s) => {
        if (s === "react/jsx-runtime") return jsxRuntime;
        if (s === "@/lib/i18n") return { useI18n: () => ({ t, tf, lang: "vi" }) };
        throw new Error(`Unexpected import: ${s}`);
      },
      dirEnv
    );
    const dirMod = loadWebModule(
      "apps/web/src/components/documents/related-documents-directory.tsx",
      (s) => {
        if (s === "react") return dirRunner.reactStub;
        if (s === "react/jsx-runtime") return jsxRuntime;
        if (s === "next/link") return { __esModule: true, default: ({ href, children }) => jsx("a", { href, children }) };
        if (s === "lucide-react") return iconProxy;
        if (s === "@/components/documents/document-realtime-status") return dirStatusMod;
        if (s === "@/lib/document-realtime") return dirRealtimeMod;
        if (s === "@/components/ui/empty-state") return { EmptyState: ({ title, message }) => jsxs("div", { children: [title, message] }) };
        if (s === "@/components/ui/section-card") return { SectionCard: ({ title, action, children }) => jsxs("section", { children: [jsx("h2", { children: t(title) }), action, children] }) };
        if (s === "@/lib/i18n") return { useI18n: () => ({ t, tf, lang: "vi" }) };
        if (s === "@/lib/related-documents-api") {
          return {
            DOCUMENT_KIND_LABELS: { PLAN: "Kế hoạch" },
            DOCUMENT_KINDS: ["PLAN"],
            formatRelatedFileSize: String,
            formatRelatedIssuedDate: String,
            getRelatedDocumentDownloadUrl: (id) => `/dl/${id}`,
            relatedFileBadge: () => ({ label: "PDF", tone: "pdf" }),
            listRelatedDocuments: async () => {
              dirListCalls += 1;
              return [];
            }
          };
        }
        throw new Error(`Unexpected import: ${s}`);
      },
      dirEnv
    );
    const renderDir = () => {
      dirRunner.resetCursors();
      const tree = dirMod.RelatedDocumentsDirectory();
      return { tree, html: renderToStaticMarkup(tree) };
    };
    let dirView = renderDir();
    await dirRunner.flush();
    dirView = renderDir();
    assert.equal(dirListCalls, 1);
    dirEnv.sources[0].emit("connected", { connectedAt: "2026-12-04T02:00:00Z" });

    // Filter to approved_project -> scientific_conference event must NOT log or schedule refresh
    const entitySelect = findWebElements(dirView.tree, (el) => el.type === "select" && el.props?.["aria-label"] === "Loại đối tượng")[0];
    entitySelect.props.onChange({ target: { value: "approved_project" } });
    dirView = renderDir();
    await dirRunner.flush();
    dirEnv.firePendingTimers((tm) => tm.delayMs === 250);
    await dirRunner.flush();
    assert.equal(dirListCalls, 2);

    dirEnv.sources[0].emit("related_document.changed", {
      eventId: "rd-ev-ignored",
      type: "related_document.changed",
      scope: "related_document",
      entityType: "scientific_conference",
      entityId: "conf-1",
      documentId: "rd-conf-1",
      action: "created",
      title: "Hội nghị không khớp filter",
      documentKind: "PLAN",
      occurredAt: "2026-12-04T02:01:00Z"
    });
    dirEnv.firePendingTimers((tm) => tm.delayMs === 300);
    await dirRunner.flush();
    dirView = renderDir();
    assert.equal(dirListCalls, 2);
    assert.doesNotMatch(dirView.html, /Hội nghị không khớp filter/);

    // Matching entityType event logs & refreshes; reconnecting->live catches up
    dirEnv.sources[0].emit("related_document.changed", {
      eventId: "rd-ev-match",
      type: "related_document.changed",
      scope: "related_document",
      entityType: "approved_project",
      entityId: "proj-1",
      documentId: "rd-1",
      action: "created",
      title: "Kế hoạch 2026",
      documentKind: "PLAN",
      occurredAt: "2026-12-04T02:01:10Z"
    });
    dirEnv.firePendingTimers((tm) => tm.delayMs === 300);
    await dirRunner.flush();
    assert.equal(dirListCalls, 3);
    dirView = renderDir();
    assert.match(dirView.html, /Vừa thêm văn bản liên quan: Kế hoạch 2026/);

    dirEnv.sources[0].emit("error");
    renderDir();
    await dirRunner.flush();
    dirEnv.firePendingTimers((tm) => tm.delayMs === 1000);
    dirEnv.sources.at(-1).emit("connected", { connectedAt: "2026-12-04T02:02:00Z" });
    renderDir();
    await dirRunner.flush();
    assert.equal(dirListCalls, 4);
    dirRunner.unmount();

    // 2. RelatedDocumentsSection: entity-scoped, edit-modal auto-close + isSubmitting guard + reconnect catch-up
    const secRunner = createRealtimeHookRunner();
    const secEnv = createFakeSseEnvironment();
    let secListCalls = 0;
    let resolveSlowSecUpdate;
    const entityFileCallbacks = [];
    const editableDoc = {
      id: "rd-1",
      entityType: "approved_project",
      entityId: "proj-1",
      entityCode: "DT-1",
      entityTitle: "Đề tài 1",
      entityLink: "/projects/proj-1",
      documentKind: "DECISION",
      title: "QĐ 100",
      documentNumber: "100/QĐ",
      issuingAuthority: null,
      issuedDate: null,
      note: null,
      status: "ACTIVE",
      sourceMode: "UPLOADED_FILE",
      scientificDocument: null,
      fileRecord: { id: "fr-1", fileName: "qd100.pdf", fileSize: 100, mimeType: "application/pdf" },
      canEdit: true,
      canDelete: true,
      createdBy: { id: "u1", displayName: "A" },
      createdAt: "2026-12-04T00:00:00Z",
      updatedAt: "2026-12-04T00:00:00Z"
    };
    const secRealtimeMod = loadWebModule(
      "apps/web/src/lib/document-realtime.ts",
      (s) => {
        if (s === "react") return secRunner.reactStub;
        if (s === "@/lib/notifications-api") return { NOTIFICATIONS_CHANGED_EVENT: "notifications-changed" };
        if (s === "@/lib/session") return { getApiBaseUrl: () => "https://api.example.test/api/v1" };
        throw new Error(`Unexpected import: ${s}`);
      },
      secEnv
    );
    const secStatusMod = loadWebModule(
      "apps/web/src/components/documents/document-realtime-status.tsx",
      (s) => {
        if (s === "react/jsx-runtime") return jsxRuntime;
        if (s === "@/lib/i18n") return { useI18n: () => ({ t, tf, lang: "vi" }) };
        throw new Error(`Unexpected import: ${s}`);
      },
      secEnv
    );
    const secMod = loadWebModule(
      "apps/web/src/components/documents/related-documents-section.tsx",
      (s) => {
        if (s === "react") return secRunner.reactStub;
        if (s === "react/jsx-runtime") return jsxRuntime;
        if (s === "lucide-react") return iconProxy;
        if (s === "@/components/documents/document-realtime-status") return secStatusMod;
        if (s === "@/lib/document-realtime") return secRealtimeMod;
        if (s === "@/components/ui/confirm-dialog") return { useConfirm: () => async () => false };
        if (s === "@/components/ui/dialog") return { Dialog: ({ children }) => jsx("dialog", { children }) };
        if (s === "@/components/ui/empty-state") return { EmptyState: ({ title }) => jsx("div", { children: title }) };
        if (s === "@/components/ui/section-card") return { SectionCard: ({ title, action, children }) => jsxs("section", { children: [jsx("h2", { children: t(title) }), action, children] }) };
        if (s === "@/lib/i18n") return { useI18n: () => ({ t, tf, lang: "vi" }) };
        if (s === "@/lib/scientific-documents-api") return { listScientificDocuments: async () => [] };
        if (s === "@/lib/related-documents-api") {
          return {
            DOCUMENT_KIND_LABELS: { DECISION: "Quyết định" },
            DOCUMENT_KINDS: ["DECISION"],
            formatRelatedFileSize: String,
            formatRelatedIssuedDate: String,
            getRelatedDocumentDownloadUrl: (id) => `/dl/${id}`,
            relatedFileBadge: () => ({ label: "PDF", tone: "pdf" }),
            listRelatedDocuments: async () => {
              secListCalls += 1;
              return [editableDoc];
            },
            createRelatedDocumentFromFile: async () => ({}),
            createRelatedDocumentFromLink: async () => ({}),
            updateRelatedDocument: () =>
              new Promise((resolve) => {
                resolveSlowSecUpdate = () => resolve({ document: editableDoc });
              }),
            deleteRelatedDocument: async () => ({})
          };
        }
        throw new Error(`Unexpected import: ${s}`);
      },
      secEnv
    );
    const renderSec = (entityId = "proj-1") => {
      secRunner.resetCursors();
      const tree = secMod.RelatedDocumentsSection({
        entityType: "approved_project",
        entityId,
        canCreate: false,
        onEntityFileChanged: (ev) => entityFileCallbacks.push(ev)
      });
      return { tree, html: renderToStaticMarkup(tree) };
    };
    renderSec("proj-1");
    await secRunner.flush();
    let secView = renderSec("proj-1");
    assert.equal(secListCalls, 1);
    secEnv.sources[0].emit("connected", { connectedAt: "2026-12-04T02:00:00Z" });

    // Open edit modal while isSubmitting -> deleted does NOT close mid-submit
    findWebElements(secView.tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Chỉnh sửa QĐ 100")[0].props.onClick();
    secView = renderSec("proj-1");
    assert.match(secView.html, /<dialog>/);
    findWebElements(secView.tree, (el) => el.type === "form")[0].props.onSubmit({ preventDefault() {} });
    secView = renderSec("proj-1");
    secEnv.sources[0].emit("related_document.changed", {
      eventId: "sec-del-submitting",
      type: "related_document.changed",
      scope: "related_document",
      entityType: "approved_project",
      entityId: "proj-1",
      documentId: "rd-1",
      action: "deleted",
      title: "QĐ 100",
      documentKind: "DECISION",
      occurredAt: "2026-12-04T02:01:00Z"
    });
    secView = renderSec("proj-1");
    assert.match(secView.html, /<dialog>/);
    resolveSlowSecUpdate();
    await secRunner.flush();
    secView = renderSec("proj-1");

    // Open edit modal when idle -> deleted closes modal and sets pageError preserved across refresh
    findWebElements(secView.tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Chỉnh sửa QĐ 100")[0].props.onClick();
    secView = renderSec("proj-1");
    assert.match(secView.html, /<dialog>/);
    secEnv.sources[0].emit("related_document.changed", {
      eventId: "sec-del-idle",
      type: "related_document.changed",
      scope: "related_document",
      entityType: "approved_project",
      entityId: "proj-1",
      documentId: "rd-1",
      action: "deleted",
      title: "QĐ 100",
      documentKind: "DECISION",
      occurredAt: "2026-12-04T02:01:05Z"
    });
    await secRunner.flush();
    secView = renderSec("proj-1");
    assert.doesNotMatch(secView.html, /<dialog>/);
    assert.match(secView.html, /Văn bản liên quan đang chỉnh sửa đã bị xóa\./);

    // entity_file.changed invokes callback; reconnecting -> live catches up
    secEnv.sources[0].emit("entity_file.changed", {
      eventId: "sec-file-1",
      type: "entity_file.changed",
      scope: "entity_file",
      entityType: "approved_project",
      entityId: "proj-1",
      documentId: "f-1",
      action: "created",
      title: "minh-chung.pdf",
      fileName: "minh-chung.pdf",
      occurredAt: "2026-12-04T02:01:10Z"
    });
    await secRunner.flush();
    assert.equal(entityFileCallbacks.length, 1);

    const callsBeforeReconnect = secListCalls;
    secEnv.sources[0].emit("error");
    renderSec("proj-1");
    await secRunner.flush();
    secEnv.firePendingTimers((tm) => tm.delayMs === 1000);
    secEnv.sources.at(-1).emit("connected", { connectedAt: "2026-12-04T02:02:00Z" });
    renderSec("proj-1");
    await secRunner.flush();
    assert.equal(secListCalls, callsBeforeReconnect + 1);
    secRunner.unmount();

    // 3. ProjectFundingSection real execution: refreshKey removes deleted vouchers & prunes incPicked; transient error keeps existing vouchers
    const fundRunner = createRealtimeHookRunner();
    let vouchersList = [
      { id: "v-1", fileName: "chung-tu-1.pdf", filePurpose: "FUNDING_VOUCHER" },
      { id: "v-2", fileName: "chung-tu-2.pdf", filePurpose: "FUNDING_VOUCHER" }
    ];
    let failVoucherList = false;
    const fundCalls = [];
    const fundMod = loadWebModule("apps/web/src/components/projects/project-funding-section.tsx", (s) => {
      if (s === "react") return fundRunner.reactStub;
      if (s === "react/jsx-runtime") return jsxRuntime;
      if (s === "@/components/ui/section-card") return { SectionCard: ({ title, children }) => jsxs("section", { children: [jsx("h2", { children: title }), children] }) };
      if (s === "@/lib/i18n") return { useI18n: () => ({ t, tf }) };
      if (s === "@/lib/projects-api") {
        return {
          FUNDING_INCREASE_STATUS_LABELS: {},
          FUNDING_KIND_LABELS: { DISBURSEMENT: "Giải ngân", SETTLEMENT: "Quyết toán" },
          LIQUIDATION_STATUS_LABELS: {},
          getProjectFunding: async () => ({
            restricted: false,
            canWrite: true,
            totals: { GRANT: 1000, DISBURSEMENT: 0, SETTLEMENT: 0 },
            records: [],
            increases: { items: [], canPropose: true, signableId: null }
          }),
          listProjectFiles: async () => {
            if (failVoucherList) throw new Error("Network blip");
            return vouchersList;
          },
          projectAction: async (_id, _path, body) => {
            fundCalls.push(body);
            return {};
          },
          projectCapability: () => ({ contextVersion: { domain: "approved-project", recordId: "proj-1" } }),
          projectFileUrl: (id) => id,
          uploadProjectFile: async () => ({ id: "v-new", fileName: "new.pdf" }),
          vnd: String
        };
      }
      throw new Error(`Unexpected import: ${s}`);
    });
    const fakeProjForFunding = { id: "proj-1", history: [], liquidation: null, viewerAuthorization: { contextVersion: { domain: "approved-project", recordId: "proj-1" } } };
    const renderFund = (refreshKey = 0) => {
      fundRunner.resetCursors();
      const tree = fundMod.ProjectFundingSection({
        project: fakeProjForFunding,
        busy: false,
        setBusy: () => {},
        setNotice: () => {},
        onDone: async () => {},
        refreshKey
      });
      return { tree, html: renderToStaticMarkup(tree) };
    };
    renderFund(0);
    await fundRunner.flush();
    let fundView = renderFund(0);
    assert.match(fundView.html, /chung-tu-1\.pdf/);
    assert.match(fundView.html, /chung-tu-2\.pdf/);

    // Select both v-1 and v-2 in incPicked ("Đề nghị nâng kinh phí")
    const getIncreaseBoxes = (tree) =>
      findWebElements(
        findWebElements(tree, (el) => el.props?.title === "Đề nghị nâng kinh phí")[0],
        (el) => el.type === "input" && el.props?.type === "checkbox"
      );
    const incBoxes = getIncreaseBoxes(fundView.tree);
    assert.equal(incBoxes.length, 2);
    incBoxes[0].props.onChange({ target: { checked: true } });
    fundView = renderFund(0);
    getIncreaseBoxes(fundView.tree)[1].props.onChange({ target: { checked: true } });
    fundView = renderFund(0);

    // Transient error on listProjectFiles keeps previous vouchers
    failVoucherList = true;
    renderFund(1);
    await fundRunner.flush();
    fundView = renderFund(1);
    assert.match(fundView.html, /chung-tu-1\.pdf/);
    assert.match(fundView.html, /chung-tu-2\.pdf/);

    // Delete v-1 and increment refreshKey=2 -> v-1 disappears from vouchers and is pruned from incPicked
    failVoucherList = false;
    vouchersList = [{ id: "v-2", fileName: "chung-tu-2.pdf", filePurpose: "FUNDING_VOUCHER" }];
    renderFund(2);
    await fundRunner.flush();
    fundView = renderFund(2);
    assert.doesNotMatch(fundView.html, /chung-tu-1\.pdf/);
    assert.match(fundView.html, /chung-tu-2\.pdf/);
    const checkedBoxes = getIncreaseBoxes(fundView.tree).filter((c) => c.props.checked);
    assert.equal(checkedBoxes.length, 1);

    // 4. ProjectDetail real setFiles rendering + stale listProjectFiles guard + evidence pruning
    const projRunner = createRealtimeHookRunner();
    let capturedProjectProps;
    let projectFilesResolveQueue = [];
    const projMod = loadWebModule("apps/web/src/components/projects/project-detail.tsx", (specifier) => {
      if (specifier === "react") return projRunner.reactStub;
      if (specifier === "react/jsx-runtime") return jsxRuntime;
      if (specifier === "next/link") return { __esModule: true, default: ({ href, children }) => jsx("a", { href, children }) };
      if (specifier === "@/components/approvals/routing-status") return { RoutingStatus: () => null };
      if (specifier === "@/components/projects/project-plan-section") return { ProjectPlanSection: () => null };
      if (specifier === "@/components/projects/project-funding-section") return { ProjectFundingSection: () => null };
      if (specifier === "@/components/documents/related-documents-section") {
        return {
          RelatedDocumentsSection: (p) => {
            capturedProjectProps = p;
            return null;
          }
        };
      }
      if (specifier === "@/components/ui/section-card") return { SectionCard: ({ title, children }) => jsxs("section", { children: [jsx("h2", { children: title }), children] }) };
      if (specifier === "@/lib/i18n") return { useI18n: () => ({ t, tf }) };
      if (specifier === "@/lib/projects-api") {
        return {
          vnd: String,
          acceptanceDossierStatusLabel: String,
          ethicsDossierStatusLabel: String,
          historyActionLabel: String,
          memberStatusLabel: String,
          participationRoleLabel: String,
          projectStatusLabel: String,
          reportStatusLabel: String,
          requestStatusLabel: String,
          canItem: (item, action) => Boolean(item.allowedActions?.includes(action)),
          canProject: (p, action) => Boolean(p.viewerAuthorization?.allowedActions?.includes(action)),
          getProject: async () => ({
            id: "proj-1",
            proposalId: "prop-1",
            title: "Đề tài 1",
            status: "executing",
            scope: {},
            members: [],
            milestones: [],
            checkpoints: [],
            reports: [{ id: "rep-1", revision: 1, status: "draft", allowedActions: ["project.report.submit"] }],
            requests: [],
            history: [],
            viewerAuthorization: {
              schemaVersion: "v1",
              contextVersion: { domain: "approved-project", recordId: "proj-1" },
              viewerRelationships: [],
              allowedActions: ["project.read", "project.evidence.contribute"]
            }
          }),
          listProjectFiles: () =>
            new Promise((resolve) => {
              projectFilesResolveQueue.push(resolve);
            }),
          projectAction: async () => ({}),
          projectCapability: (p) => p.viewerAuthorization,
          projectDenial: () => "",
          projectFileUrl: (id) => id,
          projectOfficerCandidates: async () => [],
          uploadProjectFile: async () => ({})
        };
      }
      if (specifier === "@/lib/irb-council-api") {
        return { IRB_COUNCIL_STATUS_LABELS: {}, IRB_RECOMMENDATION_LABELS: {} };
      }
      throw new Error(`Unexpected import: ${specifier}`);
    });
    const renderProj = () => {
      projRunner.resetCursors();
      const tree = projMod.ProjectDetail({ id: "proj-1" });
      return { tree, html: renderToStaticMarkup(tree) };
    };
    renderProj();
    await projRunner.flush();
    assert.equal(projectFilesResolveQueue.length, 1);
    projectFilesResolveQueue[0]([{ id: "pf-1", fileName: "tep-cu.pdf", uploadedById: "u1" }]);
    await projRunner.flush();
    let projView = renderProj();
    assert.match(projView.html, /tep-cu\.pdf/);
    // Select pf-1 in report evidence checkbox
    findWebElements(projView.tree, (el) => el.type === "input" && el.props?.type === "checkbox")[0].props.onChange({ target: { checked: true } });
    projView = renderProj();

    // Two overlapping onEntityFileChanged calls: slow request (index 1) must NOT overwrite fast newer request (index 2)
    capturedProjectProps.onEntityFileChanged({ eventId: "ef-slow", type: "entity_file.changed", scope: "entity_file", entityType: "approved_project", entityId: "proj-1", documentId: "pf-2", action: "created", occurredAt: "2026-12-04T02:01:00Z" });
    capturedProjectProps.onEntityFileChanged({ eventId: "ef-fast", type: "entity_file.changed", scope: "entity_file", entityType: "approved_project", entityId: "proj-1", documentId: "pf-2", action: "created", occurredAt: "2026-12-04T02:01:01Z" });
    assert.equal(projectFilesResolveQueue.length, 3);
    projectFilesResolveQueue[2]([{ id: "pf-2", fileName: "tep-moi-nhat.pdf", uploadedById: "u1" }]);
    await projRunner.flush();
    projectFilesResolveQueue[1]([{ id: "pf-stale", fileName: "tep-lac-hau.pdf", uploadedById: "u1" }]);
    await projRunner.flush();
    projView = renderProj();
    assert.match(projView.html, /tep-moi-nhat\.pdf/);
    assert.doesNotMatch(projView.html, /tep-lac-hau\.pdf/);
    assert.doesNotMatch(projView.html, /tep-cu\.pdf/);
    // Deleted pf-1 was pruned from evidence checkboxes
    const remainingChecked = findWebElements(projView.tree, (el) => el.type === "input" && el.props?.type === "checkbox").filter((c) => c.props.checked);
    assert.equal(remainingChecked.length, 0);

    // 5. ConferenceProgramPanel real execution: refreshKey renders updated proceedings, preserves dirty minutes, and keeps state on silent error
    const progRunner = createRealtimeHookRunner();
    let proceedingsData = [{ id: "proc-1", fileName: "ky-yeu-v1.pdf", versionNumber: 1, uploadedAt: "2026-12-01T00:00:00Z", isbn: null }];
    let failProgramLoad = false;
    const progMod = loadWebModule("apps/web/src/components/conferences/conference-program-panel.tsx", (specifier) => {
      if (specifier === "react") return progRunner.reactStub;
      if (specifier === "react/jsx-runtime") return jsxRuntime;
      if (specifier === "@/components/ui/confirm-dialog") return { useConfirm: () => async () => false, useNotice: () => async () => {} };
      if (specifier === "@/components/ui/modal-dialog") return { ModalDialog: () => null };
      if (specifier === "@/components/ui/section-card") return { SectionCard: ({ title, children }) => jsxs("section", { children: [jsx("h2", { children: title }), children] }) };
      if (specifier === "@/lib/i18n") return { useI18n: () => ({ t, tf }) };
      if (specifier === "@/lib/conference-program-word") return { programTime: () => "08:00" };
      if (specifier === "@/lib/intake-dates") return { formatIntakeDate: () => "20/12/2026", toIntakeDateInput: () => "2026-12-20" };
      if (specifier === "./program-view") {
        return {
          ProceedingsLink: ({ proceedings }) => jsx("span", { children: proceedings.fileName }),
          PublishedProgramView: () => null
        };
      }
      if (specifier === "@/lib/conferences-api") {
        return {
          createSession: async () => ({}),
          deleteSession: async () => ({}),
          getProgram: async () => {
            if (failProgramLoad) throw new Error("Transient program error");
            return {
              defaultSlotMinutes: 15,
              changedSincePublish: false,
              issues: [],
              unscheduled: [],
              sessions: [],
              versions: [],
              proceedings: proceedingsData
            };
          },
          getPublished: async () => ({ program: null }),
          publishProgram: async () => ({}),
          sendMailing: async () => ({}),
          setSessionSlots: async () => ({}),
          setSlotTime: async () => ({}),
          updateProgramSettings: async () => ({}),
          updateSession: async () => ({}),
          uploadProceedings: async () => ({})
        };
      }
      throw new Error(`Unexpected import: ${specifier}`);
    });
    const fakeConf = {
      id: "conf-1",
      status: "closed",
      startsAt: "2026-12-20T00:00:00Z",
      viewer: { actions: ["program.manage", "proceedings.manage"] },
      invitations: []
    };
    const renderProg = (refreshKey = 0) => {
      progRunner.resetCursors();
      const tree = progMod.ConferenceProgramPanel({ conference: fakeConf, onConferenceChanged: async () => {}, refreshKey });
      return { tree, html: renderToStaticMarkup(tree) };
    };
    renderProg(0);
    await progRunner.flush();
    let progView = renderProg(0);
    assert.match(progView.html, /ky-yeu-v1\.pdf/);
    const minutesInput = findWebElements(progView.tree, (el) => el.type === "input" && el.props?.type === "number")[0];
    assert.equal(minutesInput.props.value, "15");
    // User edits minutes to 25 (dirty)
    minutesInput.props.onChange({ target: { value: "25" } });
    progView = renderProg(0);

    // Background refreshKey=1 updates proceedings to v2 WITHOUT overwriting dirty minutes="25"
    proceedingsData = [{ id: "proc-2", fileName: "ky-yeu-v2.pdf", versionNumber: 2, uploadedAt: "2026-12-04T00:00:00Z", isbn: null }];
    renderProg(1);
    await progRunner.flush();
    progView = renderProg(1);
    assert.match(progView.html, /ky-yeu-v2\.pdf/);
    assert.equal(findWebElements(progView.tree, (el) => el.type === "input" && el.props?.type === "number")[0].props.value, "25");

    // Transient background error on refreshKey=2 keeps existing program & proceedings visible
    failProgramLoad = true;
    renderProg(2);
    await progRunner.flush();
    progView = renderProg(2);
    assert.match(progView.html, /ky-yeu-v2\.pdf/);
    assert.doesNotMatch(progView.html, /Transient program error/);

    // 6. ConferenceDetail: participant mode has no onEntityFileChanged; management mode forwards refreshKey and silent error handling
    let confCalls = 0;
    let failNextConf = false;
    const programRefreshKeys = [];
    let capturedConfProps;
    const confRunner = createRealtimeHookRunner();
    const confMod = loadWebModule("apps/web/src/components/conferences/conference-detail.tsx", (specifier) => {
      if (specifier === "react") return confRunner.reactStub;
      if (specifier === "react/jsx-runtime") return jsxRuntime;
      if (specifier === "next/link") return { __esModule: true, default: ({ href, children }) => jsx("a", { href, children }) };
      if (specifier === "@/components/ui/confirm-dialog") return { useAskReason: () => async () => null, useConfirm: () => async () => false, useNotice: () => async () => {} };
      if (specifier === "@/components/ui/section-card") return { SectionCard: ({ children }) => jsx("section", { children }) };
      if (specifier === "@/lib/i18n") return { useI18n: () => ({ t, tf }) };
      if (specifier === "@/lib/intake-dates") return { formatIntakeDate: String };
      if (specifier === "./conference-form") return { ConferenceFields: () => null, conferenceFormProblem: () => null, conferenceToForm: () => ({}), formToPayload: () => ({}) };
      if (specifier === "./conference-invitations-panel") return { ConferenceInvitationsPanel: () => null };
      if (specifier === "./conference-program-panel") {
        return {
          ConferenceProgramPanel: (p) => {
            programRefreshKeys.push(p.refreshKey);
            return null;
          }
        };
      }
      if (specifier === "@/components/documents/related-documents-section") {
        return {
          RelatedDocumentsSection: (p) => {
            capturedConfProps = p;
            return null;
          }
        };
      }
      if (specifier === "@/lib/conferences-api") {
        return {
          CONFERENCE_EVENT_LABELS: {},
          CONFERENCE_LEVEL_LABELS: { academy: "Học viện" },
          CONFERENCE_STATUS_TONES: { closed: "info" },
          MAILING_KIND_LABELS: {},
          assignConferenceOfficer: async () => ({}),
          conferenceExportUrl: (id) => id,
          getConference: async () => {
            confCalls += 1;
            if (failNextConf) throw new Error("Background conference error");
            return {
              mode: "management",
              conference: {
                id: "conf-1",
                code: "HN-1",
                title: "HN",
                description: null,
                level: "academy",
                status: "closed",
                statusLabel: "Đóng nhận bài",
                hostOrganizationUnit: { id: "u1", code: "U", name: "Unit" },
                location: "A",
                startsAt: "2026-12-20T00:00:00Z",
                endsAt: "2026-12-21T00:00:00Z",
                responseDeadline: null,
                abstractDeadline: "2026-12-10T00:00:00Z",
                fullPaperDeadline: "2026-12-15T00:00:00Z",
                cancelReason: null,
                officer: null,
                createdBy: { id: "u1", displayName: "A" },
                version: "1",
                counts: null,
                viewer: { actions: ["edit"] },
                invitations: [],
                mailings: [],
                events: []
              }
            };
          },
          listHostUnits: async () => [],
          listOfficerCandidates: async () => [],
          revokeConferenceOfficer: async () => ({}),
          transitionConference: async () => ({}),
          updateConference: async () => ({})
        };
      }
      throw new Error(`Unexpected import: ${specifier}`);
    });
    const renderConf = () => {
      confRunner.resetCursors();
      return renderToStaticMarkup(confMod.ConferenceDetail({ id: "conf-1" }));
    };
    renderConf();
    await confRunner.flush();
    renderConf();
    assert.equal(confCalls, 1);
    assert.equal(programRefreshKeys.at(-1), 0);

    // Background failure on onEntityFileChanged does not wipe page with error alert
    failNextConf = true;
    capturedConfProps.onEntityFileChanged({
      eventId: "ef-conf-1",
      type: "entity_file.changed",
      scope: "entity_file",
      entityType: "scientific_conference",
      entityId: "conf-1",
      documentId: "proc-1",
      action: "created",
      occurredAt: "2026-12-04T02:01:00Z"
    });
    await confRunner.flush();
    const confHtmlAfterTransientErr = renderConf();
    assert.equal(confCalls, 2);
    assert.equal(programRefreshKeys.at(-1), 1);
    assert.doesNotMatch(confHtmlAfterTransientErr, /Background conference error/);

    // Participant mode does not pass onEntityFileChanged
    const partRunner = createRealtimeHookRunner();
    let capturedPartProps;
    const partMod = loadWebModule("apps/web/src/components/conferences/conference-detail.tsx", (specifier) => {
      if (specifier === "react") return partRunner.reactStub;
      if (specifier === "react/jsx-runtime") return jsxRuntime;
      if (specifier === "next/link") return { __esModule: true, default: ({ href, children }) => jsx("a", { href, children }) };
      if (specifier === "@/components/ui/confirm-dialog") return { useAskReason: () => async () => null, useConfirm: () => async () => false, useNotice: () => async () => {} };
      if (specifier === "@/components/ui/section-card") return { SectionCard: ({ children }) => jsx("section", { children }) };
      if (specifier === "@/lib/i18n") return { useI18n: () => ({ t, tf }) };
      if (specifier === "@/lib/intake-dates") return { formatIntakeDate: String };
      if (specifier === "./conference-form") return { ConferenceFields: () => null, conferenceFormProblem: () => null, conferenceToForm: () => ({}), formToPayload: () => ({}) };
      if (specifier === "./conference-invitations-panel") return { ConferenceInvitationsPanel: () => null };
      if (specifier === "./conference-program-panel") return { ConferenceProgramPanel: () => null };
      if (specifier === "@/components/documents/related-documents-section") {
        return {
          RelatedDocumentsSection: (p) => {
            capturedPartProps = p;
            return null;
          }
        };
      }
      if (specifier === "@/lib/conferences-api") {
        return {
          CONFERENCE_EVENT_LABELS: {},
          CONFERENCE_LEVEL_LABELS: { academy: "Học viện" },
          CONFERENCE_STATUS_TONES: { inviting: "warning" },
          MAILING_KIND_LABELS: {},
          assignConferenceOfficer: async () => ({}),
          conferenceExportUrl: (id) => id,
          getConference: async () => ({
            mode: "participant",
            conference: {
              id: "conf-part",
              code: "HN-P",
              title: "HN",
              description: null,
              level: "academy",
              status: "inviting",
              statusLabel: "Đang mời",
              hostOrganizationUnit: { id: "u1", code: "U", name: "Unit" },
              location: "A",
              startsAt: "2026-12-20T00:00:00Z",
              endsAt: "2026-12-21T00:00:00Z",
              responseDeadline: null,
              abstractDeadline: "2026-12-10T00:00:00Z",
              fullPaperDeadline: "2026-12-15T00:00:00Z",
              cancelReason: null
            }
          }),
          listHostUnits: async () => [],
          listOfficerCandidates: async () => [],
          revokeConferenceOfficer: async () => ({}),
          transitionConference: async () => ({}),
          updateConference: async () => ({})
        };
      }
      throw new Error(`Unexpected import: ${specifier}`);
    });
    partRunner.resetCursors();
    renderToStaticMarkup(partMod.ConferenceDetail({ id: "conf-part" }));
    await partRunner.flush();
    partRunner.resetCursors();
    renderToStaticMarkup(partMod.ConferenceDetail({ id: "conf-part" }));
    assert.equal(capturedPartProps.onEntityFileChanged, undefined);
  });
});
