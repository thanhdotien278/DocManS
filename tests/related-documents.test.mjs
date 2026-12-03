import "dotenv/config";
import "reflect-metadata";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../dist/apps/api/app.module.js";
import { createHash, randomUUID } from "node:crypto";
import { PassThrough, Readable } from "node:stream";
import { BadRequestException, ForbiddenException, NotFoundException, RequestMethod } from "@nestjs/common";
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants.js";
import { SessionAuthGuard } from "../dist/apps/api/auth/session-auth.guard.js";
import { AuditLogService } from "../dist/apps/api/auth/audit-log.service.js";
import { AuthStore } from "../dist/apps/api/auth/auth.store.js";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { ConferencesService } from "../dist/apps/api/conferences/conferences.service.js";
import { FilesController } from "../dist/apps/api/modules/files/files.controller.js";
import { SCIENTIFIC_CONFERENCE_ENTITY_TYPE, uploadFilePipe } from "../dist/apps/api/modules/files/files.dto.js";
import { FilesService } from "../dist/apps/api/modules/files/files.service.js";
import { ProposalManagementOfficerService } from "../dist/apps/api/proposals-shared/proposal-management-officer.service.js";
import { ProposalReviewAccessService } from "../dist/apps/api/proposals-shared/proposal-review-access.service.js";
import { ProposalParticipationService } from "../dist/apps/api/research-proposals/proposal-participation.service.js";
import { ResearchProposalsService } from "../dist/apps/api/research-proposals/research-proposals.service.js";
import { ApprovedProjectsService } from "../dist/apps/api/approved-projects/approved-projects.service.js";
import { ScientificDocumentsService } from "../dist/apps/api/scientific-documents/scientific-documents.service.js";
import { RelatedDocumentsController } from "../dist/apps/api/related-documents/related-documents.controller.js";
import {
  createRelatedDocumentPipe,
  DOCUMENT_KINDS,
  queryRelatedDocumentsPipe,
  updateRelatedDocumentPipe,
  validateCreateRelatedDocument
} from "../dist/apps/api/related-documents/related-documents.dto.js";
import { RelatedDocumentsService } from "../dist/apps/api/related-documents/related-documents.service.js";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";

const pdfFile = (name = "van-ban.pdf", tag = "doc") => {
  const buffer = Buffer.from(`%PDF-1.4 ${tag}`);
  return {
    originalname: name,
    mimetype: "application/pdf",
    size: buffer.length,
    buffer
  };
};

describe("Story 20.1 DTO validation & controller wiring", () => {
  it("validates DOCUMENT_KINDS, validateCreateRelatedDocument, pipes, and scientific_conference files DTO", () => {
    assert.deepEqual(Object.values(DOCUMENT_KINDS), [
      "PLAN",
      "DECISION",
      "CONTRACT",
      "ANNOUNCEMENT",
      "MINUTES",
      "REPORT",
      "OFFICIAL_LETTER",
      "LEGAL_REFERENCE",
      "OTHER"
    ]);
    assert.equal(SCIENTIFIC_CONFERENCE_ENTITY_TYPE, "scientific_conference");

    // Missing source -> 400
    assert.throws(
      () => validateCreateRelatedDocument({ entityType: "approved_project", entityId: "p-1", documentKind: "DECISION", title: "QĐ 1" }),
      (err) => err instanceof BadRequestException && /nguồn|chọn văn bản/.test(err.message)
    );

    // Multiple sources -> 400
    assert.throws(
      () =>
        validateCreateRelatedDocument(
          { entityType: "approved_project", entityId: "p-1", documentKind: "DECISION", title: "QĐ 1", scientificDocumentId: "sd-1" },
          pdfFile()
        ),
      (err) => err instanceof BadRequestException
    );

    // 0-byte uploaded file -> 400
    assert.throws(
      () =>
        validateCreateRelatedDocument(
          { entityType: "approved_project", entityId: "p-1", documentKind: "DECISION", title: "QĐ 1" },
          { originalname: "empty.pdf", mimetype: "application/pdf", size: 0, buffer: Buffer.alloc(0) }
        ),
      (err) => err instanceof BadRequestException
    );

    // Calendar rollover date rejected
    assert.throws(
      () =>
        createRelatedDocumentPipe.transform({
          entityType: "scientific_conference",
          entityId: "c-1",
          documentKind: "PLAN",
          title: "KH hội nghị",
          issuedDate: "2026-02-31",
          scientificDocumentId: "sd-1"
        }),
      (err) => err instanceof BadRequestException
    );

    // Valid DTO passes
    const valid = validateCreateRelatedDocument({
      entityType: "scientific_conference",
      entityId: "c-1",
      documentKind: "PLAN",
      title: "  Kế hoạch hội nghị  ",
      issuedDate: "2026-06-01",
      scientificDocumentId: "sd-1"
    });
    assert.equal(valid.title, "Kế hoạch hội nghị");
    assert.equal(valid.documentKind, "PLAN");

    // Update pipe supports clearing nullable fields and rejects DELETED
    const patch = updateRelatedDocumentPipe.transform({ documentNumber: null, issuedDate: null, status: "ARCHIVED" });
    assert.equal(patch.documentNumber, "");
    assert.equal(patch.issuedDate, "");
    assert.equal(patch.status, "ARCHIVED");
    assert.throws(() => updateRelatedDocumentPipe.transform({ status: "DELETED" }), BadRequestException);

    // Query pipe treats ALL as undefined and rejects invalid status
    const q = queryRelatedDocumentsPipe.transform({ entityType: "ALL", documentKind: "ALL", search: " QĐ " });
    assert.equal(q.entityType, undefined);
    assert.equal(q.documentKind, undefined);
    assert.equal(q.search, "QĐ");
    assert.throws(() => queryRelatedDocumentsPipe.transform({ status: "DELETED" }), BadRequestException);

    // uploadFilePipe accepts scientific_conference without JSON contextVersion or with ISO version string
    const fileDto = uploadFilePipe.transform({
      relatedEntityType: "scientific_conference",
      relatedEntityId: "conf-1",
      filePurpose: "CONFERENCE_PLAN",
      contextVersion: "2026-12-04T00:00:00.000Z"
    });
    assert.equal(fileDto.relatedEntityType, "scientific_conference");
    assert.equal(fileDto.contextVersion, "2026-12-04T00:00:00.000Z");
  });

  it("registers RelatedDocumentsController endpoints with SessionAuthGuard and RelatedDocumentsModule in AppModule", () => {
    const appModuleSource = readFileSync("apps/api/src/app.module.ts", "utf8");
    assert.match(appModuleSource, /RelatedDocumentsModule/);
    assert.equal(Reflect.getMetadata(PATH_METADATA, RelatedDocumentsController), "api/v1/related-documents");
    assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, RelatedDocumentsController), [SessionAuthGuard]);

    const proto = RelatedDocumentsController.prototype;
    assert.equal(Reflect.getMetadata(METHOD_METADATA, proto.list), RequestMethod.GET);
    assert.equal(Reflect.getMetadata(METHOD_METADATA, proto.create), RequestMethod.POST);
    assert.equal(Reflect.getMetadata(METHOD_METADATA, proto.update), RequestMethod.PATCH);
    assert.equal(Reflect.getMetadata(METHOD_METADATA, proto.remove), RequestMethod.DELETE);
    assert.equal(Reflect.getMetadata(METHOD_METADATA, proto.download), RequestMethod.GET);
    assert.equal(Reflect.getMetadata(PATH_METADATA, proto.download), ":id/download");
  });
});

