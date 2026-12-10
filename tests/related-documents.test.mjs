import "dotenv/config";
import "reflect-metadata";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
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
          scientificDocumentId: "00000000-0000-0000-0000-a00000000001",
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
        documentNumber: "1280/QĐ-DOCMANS",
        issuingAuthority: "DocManS Research Institute",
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

const nodeRequire = createRequire(import.meta.url);
const jsxRuntime = nodeRequire("react/jsx-runtime");
const { renderToStaticMarkup } = nodeRequire("react-dom/server");

function transpileTs(relPath, jsx = false) {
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

function loadRelatedDocumentsApi(fetchCalls, responseQueue, { rejectWith = null } = {}) {
  const compiled = transpileTs("apps/web/src/lib/related-documents-api.ts");
  const context = {
    exports: {},
    Error,
    URLSearchParams,
    require(specifier) {
      if (specifier === "@/lib/csrf") {
        return {
          apiFetch: async (url, init) => {
            fetchCalls.push({ url, init });
            if (rejectWith) throw rejectWith;
            return responseQueue.shift() ?? { ok: true, json: async () => ({}) };
          }
        };
      }
      if (specifier === "@/lib/session") {
        return { getApiBaseUrl: () => "https://api.example.test/api/v1" };
      }
      throw new Error(`Unexpected import: ${specifier}`);
    }
  };
  vm.runInNewContext(compiled, context);
  return context.exports;
}

function loadMergedEnDict() {
  const loadDict = (relPath) => {
    const ctx = {
      exports: {},
      require(specifier) {
        if (specifier === "@/lib/institution") return { INSTITUTION_NAME: "DocManS Research Institute" };
        throw new Error(`Unexpected import in dict: ${specifier}`);
      }
    };
    vm.runInNewContext(transpileTs(relPath), ctx);
    return ctx.exports.EN;
  };
  const i18nEnCtx = {
    exports: {},
    require(specifier) {
      const map = {
        "@/lib/i18n-dict/research-proposals": "apps/web/src/lib/i18n-dict/research-proposals.ts",
        "@/lib/i18n-dict/admin": "apps/web/src/lib/i18n-dict/admin.ts",
        "@/lib/i18n-dict/projects": "apps/web/src/lib/i18n-dict/projects.ts",
        "@/lib/i18n-dict/researcher-profiles": "apps/web/src/lib/i18n-dict/researcher-profiles.ts",
        "@/lib/i18n-dict/conferences": "apps/web/src/lib/i18n-dict/conferences.ts",
        "@/lib/i18n-dict/dashboard-reports": "apps/web/src/lib/i18n-dict/dashboard-reports.ts",
        "@/lib/i18n-dict/misc": "apps/web/src/lib/i18n-dict/misc.ts"
      };
      if (map[specifier]) return { EN: loadDict(map[specifier]) };
      throw new Error(`Unexpected import in i18n-en: ${specifier}`);
    }
  };
  vm.runInNewContext(transpileTs("apps/web/src/lib/i18n-en.ts"), i18nEnCtx);
  return i18nEnCtx.exports.EN_TEXT;
}

function createHookRunner() {
  const states = [];
  const refs = [];
  const memos = [];
  const lastEffectDeps = [];
  const effectFns = [];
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
      effectFns[idx] = fn;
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
  const runPendingEffectsSync = () => {
    while (pendingEffects.length > 0) {
      const queue = pendingEffects;
      pendingEffects = [];
      for (const { idx, fn } of queue) {
        if (typeof effectCleanups[idx] === "function") effectCleanups[idx]();
        effectCleanups[idx] = fn();
      }
    }
  };
  const flush = async () => {
    for (let round = 0; round < 3; round += 1) {
      runPendingEffectsSync();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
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
  const remountEffects = () => {
    runPendingEffectsSync();
    unmount();
    pendingEffects = [];
    for (let idx = 0; idx < effectFns.length; idx += 1) {
      if (typeof effectFns[idx] === "function") {
        effectCleanups[idx] = effectFns[idx]();
      }
    }
  };
  return { reactStub, resetCursors, flush, unmount, remountEffects };
}

function findElements(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if ("type" in node && "props" in node) {
    if (predicate(node)) out.push(node);
    if (node.props?.children !== undefined) findElements(node.props.children, predicate, out);
    if (node.props?.action !== undefined) findElements(node.props.action, predicate, out);
  }
  return out;
}

function extractText(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (typeof node === "object" && "props" in node) return extractText(node.props?.children);
  return "";
}

function createRelatedSectionHarness({ props, apiMocks, sciDocsMock, confirmResult = true, lang = "vi", enDict = {} }) {
  const { reactStub, resetCursors, flush, unmount } = createHookRunner();
  const confirmCalls = [];
  const confirmOption = typeof confirmResult === "function" ? confirmResult : () => confirmResult;
  const base = (vi) => vi.split("|")[0];
  const t = (vi) => (lang === "en" ? enDict[vi] ?? enDict[base(vi)] ?? base(vi) : base(vi));
  const tf = (vi, vars) => t(vi).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
  const { jsx, jsxs } = jsxRuntime;
  const iconProxy = new Proxy({}, { get: (_, name) => (p) => jsx("svg", { "data-icon": String(name), ...p }) });

  const realApi = loadRelatedDocumentsApi([], []);
  let realtimeExports;
  let realtimeStatusExports;
  const loadHelper = (relPath, customRequire) => {
    const ctx = { exports: {}, Error, Date, require: customRequire };
    vm.runInNewContext(transpileTs(relPath, relPath.endsWith(".tsx")), ctx);
    return ctx.exports;
  };
  const context = {
    exports: {},
    Error,
    FormData,
    File,
    URL,
    URLSearchParams,
    Intl,
    Date,
    require(specifier) {
      if (specifier === "react") return reactStub;
      if (specifier === "react/jsx-runtime") return jsxRuntime;
      if (specifier === "lucide-react") return iconProxy;
      if (specifier === "@/components/documents/document-realtime-status") {
        if (!realtimeStatusExports) {
          realtimeStatusExports = loadHelper("apps/web/src/components/documents/document-realtime-status.tsx", (s) => {
            if (s === "react/jsx-runtime") return jsxRuntime;
            if (s === "@/lib/i18n") return { useI18n: () => ({ t, tf, lang }) };
            throw new Error(`Unexpected import in document-realtime-status: ${s}`);
          });
        }
        return realtimeStatusExports;
      }
      if (specifier === "@/lib/document-realtime") {
        if (!realtimeExports) {
          realtimeExports = loadHelper("apps/web/src/lib/document-realtime.ts", (s) => {
            if (s === "react") return reactStub;
            if (s === "@/lib/notifications-api") return { NOTIFICATIONS_CHANGED_EVENT: "notifications-changed" };
            if (s === "@/lib/session") return { getApiBaseUrl: () => "https://api.example.test/api/v1" };
            throw new Error(`Unexpected import in document-realtime: ${s}`);
          });
        }
        return realtimeExports;
      }
      if (specifier === "@/components/ui/confirm-dialog") {
        return {
          useConfirm: () => async (message, options) => {
            confirmCalls.push({ message, options });
            return confirmOption(message, options);
          }
        };
      }
      if (specifier === "@/components/ui/dialog") {
        return { Dialog: ({ label, children }) => jsx("dialog", { "aria-label": label, children }) };
      }
      if (specifier === "@/components/ui/empty-state") {
        return {
          EmptyState: ({ title, message }) =>
            jsxs("div", { className: "empty-state", children: [jsx("strong", { children: t(title) }), jsx("p", { children: t(message) })] })
        };
      }
      if (specifier === "@/components/ui/section-card") {
        return {
          SectionCard: ({ title, subtitle, action, children }) =>
            jsxs("section", { className: "section-card", children: [jsx("h2", { children: t(title) }), subtitle ? jsx("p", { children: t(subtitle) }) : null, action, children] })
        };
      }
      if (specifier === "@/lib/i18n") return { useI18n: () => ({ t, tf, lang }) };
      if (specifier === "@/lib/related-documents-api") {
        return {
          ...realApi,
          ...apiMocks
        };
      }
      if (specifier === "@/lib/scientific-documents-api") {
        return { listScientificDocuments: sciDocsMock ?? (async () => []) };
      }
      throw new Error(`Unexpected import: ${specifier}`);
    }
  };
  vm.runInNewContext(transpileTs("apps/web/src/components/documents/related-documents-section.tsx", true), context);
  const { RelatedDocumentsSection } = context.exports;

  const render = (nextProps = props) => {
    resetCursors();
    const tree = RelatedDocumentsSection(nextProps);
    return { tree, html: renderToStaticMarkup(tree) };
  };
  return { render, flush, unmount, confirmCalls };
}

describe("Story 20.2 related-documents-api client, RelatedDocumentsSection, and ProjectDetail/ConferenceDetail integration", () => {
  it("serializes filters, handles FormData vs JSON create, validates blank ids on update/delete, and maps 413/empty/non-JSON/AbortError", async () => {
    const fetchCalls = [];
    const responseQueue = [
      { ok: true, json: async () => ({ documents: [{ id: "rd-1" }] }) },
      { ok: true, json: async () => ({ documents: [{ id: "rd-2" }] }) },
      { ok: true, json: async () => ({ document: { id: "rd-file" } }) },
      { ok: true, json: async () => ({ document: { id: "rd-link" } }) },
      { ok: true, json: async () => ({ document: { id: "rd-patched" } }) },
      { ok: true, json: async () => ({ success: true, id: "rd-1" }) },
      { ok: false, status: 413, json: async () => ({ message: "File too large", statusCode: 413 }) },
      { ok: false, status: 400, json: async () => ({ message: ["Trường không hợp lệ", "Lỗi 2"] }) },
      { ok: false, status: 400, json: async () => ({ message: "" }) },
      { ok: false, status: 400, json: async () => ({ message: [] }) },
      { ok: false, status: 502, json: async () => { throw new SyntaxError("Unexpected token <"); } }
    ];
    const api = loadRelatedDocumentsApi(fetchCalls, responseQueue);

    assert.deepEqual(Object.keys(api.DOCUMENT_KIND_LABELS), [...api.DOCUMENT_KINDS]);
    assert.equal(api.DOCUMENT_KIND_LABELS.PLAN, "Kế hoạch");
    assert.equal(api.getRelatedDocumentDownloadUrl("rd/1"), "https://api.example.test/api/v1/related-documents/rd%2F1/download");

    const listAll = await api.listRelatedDocuments({ entityType: "ALL", documentKind: "ALL" });
    assert.equal(listAll.length, 1);
    assert.equal(fetchCalls[0].url, "https://api.example.test/api/v1/related-documents");

    await api.listRelatedDocuments({
      entityType: "approved_project",
      entityId: "proj-1",
      documentKind: "DECISION",
      search: " 1280 ",
      status: "ARCHIVED"
    });
    const parsed = new URL(fetchCalls[1].url);
    assert.equal(parsed.searchParams.get("entityType"), "approved_project");
    assert.equal(parsed.searchParams.get("entityId"), "proj-1");
    assert.equal(parsed.searchParams.get("documentKind"), "DECISION");
    assert.equal(parsed.searchParams.get("search"), "1280");
    assert.equal(parsed.searchParams.get("status"), "ARCHIVED");

    const fd = new FormData();
    fd.set("entityType", "approved_project");
    fd.set("entityId", "proj-1");
    fd.set("documentKind", "DECISION");
    fd.set("title", "Quyết định giao nhiệm vụ");
    const createdFile = await api.createRelatedDocumentFromFile(fd);
    assert.equal(createdFile.document.id, "rd-file");
    assert.equal(fetchCalls[2].init.method, "POST");
    assert.equal(fetchCalls[2].init.body, fd);
    assert.equal(fetchCalls[2].init.headers, undefined);

    const createdLink = await api.createRelatedDocumentFromLink({
      entityType: "scientific_conference",
      entityId: "conf-1",
      documentKind: "PLAN",
      title: "Kế hoạch hội nghị",
      scientificDocumentId: "sd-1"
    });
    assert.equal(createdLink.document.id, "rd-link");
    assert.equal(fetchCalls[3].init.method, "POST");
    assert.equal(fetchCalls[3].init.headers["Content-Type"], "application/json");
    assert.equal(JSON.parse(fetchCalls[3].init.body).scientificDocumentId, "sd-1");

    const updated = await api.updateRelatedDocument("rd/1", { title: "Mới", documentNumber: null, status: "ARCHIVED" });
    assert.equal(updated.document.id, "rd-patched");
    assert.equal(fetchCalls[4].url, "https://api.example.test/api/v1/related-documents/rd%2F1");
    assert.equal(fetchCalls[4].init.method, "PATCH");

    const removed = await api.deleteRelatedDocument("rd/1");
    assert.equal(removed.success, true);
    assert.equal(fetchCalls[5].init.method, "DELETE");

    const callsBeforeBlank = fetchCalls.length;
    await assert.rejects(() => api.updateRelatedDocument("  ", { title: "x" }), /Không tìm thấy văn bản liên quan\./);
    await assert.rejects(() => api.deleteRelatedDocument("  "), /Không tìm thấy văn bản liên quan\./);
    assert.equal(fetchCalls.length, callsBeforeBlank);

    await assert.rejects(() => api.createRelatedDocumentFromFile(fd), /Tệp vượt quá dung lượng cho phép\./);
    await assert.rejects(() => api.listRelatedDocuments(), /Trường không hợp lệ/);
    await assert.rejects(() => api.listRelatedDocuments(), /Không thể tải danh sách văn bản liên quan\./);
    await assert.rejects(() => api.updateRelatedDocument("rd-1", { title: "x" }), /Không thể cập nhật văn bản liên quan\./);
    await assert.rejects(() => api.deleteRelatedDocument("rd-1"), /Không thể xóa văn bản liên quan\./);

    const netApi = loadRelatedDocumentsApi([], [], { rejectWith: new Error("ECONNREFUSED") });
    await assert.rejects(() => netApi.listRelatedDocuments(), /Không kết nối được tới máy chủ/);

    const abortErr = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    const abortApi = loadRelatedDocumentsApi([], [], { rejectWith: abortErr });
    await assert.rejects(() => abortApi.listRelatedDocuments(), (err) => err === abortErr);
  });

  it("renders EN labels without dict collisions, handles status tabs, upload/link/edit/delete edge cases, errors, and race guards", async () => {
    const enDict = loadMergedEnDict();
    assert.equal(enDict["Đang áp dụng"], "Enforced");
    assert.equal(enDict["Đang áp dụng|relatedDoc"], "Active");

    const listQueries = [];
    const fileCreates = [];
    const linkCreates = [];
    const updates = [];
    const deletes = [];
    const docs = [
      {
        id: "rd-plan",
        entityType: "approved_project",
        entityId: "proj-1",
        entityCode: "DT-01",
        entityTitle: "Đề tài 1",
        entityLink: "/projects/proj-1",
        documentKind: "PLAN",
        title: "Kế hoạch | 2026",
        documentNumber: "01/KH",
        issuingAuthority: "DocManS Research Institute",
        issuedDate: "2026-06-01T00:00:00.000Z",
        note: null,
        status: "ACTIVE",
        sourceMode: "SCIENTIFIC_DOCUMENT",
        scientificDocument: {
          id: "sd-1",
          documentNumber: "01/KH-DOCMANS",
          title: "Kế hoạch tổng thể",
          category: "PLAN",
          status: "ACTIVE",
          fileName: "kh.pdf",
          fileSize: 2048,
          mimeType: "application/pdf"
        },
        fileRecord: null,
        canEdit: false,
        canDelete: false,
        createdBy: { id: "u-1", displayName: "A" },
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-01T00:00:00.000Z"
      },
      {
        id: "rd-hidden",
        entityType: "approved_project",
        entityId: "proj-1",
        entityCode: "DT-01",
        entityTitle: "Đề tài 1",
        entityLink: "/projects/proj-1",
        documentKind: "REPORT",
        title: "Báo cáo hết hiệu lực",
        documentNumber: null,
        issuingAuthority: null,
        issuedDate: null,
        note: null,
        status: "ACTIVE",
        sourceMode: "SCIENTIFIC_DOCUMENT",
        scientificDocument: null,
        fileRecord: null,
        canEdit: false,
        canDelete: false,
        createdBy: { id: "u-1", displayName: "A" },
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-01T00:00:00.000Z"
      },
      {
        id: "rd-uploaded",
        entityType: "approved_project",
        entityId: "proj-1",
        entityCode: "DT-01",
        entityTitle: "Đề tài 1",
        entityLink: "/projects/proj-1",
        documentKind: "DECISION",
        title: "Quyết định riêng",
        documentNumber: "1280/QĐ",
        issuingAuthority: "DocManS Research Institute",
        issuedDate: "2026-06-02T00:00:00.000Z",
        note: "Tệp nội bộ",
        status: "ACTIVE",
        sourceMode: "UPLOADED_FILE",
        scientificDocument: null,
        fileRecord: {
          id: "fr-1",
          fileName: "qd-rieng.docx",
          fileSize: 1536,
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        },
        canEdit: false,
        canDelete: false,
        createdBy: { id: "u-1", displayName: "A" },
        createdAt: "2026-06-02T00:00:00.000Z",
        updatedAt: "2026-06-02T00:00:00.000Z"
      },
      {
        id: "rd-mgr-inactive",
        entityType: "approved_project",
        entityId: "proj-1",
        entityCode: "DT-01",
        entityTitle: "Đề tài 1",
        entityLink: "/projects/proj-1",
        documentKind: "LEGAL_REFERENCE",
        title: "Văn bản kho ngừng hiệu lực",
        documentNumber: "99/QĐ-CŨ",
        issuingAuthority: null,
        issuedDate: null,
        note: null,
        status: "ACTIVE",
        sourceMode: "SCIENTIFIC_DOCUMENT",
        scientificDocument: {
          id: "sd-inactive",
          documentNumber: "99/QĐ-CŨ",
          title: "Quyết định cũ",
          category: "LAW_REGULATION",
          status: "INACTIVE",
          fileName: "cu.pdf",
          fileSize: 512,
          mimeType: "application/pdf"
        },
        fileRecord: null,
        canEdit: false,
        canDelete: false,
        createdBy: { id: "u-1", displayName: "A" },
        createdAt: "2026-06-03T00:00:00.000Z",
        updatedAt: "2026-06-03T00:00:00.000Z"
      }
    ];

    // 1. Read-only EN render + UPLOADED_FILE + INACTIVE SCIENTIFIC_DOCUMENT + ARCHIVED tab + blank entityId + entity change while ARCHIVED
    const archivedDoc = { ...docs[2], id: "rd-arch", status: "ARCHIVED", title: "Quyết định lưu trữ" };
    let archivedShouldBeEmpty = false;
    const roHarness = createRelatedSectionHarness({
      props: { entityType: "approved_project", entityId: "proj-1", canCreate: false },
      lang: "en",
      enDict,
      apiMocks: {
        listRelatedDocuments: async (q) => {
          listQueries.push({ ...q });
          if (q.status === "ARCHIVED") return archivedShouldBeEmpty ? [] : [archivedDoc];
          return docs;
        }
      }
    });
    roHarness.render();
    await roHarness.flush();
    let roView = roHarness.render();
    assert.deepEqual(listQueries[0], { entityType: "approved_project", entityId: "proj-1", status: "ACTIVE" });
    assert.match(roView.html, /<th>No\.<\/th>/);
    assert.match(roView.html, />Active</);
    assert.match(roView.html, />Plan</);
    assert.doesNotMatch(roView.html, />Planned</);
    assert.match(roView.html, />Report</);
    assert.doesNotMatch(roView.html, />Reports</);
    assert.match(roView.html, /Document repository/);
    assert.match(roView.html, /Uploaded file/);
    assert.match(roView.html, /WORD/);
    assert.match(roView.html, /Repository: expired/);
    assert.match(roView.html, /\/api\/v1\/related-documents\/rd-plan\/download/);
    assert.match(roView.html, /\/api\/v1\/related-documents\/rd-uploaded\/download/);
    assert.doesNotMatch(roView.html, /\/api\/v1\/related-documents\/rd-hidden\/download/);
    assert.match(roView.html, /The source document is no longer active or has been removed\./);
    assert.doesNotMatch(roView.html, /Add related document/);

    // Switch to ARCHIVED tab: fetches ARCHIVED and renders archived badge
    findElements(roView.tree, (el) => el.type === "button" && extractText(el).trim() === "Archived")[0].props.onClick();
    roHarness.render();
    await roHarness.flush();
    roView = roHarness.render();
    assert.deepEqual(listQueries.at(-1), { entityType: "approved_project", entityId: "proj-1", status: "ARCHIVED" });
    assert.match(roView.html, /Quyết định lưu trữ/);
    assert.match(roView.html, />Archived</);

    // Changing entityId while on ARCHIVED must reset to ACTIVE and fetch ACTIVE ONCE (no extra ARCHIVED call)
    const countBeforeEntitySwap = listQueries.length;
    roHarness.render({ entityType: "approved_project", entityId: "proj-2", canCreate: false });
    await roHarness.flush();
    roView = roHarness.render({ entityType: "approved_project", entityId: "proj-2", canCreate: false });
    await roHarness.flush();
    roView = roHarness.render({ entityType: "approved_project", entityId: "proj-2", canCreate: false });
    assert.deepEqual(listQueries.slice(countBeforeEntitySwap), [
      { entityType: "approved_project", entityId: "proj-2", status: "ACTIVE" }
    ]);

    // Blank entityId skips listRelatedDocuments completely
    const countBeforeBlankEntity = listQueries.length;
    roHarness.render({ entityType: "approved_project", entityId: "   ", canCreate: false });
    await roHarness.flush();
    roView = roHarness.render({ entityType: "approved_project", entityId: "   ", canCreate: false });
    assert.equal(listQueries.length, countBeforeBlankEntity);
    assert.match(roView.html, /No related documents yet/);

    // Archived empty state message check
    archivedShouldBeEmpty = true;
    roHarness.render({ entityType: "approved_project", entityId: "proj-1", canCreate: false });
    await roHarness.flush();
    roView = roHarness.render({ entityType: "approved_project", entityId: "proj-1", canCreate: false });
    findElements(roView.tree, (el) => el.type === "button" && extractText(el).trim() === "Archived")[0].props.onClick();
    roHarness.render({ entityType: "approved_project", entityId: "proj-1", canCreate: false });
    await roHarness.flush();
    roView = roHarness.render({ entityType: "approved_project", entityId: "proj-1", canCreate: false });
    assert.match(roView.html, /No archived documents found\./);

    // 2. Writable flow + mid-flight modal close + library search/mapping/reset + error/retry + in-flight delete tab switch
    const rwListQueries = [];
    let shouldFailList = true;
    let shouldFailLibrary = true;
    let holdNextLibrary = false;
    let resolvePendingLibrary;
    let libraryCallCount = 0;
    let resolvePendingDelete;
    let confirmNextDelete = true;
    const mutableDocs = [
      { ...docs[0], canEdit: true, canDelete: true },
      { ...docs[2], canEdit: true, canDelete: true }
    ];
    const rwHarness = createRelatedSectionHarness({
      props: { entityType: "scientific_conference", entityId: "conf-1", canCreate: true },
      confirmResult: () => confirmNextDelete,
      apiMocks: {
        listRelatedDocuments: async (q) => {
          rwListQueries.push({ ...q });
          if (shouldFailList) throw new Error("Lỗi tải danh sách văn bản");
          return q.status === "ARCHIVED" ? [archivedDoc] : [...mutableDocs];
        },
        createRelatedDocumentFromFile: async (fd) => {
          fileCreates.push(fd);
          if (fd.get("title") === "FAIL_CREATE") throw new Error("Lỗi lưu từ máy chủ");
          return { document: { id: "rd-new-file" } };
        },
        createRelatedDocumentFromLink: async (payload) => {
          linkCreates.push(payload);
          return { document: { id: "rd-new-link" } };
        },
        updateRelatedDocument: async (id, payload) => {
          updates.push({ id, payload });
          return { document: { id } };
        },
        deleteRelatedDocument: async (id) => {
          deletes.push(id);
          if (id === "rd-uploaded") {
            return new Promise((resolve) => {
              resolvePendingDelete = () => resolve({ success: true, id });
            });
          }
          if (id === "rd-fail-del") throw new Error("Không xóa được mục này");
          return { success: true, id };
        }
      },
      sciDocsMock: async () => {
        libraryCallCount += 1;
        if (holdNextLibrary) {
          holdNextLibrary = false;
          return new Promise((resolve) => {
            resolvePendingLibrary = () =>
              resolve([
                {
                  id: "sd-plan-2026",
                  documentNumber: "10/KH-DOCMANS",
                  title: "Kế hoạch tổ chức HN 2026",
                  category: "PLAN",
                  issuingAuthority: "Phòng KHQS",
                  issuedDate: "2026-04-15T00:00:00.000Z",
                  status: "ACTIVE",
                  fileName: "kh2026.pdf",
                  fileSize: 4096
                }
              ]);
          });
        }
        if (shouldFailLibrary) throw new Error("Lỗi nạp kho văn bản");
        return [
          {
            id: "sd-plan-2026",
            documentNumber: "10/KH-DOCMANS",
            title: "Kế hoạch tổ chức HN 2026",
            category: "PLAN",
            issuingAuthority: "Phòng KHQS",
            issuedDate: "2026-04-15T00:00:00.000Z",
            status: "ACTIVE",
            fileName: "kh2026.pdf",
            fileSize: 4096
          },
          {
            id: "sd-law-2026",
            documentNumber: "05/2026/TT-BKHCN",
            title: "Thông tư quản lý KH&CN",
            category: "LAW_REGULATION",
            issuingAuthority: "Bộ KH&CN",
            issuedDate: "2026-02-10T00:00:00.000Z",
            status: "ACTIVE",
            fileName: "tt05.pdf",
            fileSize: 2048
          },
          {
            id: "sd-guide-2026",
            documentNumber: "HD-01",
            title: "Hướng dẫn quy trình",
            category: "GUIDELINE",
            issuingAuthority: "Ban QLKH",
            issuedDate: "2026-03-01T00:00:00.000Z",
            status: "ACTIVE",
            fileName: "hd01.pdf",
            fileSize: 1024
          }
        ];
      }
    });

    // Initial list error -> Retry button clears error and recovers
    rwHarness.render();
    await rwHarness.flush();
    let view = rwHarness.render();
    assert.match(view.html, /Lỗi tải danh sách văn bản/);
    shouldFailList = false;
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Thử lại")[0].props.onClick();
    await rwHarness.flush();
    view = rwHarness.render();
    assert.doesNotMatch(view.html, /Lỗi tải danh sách văn bản/);

    // Toggling canCreate=false then back to true must NOT reload table, and closes an open create modal
    const queriesBeforeCanCreateFlip = rwListQueries.length;
    findElements(view.tree, (el) => el.type === "button" && extractText(el).includes("Thêm văn bản liên quan"))[0].props.onClick();
    view = rwHarness.render();
    assert.match(view.html, /<dialog /);
    rwHarness.render({ entityType: "scientific_conference", entityId: "conf-1", canCreate: false });
    await rwHarness.flush();
    view = rwHarness.render({ entityType: "scientific_conference", entityId: "conf-1", canCreate: false });
    assert.doesNotMatch(view.html, /<dialog /);
    rwHarness.render({ entityType: "scientific_conference", entityId: "conf-1", canCreate: true });
    await rwHarness.flush();
    assert.equal(rwListQueries.length, queriesBeforeCanCreateFlip);
    view = rwHarness.render({ entityType: "scientific_conference", entityId: "conf-1", canCreate: true });

    // Open Add modal while library fetch is pending, close mid-flight, let it resolve -> reopening must retry/fetch cleanly (not stuck loading)
    holdNextLibrary = true;
    findElements(view.tree, (el) => el.type === "button" && extractText(el).includes("Thêm văn bản liên quan"))[0].props.onClick();
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Đóng")[0].props.onClick();
    resolvePendingLibrary();
    await rwHarness.flush();
    view = rwHarness.render();

    // Reopen Add modal -> switch to library (fails) -> Retry -> succeeds
    const callsBeforeRetryFlow = libraryCallCount;
    findElements(view.tree, (el) => el.type === "button" && extractText(el).includes("Thêm văn bản liên quan"))[0].props.onClick();
    await rwHarness.flush();
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "button" && extractText(el).includes("Gắn văn bản từ kho chung"))[0].props.onClick();
    await rwHarness.flush();
    view = rwHarness.render();
    assert.match(view.html, /Lỗi nạp kho văn bản/);
    shouldFailLibrary = false;
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Thử lại")[0].props.onClick();
    await rwHarness.flush();
    view = rwHarness.render();
    assert.equal(libraryCallCount, callsBeforeRetryFlow + 3);

    // Search filter + empty match hint
    findElements(view.tree, (el) => el.type === "input" && el.props?.type === "search")[0].props.onChange({ target: { value: "khong-ton-tai" } });
    view = rwHarness.render();
    assert.match(view.html, /Không có văn bản nào trong kho khớp từ khóa\./);
    findElements(view.tree, (el) => el.type === "input" && el.props?.type === "search")[0].props.onChange({ target: { value: "" } });
    view = rwHarness.render();

    // Category mapping: PLAN -> PLAN; GUIDELINE resets to DECISION; LAW_REGULATION -> LEGAL_REFERENCE; "" clears auto-fill; manual title/kind preserved
    const libSelect = () => findElements(view.tree, (el) => el.type === "select" && el.props?.name === "scientificDocumentId")[0];
    const kindSelect = () => findElements(view.tree, (el) => el.type === "select" && el.props?.name === "documentKind")[0];
    const titleInput = () => findElements(view.tree, (el) => el.type === "input" && el.props?.name === "title")[0];

    libSelect().props.onChange({ target: { value: "sd-plan-2026" } });
    view = rwHarness.render();
    assert.equal(kindSelect().props.value, "PLAN");
    assert.equal(titleInput().props.value, "Kế hoạch tổ chức HN 2026");

    libSelect().props.onChange({ target: { value: "sd-guide-2026" } });
    view = rwHarness.render();
    assert.equal(kindSelect().props.value, "DECISION");
    assert.equal(titleInput().props.value, "Hướng dẫn quy trình");

    libSelect().props.onChange({ target: { value: "sd-law-2026" } });
    view = rwHarness.render();
    assert.equal(kindSelect().props.value, "LEGAL_REFERENCE");
    assert.equal(titleInput().props.value, "Thông tư quản lý KH&CN");

    // Reset to "" clears auto-filled title & resets kind to DECISION
    libSelect().props.onChange({ target: { value: "" } });
    view = rwHarness.render();
    assert.equal(kindSelect().props.value, "DECISION");
    assert.equal(titleInput().props.value, "");

    // Manual edit of title & kind is preserved across library selections
    kindSelect().props.onChange({ target: { value: "REPORT" } });
    titleInput().props.onChange({ target: { value: "Tiêu đề tự nhập" } });
    view = rwHarness.render();
    libSelect().props.onChange({ target: { value: "sd-plan-2026" } });
    view = rwHarness.render();
    assert.equal(kindSelect().props.value, "REPORT");
    assert.equal(titleInput().props.value, "Tiêu đề tự nhập");
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Đóng")[0].props.onClick();
    view = rwHarness.render();

    // Switch to ARCHIVED tab, then create via upload -> forces tab back to ACTIVE and fetches ACTIVE
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Đã lưu trữ")[0].props.onClick();
    view = rwHarness.render();
    await rwHarness.flush();
    view = rwHarness.render();

    findElements(view.tree, (el) => el.type === "button" && extractText(el).includes("Thêm văn bản liên quan"))[0].props.onClick();
    await rwHarness.flush();
    view = rwHarness.render();

    // Server error during submit displays inline formError
    titleInput().props.onChange({ target: { value: "FAIL_CREATE" } });
    findElements(view.tree, (el) => el.type === "input" && el.props?.name === "file")[0].props.onChange({
      currentTarget: { files: [new File([Buffer.from("%PDF-1.4 ok")], "err.pdf", { type: "application/pdf" })] }
    });
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "form")[0].props.onSubmit({ preventDefault() {} });
    await rwHarness.flush();
    view = rwHarness.render();
    assert.match(view.html, /Lỗi lưu từ máy chủ/);

    // Valid upload from ARCHIVED tab -> switches back to ACTIVE and refreshes ACTIVE
    titleInput().props.onChange({ target: { value: "Quyết định BTC" } });
    findElements(view.tree, (el) => el.type === "input" && el.props?.name === "file")[0].props.onChange({
      currentTarget: { files: [new File([Buffer.from("%PDF-1.4 ok")], "qd-btc.pdf", { type: "application/pdf" })] }
    });
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "form")[0].props.onSubmit({ preventDefault() {} });
    await rwHarness.flush();
    view = rwHarness.render();
    await rwHarness.flush();
    view = rwHarness.render();
    assert.equal(fileCreates.length, 2);
    assert.equal(fileCreates[1].get("entityType"), "scientific_conference");
    assert.equal(fileCreates[1].get("entityId"), "conf-1");
    assert.equal(fileCreates[1].get("title"), "Quyết định BTC");
    assert.equal(fileCreates[1].get("file").name, "qd-btc.pdf");
    assert.deepEqual(rwListQueries.at(-1), { entityType: "scientific_conference", entityId: "conf-1", status: "ACTIVE" });

    // Create via library mode -> sends JSON payload
    findElements(view.tree, (el) => el.type === "button" && extractText(el).includes("Thêm văn bản liên quan"))[0].props.onClick();
    await rwHarness.flush();
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "button" && extractText(el).includes("Gắn văn bản từ kho chung"))[0].props.onClick();
    view = rwHarness.render();
    libSelect().props.onChange({ target: { value: "sd-plan-2026" } });
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "form")[0].props.onSubmit({ preventDefault() {} });
    await rwHarness.flush();
    assert.equal(linkCreates.length, 1);
    assert.deepEqual({ ...linkCreates[0] }, {
      entityType: "scientific_conference",
      entityId: "conf-1",
      documentKind: "PLAN",
      title: "Kế hoạch tổ chức HN 2026",
      scientificDocumentId: "sd-plan-2026",
      documentNumber: "10/KH-DOCMANS",
      issuingAuthority: "Phòng KHQS",
      issuedDate: "2026-04-15"
    });

    // Edit UPLOADED_FILE row -> displays fileRecord.fileName in modal, clears documentNumber & sets ARCHIVED
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Chỉnh sửa Quyết định riêng")[0].props.onClick();
    view = rwHarness.render();
    assert.match(view.html, /qd-rieng\.docx/);
    findElements(view.tree, (el) => el.type === "input" && el.props?.name === "documentNumber")[0].props.onChange({ target: { value: "" } });
    findElements(view.tree, (el) => el.type === "select" && el.props?.name === "status")[0].props.onChange({ target: { value: "ARCHIVED" } });
    mutableDocs.push({ ...docs[0], id: "rd-fail-del", title: "Mục xóa lỗi", canEdit: false, canDelete: true });
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "form")[0].props.onSubmit({ preventDefault() {} });
    await rwHarness.flush();
    assert.equal(updates.length, 1);
    assert.equal(updates[0].id, "rd-uploaded");
    assert.equal(updates[0].payload.documentNumber, null);
    assert.equal(updates[0].payload.status, "ARCHIVED");

    // Delete error displays pageError banner
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Xóa Mục xóa lỗi")[0].props.onClick();
    await rwHarness.flush();
    view = rwHarness.render();
    assert.match(view.html, /Không xóa được mục này/);
    mutableDocs.pop();

    // Delete with confirmResult: false -> does not call deleteRelatedDocument
    view = rwHarness.render();
    confirmNextDelete = false;
    const deletesBeforeCancel = deletes.length;
    findElements(view.tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Xóa Kế hoạch | 2026")[0].props.onClick();
    await rwHarness.flush();
    assert.equal(deletes.length, deletesBeforeCancel);

    // Delete with confirmResult: true -> confirm prompt sanitizes "|" -> " / "
    confirmNextDelete = true;
    findElements(view.tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Xóa Kế hoạch | 2026")[0].props.onClick();
    await rwHarness.flush();
    assert.doesNotMatch(rwHarness.confirmCalls.at(-1).message, /\|/);
    assert.match(rwHarness.confirmCalls.at(-1).message, /01\/KH - Kế hoạch \/ 2026/);
    assert.deepEqual(deletes, ["rd-fail-del", "rd-plan"]);

    // Switch status tab to ARCHIVED while deleteRelatedDocument("rd-uploaded") is in flight -> post-delete refresh fetches ARCHIVED (not stale ACTIVE)
    view = rwHarness.render();
    findElements(view.tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Xóa Quyết định riêng")[0].props.onClick();
    await Promise.resolve();
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Đã lưu trữ")[0].props.onClick();
    view = rwHarness.render();
    await rwHarness.flush();
    resolvePendingDelete();
    await rwHarness.flush();
    assert.deepEqual(rwListQueries.at(-1), { entityType: "scientific_conference", entityId: "conf-1", status: "ARCHIVED" });

    // refresh() error clears stale green message banner
    shouldFailList = true;
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Đang áp dụng")[0].props.onClick();
    view = rwHarness.render();
    await rwHarness.flush();
    view = rwHarness.render();
    assert.match(view.html, /Lỗi tải danh sách văn bản/);
    assert.doesNotMatch(view.html, /Đã xóa văn bản liên quan\./);

    rwHarness.unmount();
  });

  it("integrates RelatedDocumentsSection into ProjectDetail and ConferenceDetail with accurate canCreate permissions", async () => {
    const capturedProjectSectionProps = [];
    const capturedConferenceSectionProps = [];
    const { jsx, jsxs } = jsxRuntime;

    const renderProjectDetail = async (projectRecord) => {
      const { reactStub, resetCursors, flush } = createHookRunner();
      const context = {
        exports: {},
        Error,
        Intl,
        Date,
        require(specifier) {
          if (specifier === "react") return reactStub;
          if (specifier === "react/jsx-runtime") return jsxRuntime;
          if (specifier === "next/link") {
            const LinkStub = ({ href, children }) => jsx("a", { href, children });
            return { __esModule: true, default: LinkStub };
          }
          if (specifier === "@/components/approvals/routing-status") return { RoutingStatus: () => null };
          if (specifier === "@/components/projects/project-funding-section") return { ProjectFundingSection: () => null };
          if (specifier === "@/components/projects/project-plan-section") return { ProjectPlanSection: () => null };
          if (specifier === "@/components/documents/related-documents-section") {
            return {
              RelatedDocumentsSection: (p) => {
                capturedProjectSectionProps.push(p);
                return jsx("div", { "data-testid": "related-docs-project" });
              }
            };
          }
          if (specifier === "@/components/ui/section-card") {
            return { SectionCard: ({ title, children }) => jsxs("section", { children: [jsx("h2", { children: title }), children] }) };
          }
          if (specifier === "@/lib/i18n") return { useI18n: () => ({ t: (s) => s, tf: (s) => s }) };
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
              canItem: () => false,
              canProject: (proj, action) => proj.viewerAuthorization.allowedActions.includes(action),
              getProject: async () => projectRecord,
              listProjectFiles: async () => [],
              projectAction: async () => ({}),
              projectCapability: (proj) => proj.viewerAuthorization,
              projectDenial: () => "",
              projectFileUrl: (id) => id,
              projectOfficerCandidates: async () => [],
              uploadProjectFile: async () => ({ id: "f1", fileName: "f1" })
            };
          }
          if (specifier === "@/lib/irb-council-api") {
            return { IRB_COUNCIL_STATUS_LABELS: {}, IRB_RECOMMENDATION_LABELS: {} };
          }
          throw new Error(`Unexpected import in ProjectDetail: ${specifier}`);
        }
      };
      vm.runInNewContext(transpileTs("apps/web/src/components/projects/project-detail.tsx", true), context);
      const { ProjectDetail } = context.exports;
      resetCursors();
      renderToStaticMarkup(ProjectDetail({ id: projectRecord.id }));
      await flush();
      resetCursors();
      renderToStaticMarkup(ProjectDetail({ id: projectRecord.id }));
    };

    const baseProject = {
      id: "proj-1",
      proposalId: "prop-1",
      title: "Đề tài 1",
      status: "preparing",
      startDate: null,
      endDate: null,
      scope: {},
      plan: null,
      members: [],
      milestones: [],
      checkpoints: [],
      reports: [],
      requests: [],
      history: [],
      overdue: false,
      approaching: false,
      nearestDeadline: null
    };

    // TOPIC_PI in preparing -> canCreate=true
    await renderProjectDetail({
      ...baseProject,
      viewerAuthorization: {
        schemaVersion: "v1",
        contextVersion: { domain: "approved-project", recordId: "proj-1" },
        viewerRelationships: [{ type: "TOPIC_PI", status: "ACTIVE" }],
        allowedActions: ["project.read"]
      }
    });
    // TOPIC_MEMBER with project.evidence.contribute -> canCreate=false (backend denies non-PI member)
    await renderProjectDetail({
      ...baseProject,
      status: "executing",
      viewerAuthorization: {
        schemaVersion: "v1",
        contextVersion: { domain: "approved-project", recordId: "proj-1" },
        viewerRelationships: [{ type: "TOPIC_MEMBER", status: "ACTIVE" }],
        allowedActions: ["project.read", "project.evidence.contribute"]
      }
    });
    // Assigned officer CV (project.report.review) -> canCreate=true
    await renderProjectDetail({
      ...baseProject,
      status: "executing",
      viewerAuthorization: {
        schemaVersion: "v1",
        contextVersion: { domain: "approved-project", recordId: "proj-1" },
        viewerRelationships: [{ type: "PROJECT_MANAGEMENT_OFFICER", status: "ACTIVE" }],
        allowedActions: ["project.read", "project.report.review"]
      }
    });
    // Closed project even for TOPIC_PI -> canCreate=false
    await renderProjectDetail({
      ...baseProject,
      status: "closed",
      viewerAuthorization: {
        schemaVersion: "v1",
        contextVersion: { domain: "approved-project", recordId: "proj-1" },
        viewerRelationships: [{ type: "TOPIC_PI", status: "ACTIVE" }],
        allowedActions: ["project.read"]
      }
    });
    // RESEARCH_MANAGEMENT_HEAD with project.officer.assign -> open: true, closed: false
    await renderProjectDetail({
      ...baseProject,
      status: "executing",
      viewerAuthorization: {
        schemaVersion: "v1",
        contextVersion: { domain: "approved-project", recordId: "proj-1" },
        viewerRelationships: [],
        allowedActions: ["project.read", "project.officer.assign"]
      }
    });
    await renderProjectDetail({
      ...baseProject,
      status: "closed",
      viewerAuthorization: {
        schemaVersion: "v1",
        contextVersion: { domain: "approved-project", recordId: "proj-1" },
        viewerRelationships: [],
        allowedActions: ["project.read", "project.officer.assign"]
      }
    });
    // TOPIC_SECRETARY -> false; RESEARCH_OVERSIGHT_AUTHORITY -> false
    await renderProjectDetail({
      ...baseProject,
      status: "executing",
      viewerAuthorization: {
        schemaVersion: "v1",
        contextVersion: { domain: "approved-project", recordId: "proj-1" },
        viewerRelationships: [{ type: "TOPIC_SECRETARY", status: "ACTIVE" }],
        allowedActions: ["project.read", "project.evidence.contribute"]
      }
    });
    await renderProjectDetail({
      ...baseProject,
      status: "executing",
      viewerAuthorization: {
        schemaVersion: "v1",
        contextVersion: { domain: "approved-project", recordId: "proj-1" },
        viewerRelationships: [],
        allowedActions: ["project.read", "project.monitor"]
      }
    });

    assert.deepEqual(
      capturedProjectSectionProps.map((p) => ({ entityType: p.entityType, entityId: p.entityId, canCreate: p.canCreate })),
      [
        { entityType: "approved_project", entityId: "proj-1", canCreate: true },
        { entityType: "approved_project", entityId: "proj-1", canCreate: false },
        { entityType: "approved_project", entityId: "proj-1", canCreate: true },
        { entityType: "approved_project", entityId: "proj-1", canCreate: false },
        { entityType: "approved_project", entityId: "proj-1", canCreate: true },
        { entityType: "approved_project", entityId: "proj-1", canCreate: false },
        { entityType: "approved_project", entityId: "proj-1", canCreate: false },
        { entityType: "approved_project", entityId: "proj-1", canCreate: false }
      ]
    );

    const renderConferenceDetail = async (detailResponse) => {
      const { reactStub, resetCursors, flush } = createHookRunner();
      const context = {
        exports: {},
        Error,
        Intl,
        Date,
        require(specifier) {
          if (specifier === "react") return reactStub;
          if (specifier === "react/jsx-runtime") return jsxRuntime;
          if (specifier === "next/link") {
            const LinkStub = ({ href, children }) => jsx("a", { href, children });
            return { __esModule: true, default: LinkStub };
          }
          if (specifier === "@/components/ui/confirm-dialog") {
            return { useAskReason: () => async () => null, useConfirm: () => async () => false, useNotice: () => async () => {} };
          }
          if (specifier === "@/components/ui/section-card") {
            return { SectionCard: ({ title, children }) => jsxs("section", { children: [jsx("h2", { children: title }), children] }) };
          }
          if (specifier === "@/lib/i18n") return { useI18n: () => ({ t: (s) => s, tf: (s) => s }) };
          if (specifier === "@/lib/intake-dates") return { formatIntakeDate: (s) => String(s ?? "") };
          if (specifier === "@/components/documents/related-documents-section") {
            return {
              RelatedDocumentsSection: (p) => {
                capturedConferenceSectionProps.push(p);
                return jsx("div", { "data-testid": "related-docs-conf" });
              }
            };
          }
          if (specifier === "./conference-form") {
            return { ConferenceFields: () => null, conferenceFormProblem: () => null, conferenceToForm: () => ({}), formToPayload: () => ({}) };
          }
          if (specifier === "./conference-invitations-panel") return { ConferenceInvitationsPanel: () => null };
          if (specifier === "./conference-program-panel") return { ConferenceProgramPanel: () => null };
          if (specifier === "@/lib/conferences-api") {
            return {
              CONFERENCE_EVENT_LABELS: {},
              CONFERENCE_LEVEL_LABELS: { academy: "Cấp Học viện" },
              CONFERENCE_STATUS_TONES: { inviting: "warning" },
              MAILING_KIND_LABELS: {},
              assignConferenceOfficer: async () => ({}),
              conferenceExportUrl: (id) => id,
              getConference: async () => detailResponse,
              listHostUnits: async () => [],
              listOfficerCandidates: async () => [],
              revokeConferenceOfficer: async () => ({}),
              transitionConference: async () => ({}),
              updateConference: async () => ({})
            };
          }
          throw new Error(`Unexpected import in ConferenceDetail: ${specifier}`);
        }
      };
      vm.runInNewContext(transpileTs("apps/web/src/components/conferences/conference-detail.tsx", true), context);
      const { ConferenceDetail } = context.exports;
      resetCursors();
      renderToStaticMarkup(ConferenceDetail({ id: "conf-1" }));
      await flush();
      resetCursors();
      renderToStaticMarkup(ConferenceDetail({ id: "conf-1" }));
    };

    const confInfo = {
      id: "conf-1",
      code: "HN-2026",
      title: "Hội nghị 2026",
      description: null,
      level: "academy",
      status: "inviting",
      statusLabel: "Đang mời",
      hostOrganizationUnit: { id: "u1", code: "KHQS", name: "Phòng KHQS" },
      location: "Hội trường",
      startsAt: "2026-12-20T00:00:00Z",
      endsAt: "2026-12-21T00:00:00Z",
      responseDeadline: null,
      abstractDeadline: "2026-12-10T00:00:00Z",
      fullPaperDeadline: "2026-12-15T00:00:00Z",
      cancelReason: null
    };

    await renderConferenceDetail({
      mode: "management",
      conference: {
        ...confInfo,
        officer: null,
        createdBy: { id: "u1", displayName: "A" },
        version: "1",
        counts: null,
        viewer: { actions: ["edit", "export"] },
        invitations: [],
        mailings: [],
        events: []
      }
    });
    await renderConferenceDetail({
      mode: "management",
      conference: {
        ...confInfo,
        officer: null,
        createdBy: { id: "u1", displayName: "A" },
        version: "1",
        counts: null,
        viewer: { actions: ["export"] },
        invitations: [],
        mailings: [],
        events: []
      }
    });
    await renderConferenceDetail({ mode: "participant", conference: confInfo });

    assert.deepEqual(
      capturedConferenceSectionProps.map((p) => ({ entityType: p.entityType, entityId: p.entityId, canCreate: p.canCreate })),
      [
        { entityType: "scientific_conference", entityId: "conf-1", canCreate: true },
        { entityType: "scientific_conference", entityId: "conf-1", canCreate: false },
        { entityType: "scientific_conference", entityId: "conf-1", canCreate: false }
      ]
    );
  });
});

function createRelatedDirectoryHarness({ apiMocks, lang = "vi", enDict = {} }) {
  const { reactStub, resetCursors, flush: flushHooks, unmount, remountEffects } = createHookRunner();
  const timers = [];
  let nextTimerId = 1;
  const base = (vi) => vi.split("|")[0];
  const t = (vi) => (lang === "en" ? enDict[vi] ?? enDict[base(vi)] ?? base(vi) : base(vi));
  const tf = (vi, vars) => t(vi).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
  const { jsx, jsxs } = jsxRuntime;
  const iconProxy = new Proxy({}, { get: (_, name) => (p) => jsx("svg", { "data-icon": String(name), ...p }) });

  const realApi = loadRelatedDocumentsApi([], []);
  let realtimeExports;
  let realtimeStatusExports;
  const loadHelper = (relPath, customRequire) => {
    const ctx = { exports: {}, Error, Date, setTimeout: (cb) => { const id = nextTimerId++; timers.push({ id, cb, cleared: false }); return id; }, clearTimeout: (id) => { const entry = timers.find((item) => item.id === id); if (entry) entry.cleared = true; }, require: customRequire };
    vm.runInNewContext(transpileTs(relPath, relPath.endsWith(".tsx")), ctx);
    return ctx.exports;
  };
  const context = {
    exports: {},
    Error,
    URL,
    URLSearchParams,
    Intl,
    Date,
    setTimeout(cb) {
      const id = nextTimerId++;
      timers.push({ id, cb, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const entry = timers.find((item) => item.id === id);
      if (entry) entry.cleared = true;
    },
    require(specifier) {
      if (specifier === "react") return reactStub;
      if (specifier === "react/jsx-runtime") return jsxRuntime;
      if (specifier === "next/link") {
        return {
          __esModule: true,
          default: ({ href, className, children }) => jsx("a", { href, className, children })
        };
      }
      if (specifier === "lucide-react") return iconProxy;
      if (specifier === "@/components/documents/document-realtime-status") {
        if (!realtimeStatusExports) {
          realtimeStatusExports = loadHelper("apps/web/src/components/documents/document-realtime-status.tsx", (s) => {
            if (s === "react/jsx-runtime") return jsxRuntime;
            if (s === "@/lib/i18n") return { useI18n: () => ({ t, tf, lang }) };
            throw new Error(`Unexpected import in document-realtime-status: ${s}`);
          });
        }
        return realtimeStatusExports;
      }
      if (specifier === "@/lib/document-realtime") {
        if (!realtimeExports) {
          realtimeExports = loadHelper("apps/web/src/lib/document-realtime.ts", (s) => {
            if (s === "react") return reactStub;
            if (s === "@/lib/notifications-api") return { NOTIFICATIONS_CHANGED_EVENT: "notifications-changed" };
            if (s === "@/lib/session") return { getApiBaseUrl: () => "https://api.example.test/api/v1" };
            throw new Error(`Unexpected import in document-realtime: ${s}`);
          });
        }
        return realtimeExports;
      }
      if (specifier === "@/components/ui/empty-state") {
        return {
          EmptyState: ({ title, message }) =>
            jsxs("div", { className: "empty-state", role: "status", children: [jsx("strong", { children: t(title) }), jsx("p", { children: t(message) })] })
        };
      }
      if (specifier === "@/components/ui/section-card") {
        return {
          SectionCard: ({ title, subtitle, action, children }) =>
            jsxs("section", { className: "section-card", children: [jsx("h2", { children: t(title) }), subtitle ? jsx("p", { children: t(subtitle) }) : null, action, children] })
        };
      }
      if (specifier === "@/lib/i18n") return { useI18n: () => ({ t, tf, lang }) };
      if (specifier === "@/lib/related-documents-api") {
        return {
          ...realApi,
          ...apiMocks
        };
      }
      throw new Error(`Unexpected import in RelatedDocumentsDirectory: ${specifier}`);
    }
  };
  vm.runInNewContext(transpileTs("apps/web/src/components/documents/related-documents-directory.tsx", true), context);
  const { RelatedDocumentsDirectory } = context.exports;

  const render = () => {
    resetCursors();
    const tree = RelatedDocumentsDirectory();
    return { tree, html: renderToStaticMarkup(tree) };
  };

  const flushTimers = async () => {
    for (const timer of timers.splice(0)) {
      if (!timer.cleared) timer.cb();
    }
    await flushHooks();
  };

  const flush = async () => {
    await flushHooks();
    await flushTimers();
  };

  const scheduleOnly = () => {
    return flushHooks();
  };

  return { render, flush, flushTimers, scheduleOnly, unmount, simulateStrictMountRemount: remountEffects };
}

describe("Story 20.3 RelatedDocumentsDirectory centralized lookup", () => {
  it("loads related documents, renders entity links & source modes, filters by entityType/documentKind/search, handles errors, race guards, and EN i18n", async () => {
    const enDict = loadMergedEnDict();
    assert.equal(enDict["Loại đối tượng"], "Subject type");
    assert.equal(enDict["Loại đối tượng|relatedDoc"], "Entity type");
    assert.equal(enDict["Đề tài"], "Projects");
    assert.equal(enDict["Đề tài|relatedEntity"], "Project");

    const sampleItems = [
      {
        id: "rd-proj",
        entityType: "approved_project",
        entityId: "proj-1",
        entityCode: "DT-2026-01",
        entityTitle: "Đề tài AI chẩn đoán",
        entityLink: "/projects/proj-1",
        documentKind: "DECISION",
        title: "Quyết định giao nhiệm vụ",
        documentNumber: "1280/QĐ-DOCMANS",
        issuingAuthority: "DocManS Research Institute",
        issuedDate: "2026-06-01T00:00:00.000Z",
        note: null,
        status: "ACTIVE",
        sourceMode: "UPLOADED_FILE",
        scientificDocument: null,
        fileRecord: { id: "fr-1", fileName: "qd-1280.pdf", fileSize: 2048, mimeType: "application/pdf" },
        canEdit: true,
        canDelete: true,
        createdBy: { id: "u1", displayName: "A" },
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-01T00:00:00.000Z"
      },
      {
        id: "rd-prop",
        entityType: "research_proposal",
        entityId: "prop-1",
        entityCode: "DX-2026-09",
        entityTitle: "Đề xuất vật liệu sinh học",
        entityLink: "/proposals/prop-1",
        documentKind: "PLAN",
        title: "Kế hoạch thẩm định đề xuất",
        documentNumber: "02/KH",
        issuingAuthority: "Phòng KHQS",
        issuedDate: "2026-05-15T00:00:00.000Z",
        note: null,
        status: "ACTIVE",
        sourceMode: "SCIENTIFIC_DOCUMENT",
        scientificDocument: {
          id: "sd-1",
          documentNumber: "02/KH-DOCMANS",
          title: "Kế hoạch KH&CN 2026",
          category: "PLAN",
          status: "ACTIVE",
          fileName: "kh-2026.docx",
          fileSize: 4096,
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        },
        fileRecord: null,
        canEdit: false,
        canDelete: false,
        createdBy: { id: "u2", displayName: "B" },
        createdAt: "2026-05-15T00:00:00.000Z",
        updatedAt: "2026-05-15T00:00:00.000Z"
      },
      {
        id: "rd-conf",
        entityType: "scientific_conference",
        entityId: "conf-1",
        entityCode: "HN-2026",
        entityTitle: "Hội nghị Quân y 2026",
        entityLink: "/conferences/conf-1",
        documentKind: "ANNOUNCEMENT",
        title: "Thông báo hết hiệu lực kho",
        documentNumber: "TB-05",
        issuingAuthority: null,
        issuedDate: null,
        note: null,
        status: "ACTIVE",
        sourceMode: "SCIENTIFIC_DOCUMENT",
        scientificDocument: null,
        fileRecord: null,
        canEdit: false,
        canDelete: false,
        createdBy: { id: "u3", displayName: "C" },
        createdAt: "2026-05-20T00:00:00.000Z",
        updatedAt: "2026-05-20T00:00:00.000Z"
      },
      {
        id: "rd-unsafe",
        entityType: "scientific_conference",
        entityId: "conf-2",
        entityCode: "HN-BAD",
        entityTitle: "Liên kết không hợp lệ",
        entityLink: "//evil.example.test",
        documentKind: "OTHER",
        title: "Văn bản kiểm tra URL",
        documentNumber: null,
        issuingAuthority: null,
        issuedDate: null,
        note: null,
        status: "ACTIVE",
        sourceMode: "SCIENTIFIC_DOCUMENT",
        scientificDocument: {
          id: "sd-old",
          documentNumber: "OLD-1",
          title: "Văn bản cũ",
          category: "LAW_REGULATION",
          status: "INACTIVE",
          fileName: "old.pdf",
          fileSize: 512,
          mimeType: "application/pdf"
        },
        fileRecord: null,
        canEdit: false,
        canDelete: false,
        createdBy: { id: "u3", displayName: "C" },
        createdAt: "2026-05-21T00:00:00.000Z",
        updatedAt: "2026-05-21T00:00:00.000Z"
      }
    ];

    const listQueries = [];
    let shouldFail = true;
    let holdQuery = null;
    let resolvePending = null;
    let returnEmpty = false;

    const harness = createRelatedDirectoryHarness({
      apiMocks: {
        listRelatedDocuments: async (params) => {
          listQueries.push({ ...params });
          if (holdQuery === (params.search ?? "")) {
            return new Promise((resolve) => {
              resolvePending = resolve;
            });
          }
          if (shouldFail) throw new Error("Không kết nối được danh bạ");
          if (returnEmpty) return [];
          return sampleItems.filter((item) => {
            if (params.entityType && item.entityType !== params.entityType) return false;
            if (params.documentKind && item.documentKind !== params.documentKind) return false;
            if (params.search && !item.title.toLowerCase().includes(params.search.toLowerCase())) return false;
            return true;
          });
        }
      }
    });

    // 1. Initial error + Retry recovery
    harness.render();
    await harness.flush();
    let view = harness.render();
    assert.match(view.html, /Không kết nối được danh bạ/);
    shouldFail = false;
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Thử lại")[0].props.onClick();
    await harness.flush();
    view = harness.render();
    assert.deepEqual(listQueries.at(-1), { entityType: undefined, documentKind: undefined, search: undefined });
    assert.match(view.html, /4 văn bản/);
    assert.match(view.html, /href="\/projects\/proj-1"/);
    assert.match(view.html, /href="\/proposals\/prop-1"/);
    assert.match(view.html, /href="\/conferences\/conf-1"/);
    assert.doesNotMatch(view.html, /evil\.example\.test/);
    assert.match(view.html, /\/api\/v1\/related-documents\/rd-proj\/download/);
    assert.match(view.html, /\/api\/v1\/related-documents\/rd-prop\/download/);
    assert.doesNotMatch(view.html, /\/api\/v1\/related-documents\/rd-conf\/download/);
    assert.match(view.html, /Kho văn bản/);
    assert.match(view.html, /Tệp đính kèm/);
    assert.match(view.html, /Kho: hết hiệu lực/);

    // 2. Filter by entityType, documentKind, and search + clearFilters
    const entitySelect = () => findElements(view.tree, (el) => el.type === "select" && el.props?.["aria-label"] === "Loại đối tượng")[0];
    const kindSelect = () => findElements(view.tree, (el) => el.type === "select" && el.props?.["aria-label"] === "Loại văn bản")[0];
    const searchInput = () => findElements(view.tree, (el) => el.type === "input" && el.props?.type === "search")[0];

    entitySelect().props.onChange({ target: { value: "approved_project" } });
    kindSelect().props.onChange({ target: { value: "DECISION" } });
    searchInput().props.onChange({ target: { value: "  giao nhiệm vụ  " } });
    view = harness.render();
    await harness.flush();
    view = harness.render();
    assert.deepEqual(listQueries.at(-1), { entityType: "approved_project", documentKind: "DECISION", search: "giao nhiệm vụ" });
    assert.match(view.html, /1 văn bản/);
    assert.match(view.html, /DT-2026-01/);

    // Empty filtered result message
    searchInput().props.onChange({ target: { value: "khong-co" } });
    view = harness.render();
    await harness.flush();
    view = harness.render();
    assert.match(view.html, /Không tìm thấy văn bản liên quan phù hợp/);

    // Clear filters resets all filters to unfiltered query
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Xóa bộ lọc")[0].props.onClick();
    view = harness.render();
    await harness.flush();
    view = harness.render();
    assert.deepEqual(listQueries.at(-1), { entityType: undefined, documentKind: undefined, search: undefined });
    assert.match(view.html, /4 văn bản/);

    // 3. Stale out-of-order response discarded when newer search finishes first
    holdQuery = "cham";
    searchInput().props.onChange({ target: { value: "cham" } });
    view = harness.render();
    await harness.flush();
    const resolveSlow = resolvePending;

    holdQuery = null;
    searchInput().props.onChange({ target: { value: "giao" } });
    view = harness.render();
    await harness.flush();
    view = harness.render();
    assert.match(view.html, /Quyết định giao nhiệm vụ/);

    resolveSlow([sampleItems[2]]);
    await harness.flush();
    view = harness.render();
    assert.match(view.html, /Quyết định giao nhiệm vụ/);
    assert.doesNotMatch(view.html, /Thông báo hết hiệu lực kho/);

    // 4. Empty unfiltered state + unmount cleanup
    returnEmpty = true;
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Xóa bộ lọc")[0].props.onClick();
    view = harness.render();
    await harness.flush();
    view = harness.render();
    assert.match(view.html, /Chưa có văn bản liên quan/);
    assert.match(view.html, /Chưa có văn bản nào được gắn với các đề tài, hồ sơ đề xuất hoặc hội nghị thuộc phạm vi truy cập của bạn\./);
    harness.unmount();

    // 5. EN locale rendering
    const enHarness = createRelatedDirectoryHarness({
      lang: "en",
      enDict,
      apiMocks: {
        listRelatedDocuments: async () => [sampleItems[0], sampleItems[1]]
      }
    });
    enHarness.render();
    await enHarness.flush();
    const enView = enHarness.render();
    assert.match(enView.html, /Project &amp; Conference Documents/);
    assert.match(enView.html, /Entity type/);
    assert.match(enView.html, /Approved projects/);
    assert.match(enView.html, /Linked record/);
    assert.match(enView.html, /File \/ Source/);
    assert.match(enView.html, /2 documents/);
    assert.match(enView.html, />Project</);
    assert.match(enView.html, />Proposal</);
    assert.match(enView.html, /Document repository/);
    assert.match(enView.html, /Attachment/);
    enHarness.unmount();
  });

  it("handles React StrictMode mount/cleanup/remount, empty Error(''), failed-filter revert & retry timer cancellation, stale rejection, debounce cancellation, empty refreshing UI, and tightened safeEntityHref", async () => {
    const baseItem = {
      id: "rd-1",
      entityType: "approved_project",
      entityId: "proj-1",
      entityCode: "DT-01",
      entityTitle: "Đề tài chuẩn",
      entityLink: "/projects/proj-1",
      documentKind: "DECISION",
      title: "Quyết định 1",
      documentNumber: "01/QĐ",
      issuingAuthority: null,
      issuedDate: null,
      note: null,
      status: "ACTIVE",
      sourceMode: "UPLOADED_FILE",
      scientificDocument: null,
      fileRecord: { id: "fr-1", fileName: "qd1.pdf", fileSize: 1024, mimeType: "application/pdf" },
      canEdit: false,
      canDelete: false,
      createdBy: { id: "u1", displayName: "A" },
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z"
    };

    // 1. React StrictMode: mount -> cleanup -> remount synchronously; pass 1 resolves first (discarded), pass 2 resolves and transitions out of loading
    const strictResolvers = [];
    const strictHarness = createRelatedDirectoryHarness({
      apiMocks: {
        listRelatedDocuments: () =>
          new Promise((resolve) => {
            strictResolvers.push(resolve);
          })
      }
    });
    strictHarness.render();
    strictHarness.simulateStrictMountRemount();
    assert.equal(strictResolvers.length, 2);

    strictResolvers[0]([{ ...baseItem, id: "rd-stale", title: "Dữ liệu pass 1" }]);
    await strictHarness.scheduleOnly();
    let strictView = strictHarness.render();
    assert.match(strictView.html, /Đang tải văn bản liên quan\.\.\./);
    assert.doesNotMatch(strictView.html, /Dữ liệu pass 1/);

    strictResolvers[1]([baseItem]);
    await strictHarness.scheduleOnly();
    strictView = strictHarness.render();
    assert.doesNotMatch(strictView.html, /Đang tải văn bản liên quan\.\.\./);
    assert.match(strictView.html, /Quyết định 1/);
    strictHarness.unmount();

    // 2. Post-load Error(""), reverting to failed filter within 250ms, retry cancelling pending timer, stale rejection after newer success, consecutive debounce & unmount cancellation
    const calls = [];
    let mode = "ok";
    const pendingBySearch = new Map();
    const edgeHarness = createRelatedDirectoryHarness({
      apiMocks: {
        listRelatedDocuments: async (params) => {
          calls.push({ ...params });
          if (mode === "hold-by-search") {
            return await new Promise((resolve, reject) => {
              pendingBySearch.set(params.search ?? "", { resolve, reject });
            });
          }
          if (mode === "empty-error") throw new Error("");
          if (mode === "empty-list") return [];
          return [
            baseItem,
            { ...baseItem, id: "rd-bs", entityLink: "/\\evil.test", entityTitle: "Backslash evil" },
            { ...baseItem, id: "rd-nl", entityLink: "/projects/1\nhttps://evil.test", entityTitle: "Newline evil" },
            { ...baseItem, id: "rd-cr", entityLink: "/projects/1\revil", entityTitle: "CR evil" },
            { ...baseItem, id: "rd-tab", entityLink: "/projects/1\tevil", entityTitle: "Tab evil" },
            { ...baseItem, id: "rd-nul", entityLink: "/projects/1\0evil", entityTitle: "NUL evil" }
          ];
        }
      }
    });

    edgeHarness.render();
    await edgeHarness.flush();
    let view = edgeHarness.render();
    // Tightened safeEntityHref: valid link rendered, backslash and control-char links stripped
    assert.match(view.html, /href="\/projects\/proj-1"/);
    assert.doesNotMatch(view.html, /href="\/\\evil\.test"/);
    assert.doesNotMatch(view.html, /https:\/\/evil\.test/);
    assert.match(view.html, /<strong>Backslash evil<\/strong>/);
    assert.match(view.html, /<strong>Newline evil<\/strong>/);
    assert.match(view.html, /<strong>CR evil<\/strong>/);
    assert.match(view.html, /<strong>Tab evil<\/strong>/);
    assert.match(view.html, /<strong>NUL evil<\/strong>/);

    const searchInput = () => findElements(view.tree, (el) => el.type === "input" && el.props?.type === "search")[0];

    // Consecutive filter changes within 250ms: only the last filter fires
    const callsBeforeDebounce = calls.length;
    searchInput().props.onChange({ target: { value: "a" } });
    view = edgeHarness.render();
    await edgeHarness.scheduleOnly();
    searchInput().props.onChange({ target: { value: "ab" } });
    view = edgeHarness.render();
    await edgeHarness.flush();
    assert.deepEqual(
      calls.slice(callsBeforeDebounce).map((c) => c.search),
      ["ab"]
    );

    // Post-load filter fails with Error("") -> fallback message + Retry button both render
    mode = "empty-error";
    searchInput().props.onChange({ target: { value: "bad" } });
    view = edgeHarness.render();
    await edgeHarness.flush();
    view = edgeHarness.render();
    assert.match(view.html, /Không thể tải danh sách văn bản liên quan\./);
    assert.match(view.html, />Thử lại</);

    // Switch away to "tmp" and immediately back to failed filter "bad" within 250ms -> must NOT short-circuit, must refetch "bad"
    mode = "ok";
    const callsBeforeRevert = calls.length;
    searchInput().props.onChange({ target: { value: "tmp" } });
    view = edgeHarness.render();
    await edgeHarness.scheduleOnly();
    searchInput().props.onChange({ target: { value: "bad" } });
    view = edgeHarness.render();
    await edgeHarness.flush();
    assert.deepEqual(
      calls.slice(callsBeforeRevert).map((c) => c.search),
      ["bad"]
    );
    view = edgeHarness.render();
    assert.match(view.html, /Quyết định 1/);

    // Trigger Error("") again, type "retry-pending" (schedules 250ms debounce), click "Thử lại" before timer fires -> cancels timer (no duplicate call!)
    mode = "empty-error";
    searchInput().props.onChange({ target: { value: "fail-again" } });
    view = edgeHarness.render();
    await edgeHarness.flush();
    view = edgeHarness.render();

    mode = "ok";
    const callsBeforeRetry = calls.length;
    searchInput().props.onChange({ target: { value: "retry-pending" } });
    view = edgeHarness.render();
    await edgeHarness.scheduleOnly();
    findElements(view.tree, (el) => el.type === "button" && extractText(el).trim() === "Thử lại")[0].props.onClick();
    await edgeHarness.flush();
    assert.deepEqual(
      calls.slice(callsBeforeRetry).map((c) => c.search),
      ["retry-pending"]
    );

    // Stale query rejection after newer query already succeeded must be ignored cleanly
    mode = "hold-by-search";
    searchInput().props.onChange({ target: { value: "slow-err" } });
    view = edgeHarness.render();
    await edgeHarness.flush();
    searchInput().props.onChange({ target: { value: "fast-ok" } });
    view = edgeHarness.render();
    await edgeHarness.flush();
    pendingBySearch.get("fast-ok").resolve([{ ...baseItem, title: "Thành công mới" }]);
    await edgeHarness.scheduleOnly();
    view = edgeHarness.render();
    assert.match(view.html, /Thành công mới/);

    pendingBySearch.get("slow-err").reject(new Error("Lỗi trễ phải bị bỏ qua"));
    await edgeHarness.scheduleOnly();
    view = edgeHarness.render();
    assert.match(view.html, /Thành công mới/);
    assert.doesNotMatch(view.html, /Lỗi trễ phải bị bỏ qua/);

    // Empty refreshing UI: when documents.length === 0 and isRefreshing === true, render only EmptyState (no duplicate banner and no "0 văn bản")
    mode = "empty-list";
    searchInput().props.onChange({ target: { value: "empty-now" } });
    view = edgeHarness.render();
    await edgeHarness.flush();
    view = edgeHarness.render();
    assert.match(view.html, /0 văn bản/);

    mode = "hold-by-search";
    searchInput().props.onChange({ target: { value: "empty-refreshing" } });
    view = edgeHarness.render();
    await edgeHarness.flush();
    view = edgeHarness.render();
    assert.equal(view.html.match(/Đang lọc văn bản liên quan\.\.\./g)?.length ?? 0, 1);
    assert.doesNotMatch(view.html, /0 văn bản/);
    pendingBySearch.get("empty-refreshing").resolve([baseItem]);
    await edgeHarness.scheduleOnly();

    // Non-empty refreshing UI: when documents.length > 0 and isRefreshing === true, top filtering banner renders
    searchInput().props.onChange({ target: { value: "non-empty-refreshing" } });
    view = edgeHarness.render();
    await edgeHarness.flush();
    view = edgeHarness.render();
    assert.match(view.html, /<p class="state-message" role="status">Đang lọc văn bản liên quan\.\.\.<\/p>/);
    pendingBySearch.get("non-empty-refreshing").resolve([baseItem]);
    await edgeHarness.scheduleOnly();

    // Unmount before pending debounce timer fires cancels the timer
    const callsBeforeUnmount = calls.length;
    searchInput().props.onChange({ target: { value: "unmount-cancel" } });
    edgeHarness.render();
    await edgeHarness.scheduleOnly();
    edgeHarness.unmount();
    await edgeHarness.flushTimers();
    assert.equal(calls.length, callsBeforeUnmount);
  });
});