describe("Story 20.1 FilesService scientific_conference & RelatedDocumentsService on real PostgreSQL", () => {
  let database;
  let db;
  let authStore;
  let auditLog;
  let filesService;
  let filesController;
  let scientificDocumentsService;
  let conferencesService;
  let proposalsService;
  let projectsService;
  let relatedDocumentsService;
  let relatedDocumentsController;
  const objectStore = new Map();
  let seq = 0;
  const nextCode = (prefix) => `${prefix}-${process.pid}-${++seq}`;

  let unitA;
  let unitB;
  let intake;
  let headA;
  let headB;
  let officerA;
  let otherStaff;
  let piUser;
  let memberUser;
  let guestAcceptedUser;
  let guestSentUser;
  let outsiderUser;
  let adminUser;
  let studentUser;

  let proposalDraft;
  let proposalSubmitted;
  let approvedProject;
  let closedProject;
  let conferenceOpen;
  let conferenceCompleted;

  const storage = {
    putObject: async ({ objectKey, content }) => {
      objectStore.set(objectKey, Buffer.from(content));
    },
    getObject: async (objectKey) => {
      const value = objectStore.get(objectKey);
      if (!value) throw new Error("NoSuchKey");
      return Readable.from([value]);
    },
    deleteObject: async (objectKey) => {
      objectStore.delete(objectKey);
    }
  };

  async function makeUser(systemRole, orgUnit, extra = {}) {
    const uname = nextCode(systemRole.toLowerCase().replace(/_/g, "-"));
    const user = await db.user.create({
      data: {
        username: uname,
        usernameKey: uname,
        displayName: `User ${uname}`,
        passwordHash: "hash",
        status: "active",
        systemRole,
        unit: orgUnit?.name ?? "Đơn vị ngoài",
        ...extra,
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
    if (found) return authStore.toSafeUser(found);
    return {
      id: user.id,
      username: user.username ?? "",
      displayName: user.displayName,
      systemRole,
      unit: user.unit,
      organizationScopes: []
    };
  }

  before(async () => {
    database = await createMigratedDatabase("related_documents");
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

    filesService = new FilesService(db, storage, auditLog, participation, reviewAccess, fileCfg, managementOfficers);
    filesController = new FilesController(filesService);
    scientificDocumentsService = new ScientificDocumentsService(db, auditLog, storage, fileCfg);
    conferencesService = new ConferencesService(db, auditLog);
    proposalsService = new ResearchProposalsService(db, auditLog, participation, reviewAccess, managementOfficers);
    projectsService = new ApprovedProjectsService(db, auditLog);
    relatedDocumentsService = new RelatedDocumentsService(db, auditLog, storage, projectsService, proposalsService, fileCfg);
    relatedDocumentsController = new RelatedDocumentsController(relatedDocumentsService);

    unitA = await db.organizationUnit.create({ data: { code: nextCode("UNIT-A"), name: "Khoa Nội" } });
    unitB = await db.organizationUnit.create({ data: { code: nextCode("UNIT-B"), name: "Khoa Ngoại" } });

    headA = await makeUser("RESEARCH_MANAGEMENT_HEAD", unitA);
    headB = await makeUser("RESEARCH_MANAGEMENT_HEAD", unitB);
    officerA = await makeUser("RESEARCH_MANAGEMENT_STAFF", unitA);
    otherStaff = await makeUser("RESEARCH_MANAGEMENT_STAFF", unitA);
    piUser = await makeUser("RESEARCHER_INTERNAL_USER", unitA);
    memberUser = await makeUser("RESEARCHER_INTERNAL_USER", unitA);
    guestAcceptedUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    guestSentUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    outsiderUser = await makeUser("RESEARCHER_INTERNAL_USER", unitB);
    adminUser = await makeUser("SYSTEM_ADMIN", null);
    studentUser = await makeUser("STUDENT_USER", null);

    intake = await db.proposalIntakePeriod.create({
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

    // Draft proposal owned by piUser with memberUser as TOPIC_MEMBER
    proposalDraft = await proposalsService.createDraft(piUser, {
      intakePeriodId: intake.id,
      hostOrganizationUnitId: unitA.id,
      title: "Đề xuất nháp 20.1",
      members: [{ name: memberUser.displayName, role: "TOPIC_MEMBER", organization: unitA.name, userId: memberUser.id, participationRole: "TOPIC_MEMBER" }]
    });

    // Submitted proposal with assigned officerA
    const propSubRow = await db.researchProposal.create({
      data: {
        code: nextCode("DX"),
        intakePeriodId: intake.id,
        ownerId: piUser.id,
        hostOrganizationUnitId: unitA.id,
        title: "Đề xuất đã nộp 20.1",
        status: "submitted",
        submittedAt: new Date(),
        submittedById: piUser.id
      }
    });
    await db.proposalMember.create({
      data: {
        proposalId: propSubRow.id,
        userId: memberUser.id,
        name: memberUser.displayName,
        role: "TOPIC_MEMBER",
        participationRole: "TOPIC_MEMBER",
        organization: unitA.name
      }
    });
    await db.proposalManagementOfficer.create({
      data: {
        proposalId: propSubRow.id,
        officerUserId: officerA.id,
        assignedById: headA.id,
        status: "ACTIVE",
        effectiveFrom: new Date("2026-01-01T00:00:00Z")
      }
    });
    proposalSubmitted = propSubRow;

    // Source proposals & approved projects (one executing, one closed)
    const makeProject = async (status, code) => {
      const srcProp = await db.researchProposal.create({
        data: {
          code: nextCode("SRC"),
          intakePeriodId: intake.id,
          ownerId: piUser.id,
          hostOrganizationUnitId: unitA.id,
          title: `Đề tài ${code}`,
          status: "approved",
          submittedAt: new Date(),
          submittedById: piUser.id
        }
      });
      const subEvent = await db.proposalSubmissionEvent.create({
        data: {
          proposalId: srcProp.id,
          actorId: piUser.id,
          fromStatus: "draft",
          toStatus: "submitted",
          snapshot: { id: srcProp.id, ownerId: piUser.id, title: srcProp.title, members: [] }
        }
      });
      const decision = await db.proposalDecision.create({
        data: {
          proposalId: srcProp.id,
          decision: "approved",
          decidedById: headA.id,
          fromStatus: "ready_for_approval",
          toStatus: "approved"
        }
      });
      const project = await db.approvedProject.create({
        data: {
          code,
          proposalId: srcProp.id,
          sourceSubmissionEventId: subEvent.id,
          sourceDecisionId: decision.id,
          hostOrganizationUnitId: unitA.id,
          title: `Đề tài ${code}`,
          scopeSnapshot: { title: `Đề tài ${code}` },
          status,
          createdById: officerA.id
        }
      });
      await db.approvedProjectMember.createMany({
        data: [
          {
            projectId: project.id,
            userId: piUser.id,
            name: piUser.displayName,
            role: "TOPIC_PI",
            participationRole: "TOPIC_PI",
            status: "ACTIVE",
            effectiveFrom: new Date("2026-01-01T00:00:00Z"),
            createdById: officerA.id
          },
          {
            projectId: project.id,
            userId: memberUser.id,
            name: memberUser.displayName,
            role: "TOPIC_MEMBER",
            participationRole: "TOPIC_MEMBER",
            status: "ACTIVE",
            effectiveFrom: new Date("2026-01-01T00:00:00Z"),
            createdById: officerA.id
          }
        ]
      });
      await db.projectManagementOfficer.create({
        data: {
          projectId: project.id,
          officerUserId: officerA.id,
          assignedById: headA.id,
          status: "ACTIVE",
          effectiveFrom: new Date("2026-01-01T00:00:00Z")
        }
      });
      return project;
    };

    approvedProject = await makeProject("executing", "DT-2026-201");
    closedProject = await makeProject("closed", "DT-2026-CLOSED");

    // Scientific conferences (one inviting with officerA and guests, one completed)
    const createdConf = await conferencesService.create(headA, {
      title: "Hội nghị Tim mạch 2026",
      description: "Hội nghị thường niên",
      level: "academy",
      hostOrganizationUnitId: unitA.id,
      location: "Hội trường lớn",
      startsAt: new Date("2026-12-20T01:00:00Z"),
      endsAt: new Date("2026-12-21T10:00:00Z"),
      responseDeadline: new Date("2026-12-10T10:00:00Z"),
      abstractDeadline: new Date("2026-12-12T10:00:00Z"),
      fullPaperDeadline: new Date("2026-12-18T10:00:00Z")
    });
    const assigned = await conferencesService.assignOfficer(headA, createdConf.conference.id, {
      userId: officerA.id,
      version: createdConf.conference.version
    });
    conferenceOpen = await db.scientificConference.update({
      where: { id: assigned.conference.id },
      data: { status: "inviting" }
    });
    await db.conferenceInvitation.createMany({
      data: [
        {
          conferenceId: conferenceOpen.id,
          kind: "speaker",
          userId: guestAcceptedUser.id,
          fullName: guestAcceptedUser.displayName,
          isInternal: true,
          organizationUnitId: unitB.id,
          status: "accepted",
          sentAt: new Date(),
          respondedAt: new Date(),
          createdById: officerA.id
        },
        {
          conferenceId: conferenceOpen.id,
          kind: "delegate",
          userId: guestSentUser.id,
          fullName: guestSentUser.displayName,
          isInternal: true,
          organizationUnitId: unitB.id,
          status: "sent",
          sentAt: new Date(),
          createdById: officerA.id
        }
      ]
    });

    conferenceCompleted = await db.scientificConference.create({
      data: {
        code: nextCode("HN-DONE"),
        title: "Hội nghị đã kết thúc",
        level: "academy",
        hostOrganizationUnitId: unitA.id,
        location: "Phòng họp 2",
        startsAt: new Date("2025-10-01T01:00:00Z"),
        endsAt: new Date("2025-10-02T10:00:00Z"),
        abstractDeadline: new Date("2025-09-01T10:00:00Z"),
        fullPaperDeadline: new Date("2025-09-20T10:00:00Z"),
        status: "completed",
        createdById: headA.id
      }
    });
    await db.conferenceOfficer.create({
      data: { conferenceId: conferenceCompleted.id, userId: officerA.id, assignedById: headA.id }
    });
  });

  after(async () => {
    await db?.$disconnect();
    await database?.drop();
  });

  it("enforces PostgreSQL CHECK constraints on related_documents", async () => {
    await assert.rejects(() =>
      db.relatedDocument.create({
        data: {
          entityType: "approved_project",
          entityId: approvedProject.id,
          documentKind: "DECISION",
          title: "Missing source",
          createdById: officerA.id
        }
      })
    );
    await assert.rejects(() =>
      db.relatedDocument.create({
        data: {
          entityType: "invalid_type",
          entityId: approvedProject.id,
          documentKind: "DECISION",
          title: "Invalid entity type",
          scientificDocumentId: "00000000-0000-0000-0000-000000000001",
          createdById: officerA.id
        }
      })
    );
  });

  it("supports scientific_conference in FilesService with conference-access permissions, AuditLog, and pinning protection", async () => {
    const file = pdfFile("ke-hoach-hn.pdf", "conf-plan");
    const uploaded = await filesService.uploadFile(officerA, {
      relatedEntityType: "scientific_conference",
      relatedEntityId: conferenceOpen.id,
      filePurpose: "CONFERENCE_PLAN",
      fileName: file.originalname,
      description: "Kế hoạch tổ chức",
      mimeType: file.mimetype,
      sizeBytes: file.size,
      content: file.buffer
    });
    assert.equal(uploaded.relatedEntityType, "scientific_conference");
    assert.equal(uploaded.canEdit, true);
    assert.equal(uploaded.canDelete, true);

    // Scoped headA can update metadata and read; out-of-scope headB gets 404 on read/mutate and 403 on upload
    const updated = await filesService.updateFile(headA, uploaded.id, { description: "Kế hoạch cập nhật" });
    assert.equal(updated.description, "Kế hoạch cập nhật");

    // Invited guests (sent and accepted) can list and download (read-only), cannot mutate (403)
    for (const guest of [guestAcceptedUser, guestSentUser]) {
      const list = await filesService.listFiles(guest, { relatedEntityType: "scientific_conference", relatedEntityId: conferenceOpen.id });
      assert.equal(list.length, 1);
      assert.equal(list[0].canEdit, false);
      const dl = await filesService.downloadFile(guest, uploaded.id);
      assert.equal(dl.id, uploaded.id);
      await assert.rejects(() => filesService.updateFile(guest, uploaded.id, { description: "hack" }), (e) => e.status === 403);
      await assert.rejects(() => filesService.deleteFile(guest, uploaded.id), (e) => e.status === 403);
    }

    // Outsider & out-of-scope headB & unassigned staff: 404 on list/download/update/delete, 403 on upload
    for (const unauthorized of [outsiderUser, headB, otherStaff]) {
      await assert.rejects(() => filesService.listFiles(unauthorized, { relatedEntityType: "scientific_conference", relatedEntityId: conferenceOpen.id }), (e) => e.status === 404);
      await assert.rejects(() => filesService.downloadFile(unauthorized, uploaded.id), (e) => e.status === 404);
      await assert.rejects(() => filesService.updateFile(unauthorized, uploaded.id, { description: "x" }), (e) => e.status === 404);
      await assert.rejects(() => filesService.deleteFile(unauthorized, uploaded.id), (e) => e.status === 404);
      await assert.rejects(
        () =>
          filesService.uploadFile(unauthorized, {
            relatedEntityType: "scientific_conference",
            relatedEntityId: conferenceOpen.id,
            filePurpose: "CONFERENCE_PLAN",
            fileName: file.originalname,
            mimeType: file.mimetype,
            sizeBytes: file.size,
            content: file.buffer
          }),
        (e) => e.status === 403
      );
    }

    // Closed conference rejects write with 403
    await assert.rejects(
      () =>
        filesService.uploadFile(officerA, {
          relatedEntityType: "scientific_conference",
          relatedEntityId: conferenceCompleted.id,
          filePurpose: "CONFERENCE_PLAN",
          fileName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          content: file.buffer
        }),
      (e) => e.status === 403
    );

    // Pinned by ConferenceProceedings blocks update/delete
    const pinnedFile = await filesService.uploadFile(headA, {
      relatedEntityType: "scientific_conference",
      relatedEntityId: conferenceOpen.id,
      filePurpose: "CONFERENCE_PROCEEDING_DRAFT",
      fileName: "ky-yeu.pdf",
      mimeType: "application/pdf",
      sizeBytes: file.size,
      content: file.buffer
    });
    await db.conferenceProceedings.create({
      data: {
        conferenceId: conferenceOpen.id,
        versionNumber: 1,
        fileId: pinnedFile.id,
        uploadedById: officerA.id
      }
    });
    await assert.rejects(() => filesService.updateFile(headA, pinnedFile.id, { description: "x" }), (e) => e.status === 400 && e.response?.code === "EVIDENCE_PINNED");
    await assert.rejects(() => filesService.deleteFile(headA, pinnedFile.id), (e) => e.status === 400 && e.response?.code === "EVIDENCE_PINNED");

    // Unpinned file can be soft-deleted and audited
    const deleted = await filesService.deleteFile(officerA, uploaded.id);
    assert.equal(deleted.status, "deleted");
    const uploadAudit = await db.auditLog.findFirst({ where: { targetEntity: "file-record", targetEntityId: uploaded.id, action: "upload-file" } });
    const deleteAudit = await db.auditLog.findFirst({ where: { targetEntity: "file-record", targetEntityId: uploaded.id, action: "delete-file" } });
    assert.ok(uploadAudit);
    assert.ok(deleteAudit);

    // FilesController works via HTTP pipe for scientific_conference
    const ctrlRes = await filesController.listFiles({ currentUser: headA }, { relatedEntityType: "scientific_conference", relatedEntityId: conferenceOpen.id });
    assert.equal(ctrlRes.files.length, 1);
  });

  it("manages RelatedDocuments across project, proposal, and conference with strict RBAC, INACTIVE checks, and MinIO rollback", async () => {
    const f1 = pdfFile("thong-tu-05.pdf", "repo-active");
    const activeRepoDoc = await scientificDocumentsService.createDocument(
      officerA,
      { documentNumber: "05/2026/TT-BKHCN", title: "Thông tư hướng dẫn đề tài", category: "LAW_REGULATION", issuingAuthority: "Bộ KH&CN" },
      f1
    );
    const inactiveRepoDoc = await scientificDocumentsService.createDocument(
      officerA,
      { documentNumber: "99/2020/QĐ-OLD", title: "Quyết định hết hiệu lực", category: "INTERNAL_REGULATION" },
      pdfFile("old.pdf", "repo-inactive")
    );
    await scientificDocumentsService.updateDocument(officerA, inactiveRepoDoc.id, { status: "INACTIVE" });

    // 1. Non-manager (TOPIC_PI) blocked from linking INACTIVE ScientificDocument (400), allowed to link ACTIVE
    await assert.rejects(
      () =>
        relatedDocumentsService.createRelatedDocument(piUser, {
          entityType: "approved_project",
          entityId: approvedProject.id,
          documentKind: "LEGAL_REFERENCE",
          title: "Thử gắn văn bản hết hiệu lực",
          scientificDocumentId: inactiveRepoDoc.id
        }),
      (e) => e.status === 400
    );

    const linkedRepo = await relatedDocumentsService.createRelatedDocument(piUser, {
      entityType: "approved_project",
      entityId: approvedProject.id,
      documentKind: "LEGAL_REFERENCE",
      title: "Căn cứ pháp lý thực hiện đề tài",
      documentNumber: "05/2026/TT-BKHCN",
      issuingAuthority: "Bộ KH&CN",
      issuedDate: "2026-05-01",
      scientificDocumentId: activeRepoDoc.id
    });
    assert.equal(linkedRepo.sourceMode, "SCIENTIFIC_DOCUMENT");
    assert.equal(linkedRepo.entityCode, "DT-2026-201");
    assert.equal(linkedRepo.entityLink, `/projects/${approvedProject.id}`);
    assert.equal(linkedRepo.scientificDocument.id, activeRepoDoc.id);

    // 2. Direct upload via RelatedDocumentsController (multipart) on approved_project and scientific_conference
    const projFile = pdfFile("qd-giao-nhiem-vu.pdf", "proj-decision");
    const createdProjRes = await relatedDocumentsController.create(
      { currentUser: officerA },
      {
        entityType: "approved_project",
        entityId: approvedProject.id,
        documentKind: "DECISION",
        title: "Quyết định giao nhiệm vụ",
        documentNumber: "1280/QĐ-HVQY",
        issuingAuthority: "Học viện Quân y",
        issuedDate: "2026-06-01"
      },
      projFile
    );
    assert.equal(createdProjRes.document.sourceMode, "UPLOADED_FILE");
    assert.ok(createdProjRes.document.fileRecord?.id);
    assert.equal(createdProjRes.document.fileRecord.fileName, "qd-giao-nhiem-vu.pdf");

    const confFile = pdfFile("ke-hoach-btc.pdf", "conf-doc");
    const createdConfDoc = await relatedDocumentsService.createRelatedDocument(
      officerA,
      {
        entityType: "scientific_conference",
        entityId: conferenceOpen.id,
        documentKind: "PLAN",
        title: "Kế hoạch tổ chức Hội nghị Tim mạch",
        documentNumber: "KH-HN-2026"
      },
      confFile
    );
    assert.equal(createdConfDoc.entityLink, `/conferences/${conferenceOpen.id}`);

    // Draft proposal: PI can create, member cannot; Submitted proposal: PI cannot, assigned officerA can
    const draftPropDoc = await relatedDocumentsService.createRelatedDocument(
      piUser,
      {
        entityType: "research_proposal",
        entityId: proposalDraft.id,
        documentKind: "OTHER",
        title: "Công văn giới thiệu đơn vị",
        scientificDocumentId: activeRepoDoc.id
      }
    );
    assert.equal(draftPropDoc.entityLink, `/proposals/${proposalDraft.id}`);

    await assert.rejects(
      () =>
        relatedDocumentsService.createRelatedDocument(piUser, {
          entityType: "research_proposal",
          entityId: proposalSubmitted.id,
          documentKind: "DECISION",
          title: "PI sửa sau khi nộp",
          scientificDocumentId: activeRepoDoc.id
        }),
      (e) => e.status === 403
    );

    const submittedPropDoc = await relatedDocumentsService.createRelatedDocument(officerA, {
      entityType: "research_proposal",
      entityId: proposalSubmitted.id,
      documentKind: "OFFICIAL_LETTER",
      title: "Công văn thẩm định đề xuất",
      scientificDocumentId: activeRepoDoc.id
    });
    assert.equal(submittedPropDoc.canEdit, true);

    // Closed project & completed conference block creation (403)
    await assert.rejects(
      () =>
        relatedDocumentsService.createRelatedDocument(piUser, {
          entityType: "approved_project",
          entityId: closedProject.id,
          documentKind: "REPORT",
          title: "Đề tài đã đóng",
          scientificDocumentId: activeRepoDoc.id
        }),
      (e) => e.status === 403
    );
    await assert.rejects(
      () =>
        relatedDocumentsService.createRelatedDocument(officerA, {
          entityType: "scientific_conference",
          entityId: conferenceCompleted.id,
          documentKind: "MINUTES",
          title: "Hội nghị đã đóng",
          scientificDocumentId: activeRepoDoc.id
        }),
      (e) => e.status === 403
    );

    // 3. MinIO cleanup & DB rollback when transaction fails after putObject + FileRecord insert
    const keysBefore = objectStore.size;
    const relatedCountBefore = await db.relatedDocument.count();
    const fileCountBefore = await db.fileRecord.count();
    const putKeys = [];
    const deletedKeys = [];
    const trackedStorage = {
      putObject: async (args) => {
        putKeys.push(args.objectKey);
        return storage.putObject(args);
      },
      getObject: storage.getObject,
      deleteObject: async (objectKey) => {
        deletedKeys.push(objectKey);
        return storage.deleteObject(objectKey);
      }
    };
    const failingTxPrisma = new Proxy(db, {
      get(target, key) {
        if (key === "$transaction") {
          return (work) =>
            db.$transaction(async (tx) => {
              const wrappedTx = new Proxy(tx, {
                get(txTarget, txKey) {
                  if (txKey === "relatedDocument") {
                    return new Proxy(tx.relatedDocument, {
                      get(rdTarget, rdKey) {
                        if (rdKey === "create") {
                          return async () => {
                            throw new Error("Simulated DB failure on relatedDocument.create");
                          };
                        }
                        return Reflect.get(rdTarget, rdKey);
                      }
                    });
                  }
                  return Reflect.get(txTarget, txKey);
                }
              });
              return work(wrappedTx);
            });
        }
        return Reflect.get(target, key);
      }
    });
    const rollbackService = new RelatedDocumentsService(failingTxPrisma, auditLog, trackedStorage, projectsService, proposalsService, {
      allowedExtensions: [".pdf"],
      maxFileSizeBytes: 5 * 1024 * 1024
    });
    await assert.rejects(
      () =>
        rollbackService.createRelatedDocument(
          officerA,
          {
            entityType: "scientific_conference",
            entityId: conferenceOpen.id,
            documentKind: "ANNOUNCEMENT",
            title: "Rollback test"
          },
          pdfFile("rollback.pdf", "rb")
        ),
      /Simulated DB failure/
    );
    assert.equal(putKeys.length, 1);
    assert.deepEqual(deletedKeys, putKeys);
    assert.equal(await db.relatedDocument.count(), relatedCountBefore);
    assert.equal(await db.fileRecord.count(), fileCountBefore);
    assert.equal(objectStore.size, keysBefore);

    // 3b. Direct upload to research_proposal does NOT pollute proposal.attachments or FilesService.listFiles, and delete soft-deletes dedicated FileRecord
    const proposalRelatedUpload = await relatedDocumentsService.createRelatedDocument(
      piUser,
      {
        entityType: "research_proposal",
        entityId: proposalDraft.id,
        documentKind: "OFFICIAL_LETTER",
        title: "Công văn đính kèm ngoài thuyết minh"
      },
      pdfFile("cong-van-de-xuat.pdf", "prop-rel")
    );
    const proposalView = await proposalsService.getProposal(piUser, proposalDraft.id);
    assert.equal(proposalView.attachments.some((a) => a.id === proposalRelatedUpload.fileRecord.id), false);
    const filesForProposal = await filesService.listFiles(piUser, {
      relatedEntityType: "research_proposal",
      relatedEntityId: proposalDraft.id
    });
    assert.equal(filesForProposal.some((f) => f.id === proposalRelatedUpload.fileRecord.id), false);
    await relatedDocumentsService.deleteRelatedDocument(piUser, proposalRelatedUpload.id);
    const cleanedFileRecord = await db.fileRecord.findUnique({ where: { id: proposalRelatedUpload.fileRecord.id } });
    assert.equal(cleanedFileRecord.status, "deleted");
    assert.ok(cleanedFileRecord.deletedAt);

    // 3c. Linking existing FileRecord pins it in FilesService (assertUnsubmittedFile), unpins after RelatedDocument delete
    const projEvidence = await filesService.uploadFile(piUser, {
      relatedEntityType: "approved_project",
      relatedEntityId: approvedProject.id,
      filePurpose: "PROJECT_EVIDENCE",
      fileName: "minh-chung.pdf",
      mimeType: "application/pdf",
      sizeBytes: 12,
      content: Buffer.from("%PDF-1.4 pin"),
      contextVersion: (await projectsService.getProject(piUser, approvedProject.id)).viewerAuthorization.contextVersion
    });
    const pinnedRelated = await relatedDocumentsService.createRelatedDocument(officerA, {
      entityType: "approved_project",
      entityId: approvedProject.id,
      documentKind: "REPORT",
      title: "Báo cáo gắn từ tệp dự án",
      fileRecordId: projEvidence.id
    });
    const latestProjectCtx = (await projectsService.getProject(piUser, approvedProject.id)).viewerAuthorization.contextVersion;
    await assert.rejects(
      () => filesService.updateFile(piUser, projEvidence.id, { description: "sửa khi đang ghim", contextVersion: latestProjectCtx }),
      (e) => e.status === 400 && e.response?.code === "EVIDENCE_PINNED"
    );
    await assert.rejects(
      () => filesService.deleteFile(piUser, projEvidence.id, latestProjectCtx),
      (e) => e.status === 400 && e.response?.code === "EVIDENCE_PINNED"
    );
    await relatedDocumentsService.deleteRelatedDocument(officerA, pinnedRelated.id);
    await filesService.deleteFile(piUser, projEvidence.id, latestProjectCtx);

    // 3d. Write operations reload current actor inside transaction (inactive user rejected even with stale actor object)
    await db.user.update({ where: { id: otherStaff.id }, data: { status: "disabled" } });
    await db.conferenceOfficer.updateMany({ where: { conferenceId: conferenceOpen.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await db.conferenceOfficer.create({ data: { conferenceId: conferenceOpen.id, userId: otherStaff.id, assignedById: headA.id } });
    await assert.rejects(
      () =>
        relatedDocumentsService.updateRelatedDocument(otherStaff, createdConfDoc.id, { title: "Disabled user attempt" }),
      (e) => e.status === 403 && e.response?.code === "ACCOUNT_INACTIVE"
    );
    await db.user.update({ where: { id: otherStaff.id }, data: { status: "active" } });
    await db.conferenceOfficer.updateMany({ where: { conferenceId: conferenceOpen.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await db.conferenceOfficer.create({ data: { conferenceId: conferenceOpen.id, userId: officerA.id, assignedById: headA.id } });

    // 4. Centralized list filtering & RBAC isolation
    const memberList = await relatedDocumentsService.listRelatedDocuments(memberUser, {});
    // memberUser is TOPIC_MEMBER on approvedProject, proposalDraft, proposalSubmitted (NOT on conferenceOpen)
    assert.equal(memberList.some((d) => d.id === createdProjRes.document.id), true);
    assert.equal(memberList.some((d) => d.id === draftPropDoc.id), true);
    assert.equal(memberList.some((d) => d.id === submittedPropDoc.id), true);
    assert.equal(memberList.some((d) => d.id === createdConfDoc.id), false);
    assert.equal(memberList.every((d) => d.canEdit === false && d.canDelete === false), true);

    const guestList = await relatedDocumentsService.listRelatedDocuments(guestSentUser, {});
    assert.deepEqual(
      guestList.map((d) => d.id),
      [createdConfDoc.id]
    );
    assert.equal(guestList[0].canEdit, false);
    assert.equal(guestList[0].canDelete, false);

    // Outsider, admin, student see nothing
    assert.deepEqual(await relatedDocumentsService.listRelatedDocuments(outsiderUser, {}), []);
    assert.deepEqual(await relatedDocumentsService.listRelatedDocuments(adminUser, {}), []);
    assert.deepEqual(await relatedDocumentsService.listRelatedDocuments(studentUser, {}), []);

    // Filters: entityType + documentKind + search
    const filtered = await relatedDocumentsController.list(
      { currentUser: officerA },
      queryRelatedDocumentsPipe.transform({ entityType: "approved_project", documentKind: "DECISION", search: "1280/QĐ" })
    );
    assert.equal(filtered.documents.length, 1);
    assert.equal(filtered.documents[0].id, createdProjRes.document.id);

    // 5. Download isolation: outsider gets 404; guest downloads conference doc; stream includes Content-Length
    await assert.rejects(() => relatedDocumentsService.downloadRelatedDocument(outsiderUser, createdConfDoc.id), (e) => e.status === 404);
    await assert.rejects(() => relatedDocumentsService.downloadRelatedDocument(outsiderUser, createdProjRes.document.id), (e) => e.status === 404);

    const dlHeaders = {};
    const dlChunks = [];
    const dlRes = new PassThrough();
    dlRes.setHeader = (k, v) => {
      dlHeaders[k] = v;
    };
    dlRes.on("data", (c) => dlChunks.push(c));
    await relatedDocumentsController.download({ currentUser: guestAcceptedUser }, createdConfDoc.id, dlRes);
    assert.equal(dlHeaders["Content-Length"], String(confFile.size));
    assert.deepEqual(Buffer.concat(dlChunks), confFile.buffer);

    // If linked ScientificDocument becomes INACTIVE later, non-manager download gets 404 and metadata hidden in view
    await scientificDocumentsService.updateDocument(officerA, activeRepoDoc.id, { status: "INACTIVE" });
    await assert.rejects(() => relatedDocumentsService.downloadRelatedDocument(memberUser, linkedRepo.id), (e) => e.status === 404);
    const hiddenView = await relatedDocumentsService.getRelatedDocument(memberUser, linkedRepo.id);
    assert.equal(hiddenView.scientificDocument, null);
    const mgrDownload = await relatedDocumentsService.downloadRelatedDocument(officerA, linkedRepo.id);
    assert.equal(mgrDownload.fileName, "thong-tu-05.pdf");

    // 6. PATCH & DELETE permissions: outsider -> 404, read-only member/guest -> 403, authorized writer -> 200
    await assert.rejects(() => relatedDocumentsService.updateRelatedDocument(outsiderUser, createdConfDoc.id, { title: "x" }), (e) => e.status === 404);
    await assert.rejects(() => relatedDocumentsService.deleteRelatedDocument(outsiderUser, createdConfDoc.id), (e) => e.status === 404);
    await assert.rejects(() => relatedDocumentsService.updateRelatedDocument(guestAcceptedUser, createdConfDoc.id, { title: "x" }), (e) => e.status === 403);
    await assert.rejects(() => relatedDocumentsService.deleteRelatedDocument(memberUser, createdProjRes.document.id), (e) => e.status === 403);

    const archived = await relatedDocumentsController.update(
      { currentUser: headA },
      createdConfDoc.id,
      updateRelatedDocumentPipe.transform({ title: "Kế hoạch đã điều chỉnh", documentNumber: null, status: "ARCHIVED" })
    );
    assert.equal(archived.document.title, "Kế hoạch đã điều chỉnh");
    assert.equal(archived.document.documentNumber, null);
    assert.equal(archived.document.status, "ARCHIVED");

    const archivedList = await relatedDocumentsService.listRelatedDocuments(headA, { status: "ARCHIVED" });
    assert.equal(archivedList.some((d) => d.id === createdConfDoc.id), true);

    const removed = await relatedDocumentsController.remove({ currentUser: officerA }, createdConfDoc.id);
    assert.equal(removed.success, true);
    await assert.rejects(() => relatedDocumentsService.getRelatedDocument(headA, createdConfDoc.id), (e) => e.status === 404);
    await assert.rejects(() => relatedDocumentsService.downloadRelatedDocument(headA, createdConfDoc.id), (e) => e.status === 404);

    const deleteAudit = await db.auditLog.findFirst({ where: { targetEntity: "related-document", targetEntityId: createdConfDoc.id, action: "delete-related-document" } });
    assert.ok(deleteAudit);

    // 7. Full HTTP route check through NestFactory(AppModule) verifying JSON + multipart POST /api/v1/related-documents
    const originalUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database.url;
    let app;
    try {
      app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
      await app.listen(0, "127.0.0.1");
      const base = `${await app.getUrl()}/api/v1`;
      assert.equal((await fetch(`${base}/related-documents`)).status, 401);

      const token = randomUUID();
      await db.session.create({
        data: {
          id: createHash("sha256").update(token).digest("hex"),
          userId: officerA.id,
          credentialVersion: 0,
          expiresAt: new Date(Date.now() + 60_000)
        }
      });
      const authHeaders = { Cookie: `rtms_session=${token}` };

      // Re-activate repo doc so officerA can link via JSON
      await scientificDocumentsService.updateDocument(officerA, activeRepoDoc.id, { status: "ACTIVE" });

      const jsonRes = await fetch(`${base}/related-documents`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType: "scientific_conference",
          entityId: conferenceOpen.id,
          documentKind: "ANNOUNCEMENT",
          title: "Thông báo số 1 (JSON)",
          scientificDocumentId: activeRepoDoc.id
        })
      });
      assert.equal(jsonRes.status, 201);
      const jsonBody = await jsonRes.json();
      assert.equal(jsonBody.document.sourceMode, "SCIENTIFIC_DOCUMENT");

      const form = new FormData();
      form.set("entityType", "approved_project");
      form.set("entityId", approvedProject.id);
      form.set("documentKind", "CONTRACT");
      form.set("title", "Hợp đồng triển khai (Multipart)");
      const missingFileRes = await fetch(`${base}/related-documents`, {
        method: "POST",
        headers: authHeaders,
        body: form
      });
      assert.equal(missingFileRes.status, 400);

      const listHttp = await fetch(`${base}/related-documents?entityType=scientific_conference&entityId=${conferenceOpen.id}`, {
        headers: authHeaders
      });
      assert.equal(listHttp.status, 200);
      const listHttpBody = await listHttp.json();
      assert.equal(listHttpBody.documents.some((d) => d.id === jsonBody.document.id), true);
    } finally {
      await app?.close();
      process.env.DATABASE_URL = originalUrl;
    }
  });
});
