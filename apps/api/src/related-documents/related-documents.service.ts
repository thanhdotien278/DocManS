import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import { ApprovedProjectsService } from "../approved-projects/approved-projects.service.js";
import { AuditLogService } from "../auth/audit-log.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import { canConference, canReadConferenceManagement, isConferenceParticipant } from "../conferences/conference-access.js";
import { CONFERENCE_INCLUDE, conferenceFacts } from "../conferences/conference-support.js";
import { DocumentRealtimeService } from "../document-realtime/document-realtime.service.js";
import { storageReadFailure, type ObjectStorage } from "../infrastructure/minio/minio-object-storage.service.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { assertValidUpload, defaultFileConfig, readMaxUploadBytes, readUploadFileName, type FileModuleConfig } from "../modules/files/file-validation.js";
import { notifyUsers } from "../notifications/notification-events.js";
import {
  APPROVED_PROJECT_ENTITY_TYPE,
  EVALUATION_FILE_PURPOSES,
  FUNDING_VOUCHER_PURPOSE,
  RESEARCH_PROPOSAL_ENTITY_TYPE,
  SCIENTIFIC_CONFERENCE_ENTITY_TYPE
} from "../modules/files/files.dto.js";
import { getOrganizationScopeIds, isResearchManagementHead, isResearchManagementStaff } from "../proposals-shared/proposal-access.js";
import { participantPolicyFor, readParticipantPolicy } from "../proposals-shared/participant-policy.js";
import { ProposalManagementOfficerService } from "../proposals-shared/proposal-management-officer.service.js";
import { joinedTransaction } from "../proposals-shared/proposal-mutation.js";
import { ProposalReviewAccessService } from "../proposals-shared/proposal-review-access.service.js";
import { ProposalParticipationService } from "../research-proposals/proposal-participation.service.js";
import { ResearchProposalsService } from "../research-proposals/research-proposals.service.js";
import {
  validateCreateRelatedDocument,
  type CreateRelatedDocumentDto,
  type QueryRelatedDocumentsDto,
  type RelatedDocumentEntityType,
  type UpdateRelatedDocumentDto,
  type UploadedRelatedDocumentFile
} from "./related-documents.dto.js";

const REPOSITORY_MANAGER_ROLES: readonly string[] = [
  "RESEARCH_MANAGEMENT_STAFF",
  "RESEARCH_BOARD_HEAD",
  "RESEARCH_MANAGEMENT_HEAD",
  "SYSTEM_ADMIN"
];

const UPLOADED_RELATED_FILE_ENTITY_TYPE = "related_document";
const IMPORTANT_RELATED_DOCUMENT_KINDS = new Set(["DECISION", "PLAN", "ANNOUNCEMENT"]);

const RELATED_DOCUMENT_INCLUDE = {
  scientificDocument: {
    select: {
      id: true,
      documentNumber: true,
      title: true,
      category: true,
      status: true,
      fileName: true,
      fileSize: true,
      mimeType: true,
      storageObjectKey: true,
      deletedAt: true
    }
  },
  fileRecord: {
    select: {
      id: true,
      relatedEntityType: true,
      relatedEntityId: true,
      filePurpose: true,
      originalFileName: true,
      sizeBytes: true,
      mimeType: true,
      storageObjectKey: true,
      status: true,
      deletedAt: true
    }
  },
  createdBy: {
    select: {
      id: true,
      displayName: true
    }
  }
} as const;

type RelatedDocumentRow = {
  id: string;
  entityType: string;
  entityId: string;
  documentKind: string;
  title: string;
  documentNumber: string | null;
  issuingAuthority: string | null;
  issuedDate: Date | null;
  note: string | null;
  scientificDocumentId: string | null;
  fileRecordId: string | null;
  status: string;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  scientificDocument?: {
    id: string;
    documentNumber: string;
    title: string;
    category: string;
    status: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    storageObjectKey: string;
    deletedAt: Date | null;
  } | null;
  fileRecord?: {
    id: string;
    relatedEntityType: string;
    relatedEntityId: string;
    filePurpose: string;
    originalFileName: string;
    sizeBytes: number;
    mimeType: string;
    storageObjectKey: string;
    status: string;
    deletedAt: Date | null;
  } | null;
  createdBy?: {
    id: string;
    displayName: string;
  } | null;
};

export type EntityAccessContext = {
  readable: boolean;
  canWrite: boolean;
  entityCode: string | null;
  entityTitle: string;
  entityLink: string;
  redactCreator?: boolean;
};

export type RelatedDocumentView = {
  id: string;
  entityType: string;
  entityId: string;
  entityCode: string | null;
  entityTitle: string;
  entityLink: string;
  documentKind: string;
  title: string;
  documentNumber: string | null;
  issuingAuthority: string | null;
  issuedDate: string | null;
  note: string | null;
  status: string;
  sourceMode: "SCIENTIFIC_DOCUMENT" | "UPLOADED_FILE";
  scientificDocument: {
    id: string;
    documentNumber: string;
    title: string;
    category: string;
    status: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
  } | null;
  fileRecord: {
    id: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
  } | null;
  canEdit: boolean;
  canDelete: boolean;
  createdBy: { id: string; displayName: string };
  createdAt: string;
  updatedAt: string;
};

function toDate(value: string | undefined) {
  return value ? new Date(value) : null;
}

@Injectable()
export class RelatedDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly storage: ObjectStorage,
    @Optional() private readonly approvedProjects?: ApprovedProjectsService,
    @Optional() private readonly researchProposals?: ResearchProposalsService,
    @Optional() @Inject("RELATED_DOCUMENTS_FILE_CONFIG") private readonly fileConfig: FileModuleConfig = defaultFileConfig(),
    @Optional() private readonly realtime?: DocumentRealtimeService
  ) {}

  private canManageRepository(actor: SafeUserContext) {
    return REPOSITORY_MANAGER_ROLES.includes(actor.systemRole);
  }

  private getApprovedProjectsService(client: PrismaService) {
    if (client === this.prisma && this.approvedProjects) return this.approvedProjects;
    return new ApprovedProjectsService(client, new AuditLogService(client));
  }

  private getResearchProposalsService(client: PrismaService) {
    if (client === this.prisma && this.researchProposals) return this.researchProposals;
    return new ResearchProposalsService(
      client,
      new AuditLogService(client),
      new ProposalParticipationService(client),
      new ProposalReviewAccessService(client),
      new ProposalManagementOfficerService(client)
    );
  }

  private async hasParticipantManage(client: PrismaService, actor: SafeUserContext) {
    return participantPolicyFor(actor, await readParticipantPolicy(client)).manage;
  }

  private async hasEvaluationConflict(client: PrismaService, userId: string, proposalId: string) {
    const conflict = await new ProposalReviewAccessService(client).resolveConflictForProposal(userId, proposalId);
    return conflict.unresolved || conflict.isAssignedReviewer || conflict.hasPersistedReview;
  }

  async canReadEntity(actor: SafeUserContext, entityType: string, entityId: string) {
    const access = await this.resolveEntityAccess(this.prisma, actor, entityType, entityId);
    return Boolean(access?.readable);
  }

  private async resolveEntityAccess(
    client: PrismaService,
    actor: SafeUserContext,
    entityType: string,
    entityId: string
  ): Promise<EntityAccessContext | null> {
    if (entityType === SCIENTIFIC_CONFERENCE_ENTITY_TYPE) {
      const conference = await client.scientificConference.findUnique({
        where: { id: entityId },
        include: CONFERENCE_INCLUDE
      });
      if (!conference) return null;
      const facts = conferenceFacts(conference);
      let readable = canReadConferenceManagement(actor, facts);
      if (!readable && conference.status !== "draft") {
        const invitation = await client.conferenceInvitation.findFirst({
          where: { conferenceId: entityId, userId: actor.id, status: { in: ["sent", "accepted"] } },
          select: { userId: true, status: true }
        });
        readable = isConferenceParticipant(actor, invitation);
      }
      return {
        readable,
        canWrite: readable && canConference(actor, facts, "edit"),
        entityCode: conference.code,
        entityTitle: conference.title,
        entityLink: `/conferences/${conference.id}`
      };
    }

    if (entityType === APPROVED_PROJECT_ENTITY_TYPE) {
      let project: Awaited<ReturnType<ApprovedProjectsService["getProject"]>>;
      try {
        project = await this.getApprovedProjectsService(client).getProject(actor, entityId);
      } catch (error) {
        if (error instanceof NotFoundException) return null;
        if (error instanceof ForbiddenException || error instanceof ConflictException) {
          return {
            readable: false,
            canWrite: false,
            entityCode: null,
            entityTitle: "",
            entityLink: `/projects/${entityId}`
          };
        }
        throw error;
      }

      let canWrite = false;
      if (project.status !== "closed") {
        const relationships = project.viewerAuthorization?.viewerRelationships ?? [];
        const allowedActions = project.viewerAuthorization?.allowedActions ?? [];
        const isPi = relationships.some((relationship: { type: string }) => relationship.type === "TOPIC_PI");
        if (isPi) {
          canWrite = true;
        } else {
          const isHeadAllowed = allowedActions.includes("project.officer.assign");
          const isParticipant = relationships.some((relationship: { type: string }) =>
            ["TOPIC_SECRETARY", "TOPIC_MEMBER"].includes(relationship.type)
          );
          const isOfficer =
            isResearchManagementStaff(actor) &&
            relationships.some((relationship: { type: string }) => relationship.type === "PROJECT_MANAGEMENT_OFFICER") &&
            getOrganizationScopeIds(actor).includes(project.hostOrganizationUnitId) &&
            (!isParticipant || (await this.hasParticipantManage(client, actor)));

          if (isHeadAllowed || isOfficer) {
            canWrite = !(await this.hasEvaluationConflict(client, actor.id, project.proposalId));
          }
        }
      }

      return {
        readable: true,
        canWrite,
        entityCode: project.code ?? null,
        entityTitle: project.title,
        entityLink: `/projects/${project.id}`
      };
    }

    if (entityType === RESEARCH_PROPOSAL_ENTITY_TYPE) {
      let proposal: Awaited<ReturnType<ResearchProposalsService["getProposal"]>>;
      try {
        proposal = await this.getResearchProposalsService(client).getProposal(actor, entityId);
      } catch (error) {
        if (error instanceof NotFoundException) return null;
        if (error instanceof ForbiddenException || error instanceof ConflictException) {
          return {
            readable: false,
            canWrite: false,
            entityCode: null,
            entityTitle: "",
            entityLink: `/proposals/${entityId}`
          };
        }
        throw error;
      }

      const allowedActions = proposal.viewerAuthorization?.allowedActions ?? [];
      let canWrite = allowedActions.includes("file.upload");
      if (!canWrite && proposal.status !== "draft" && getOrganizationScopeIds(actor).includes(proposal.hostOrganizationUnitId)) {
        const isHead = isResearchManagementHead(actor);
        const isOfficer =
          isResearchManagementStaff(actor) &&
          proposal.managementOfficer?.resolved === true &&
          proposal.managementOfficer?.current?.officerUserId === actor.id;
        if (isHead || isOfficer) {
          const isParticipant = Boolean(proposal.viewerParticipation?.isParticipant);
          const participantBlocked = isParticipant && !(await this.hasParticipantManage(client, actor));
          const reviewerBlocked =
            Boolean(proposal.viewerReviewAssignment?.isAssignedReviewer) ||
            (await this.hasEvaluationConflict(client, actor.id, proposal.id));
          canWrite = !participantBlocked && !reviewerBlocked;
        }
      }

      return {
        readable: true,
        canWrite,
        entityCode: proposal.code || null,
        entityTitle: proposal.title,
        entityLink: `/proposals/${proposal.id}`,
        redactCreator: (proposal as { ownerId?: string }).ownerId === undefined
      };
    }

    throw new BadRequestException({ message: "Loại đối tượng liên kết không hợp lệ." });
  }

  private async lockEntityRow(client: PrismaService, entityType: string, entityId: string) {
    if (typeof (client as { $queryRaw?: unknown }).$queryRaw !== "function") return;
    if (entityType === APPROVED_PROJECT_ENTITY_TYPE) {
      await client.$queryRaw`SELECT id FROM approved_projects WHERE id = ${entityId} FOR SHARE`;
    } else if (entityType === RESEARCH_PROPOSAL_ENTITY_TYPE) {
      await client.$queryRaw`SELECT id FROM research_proposals WHERE id = ${entityId} FOR SHARE`;
    } else if (entityType === SCIENTIFIC_CONFERENCE_ENTITY_TYPE) {
      await client.$queryRaw`SELECT id FROM scientific_conferences WHERE id = ${entityId} FOR SHARE`;
    }
  }

  private async loadCurrentActor(client: PrismaService, actor: SafeUserContext, lockUser: boolean): Promise<SafeUserContext> {
    if (typeof (client as { user?: { findUnique?: unknown } }).user?.findUnique !== "function") {
      return actor;
    }
    if (lockUser && typeof (client as { $queryRaw?: unknown }).$queryRaw === "function") {
      await client.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR SHARE`;
    }
    const user = await client.user.findUnique({
      where: { id: actor.id },
      include: {
        organizationScopes: { include: { organizationUnit: true } },
        researcherProfile: { select: { id: true, status: true } }
      }
    });
    if (!user || user.status !== "active") {
      throw new ForbiddenException({ code: "ACCOUNT_INACTIVE", message: "Tài khoản hiện không hoạt động." });
    }
    return {
      id: user.id,
      username: user.username ?? "",
      displayName: user.displayName,
      systemRole: user.systemRole as SafeUserContext["systemRole"],
      unit: user.unit,
      organizationScopes: (user.organizationScopes ?? [])
        .filter((scope) => scope.organizationUnit?.status === "active")
        .map((scope) => ({
          id: scope.organizationUnit.id,
          code: scope.organizationUnit.code,
          name: scope.organizationUnit.name
        })),
      researcherProfileId: user.researcherProfile?.status === "ACTIVE" ? user.researcherProfile.id : undefined
    };
  }

  private async resolveWritableEntity(client: PrismaService, actor: SafeUserContext, entityType: string, entityId: string) {
    const access = await this.resolveEntityAccess(client, actor, entityType, entityId);
    if (!access) {
      throw new NotFoundException({ message: "Không tìm thấy đối tượng liên kết." });
    }
    if (!access.canWrite) {
      throw new ForbiddenException({
        code: "ACTION_NOT_GRANTED",
        message: "Không có quyền thêm hoặc chỉnh sửa văn bản liên quan cho đối tượng này."
      });
    }
    return access;
  }

  private async assertValidScientificDocumentLink(client: PrismaService, actor: SafeUserContext, scientificDocumentId: string) {
    const where = this.canManageRepository(actor)
      ? { id: scientificDocumentId, deletedAt: null }
      : { id: scientificDocumentId, deletedAt: null, status: "ACTIVE" };
    const doc = await client.scientificDocument.findFirst({
      where,
      select: { id: true }
    });
    if (!doc) {
      // Thông điệp đồng nhất cho không tồn tại, đã xoá và INACTIVE (với người thường) để tránh lộ tồn tại văn bản.
      throw new BadRequestException({ message: "Văn bản trong kho không tồn tại hoặc không còn hiệu lực." });
    }
  }

  private async assertValidFileRecordLink(
    client: PrismaService,
    entityType: RelatedDocumentEntityType,
    entityId: string,
    fileRecordId: string
  ) {
    const file = await client.fileRecord.findFirst({
      where: {
        id: fileRecordId,
        relatedEntityType: entityType,
        relatedEntityId: entityId,
        status: "active",
        deletedAt: null
      },
      select: { id: true, filePurpose: true }
    });
    if (
      !file ||
      file.filePurpose === FUNDING_VOUCHER_PURPOSE ||
      (entityType === RESEARCH_PROPOSAL_ENTITY_TYPE && EVALUATION_FILE_PURPOSES.includes(file.filePurpose))
    ) {
      throw new BadRequestException({ message: "Tệp đính kèm không tồn tại hoặc không hợp lệ cho đối tượng này." });
    }
  }

  async listRelatedDocuments(actor: SafeUserContext, query: QueryRelatedDocumentsDto = {}) {
    const where: Record<string, unknown> = {
      deletedAt: null,
      status: query.status ?? "ACTIVE"
    };
    if (query.entityType) where.entityType = query.entityType;
    if (query.entityId) where.entityId = query.entityId;
    if (query.documentKind) where.documentKind = query.documentKind;
    if (query.search?.trim()) {
      const searchTerm = query.search.trim();
      where.OR = [
        { title: { contains: searchTerm, mode: "insensitive" } },
        { documentNumber: { contains: searchTerm, mode: "insensitive" } },
        { issuingAuthority: { contains: searchTerm, mode: "insensitive" } },
        { note: { contains: searchTerm, mode: "insensitive" } }
      ];
    }

    const records = (await this.prisma.relatedDocument.findMany({
      where,
      include: RELATED_DOCUMENT_INCLUDE,
      orderBy: [{ createdAt: "desc" }]
    })) as RelatedDocumentRow[];

    const accessCache = new Map<string, EntityAccessContext | null>();
    const results: RelatedDocumentView[] = [];
    for (const record of records) {
      const cacheKey = `${record.entityType}:${record.entityId}`;
      if (!accessCache.has(cacheKey)) {
        accessCache.set(cacheKey, await this.resolveEntityAccess(this.prisma, actor, record.entityType, record.entityId));
      }
      const access = accessCache.get(cacheKey);
      if (!access?.readable) continue;
      results.push(this.toView(record, actor, access));
    }

    return results;
  }

  async getRelatedDocument(actor: SafeUserContext, id: string): Promise<RelatedDocumentView> {
    const record = (await this.prisma.relatedDocument.findFirst({
      where: { id, deletedAt: null },
      include: RELATED_DOCUMENT_INCLUDE
    })) as RelatedDocumentRow | null;
    if (!record) {
      throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
    }
    const access = await this.resolveEntityAccess(this.prisma, actor, record.entityType, record.entityId);
    if (!access?.readable) {
      throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
    }
    return this.toView(record, actor, access);
  }

  async createRelatedDocument(
    actor: SafeUserContext,
    rawInput: CreateRelatedDocumentDto,
    file?: UploadedRelatedDocumentFile
  ): Promise<RelatedDocumentView> {
    const dto = validateCreateRelatedDocument(rawInput, file);
    const preActor = await this.loadCurrentActor(this.prisma, actor, false);
    await this.resolveWritableEntity(this.prisma, preActor, dto.entityType, dto.entityId);
    if (dto.scientificDocumentId) {
      await this.assertValidScientificDocumentLink(this.prisma, preActor, dto.scientificDocumentId);
    }
    if (dto.fileRecordId) {
      await this.assertValidFileRecordLink(this.prisma, dto.entityType, dto.entityId, dto.fileRecordId);
    }

    let uploadPlan: {
      fileId: string;
      objectKey: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
    } | null = null;

    if (file && (file.size > 0 || file.originalname?.trim())) {
      const fileName = readUploadFileName(dto.originalFileName ?? file.originalname);
      const maxFileSizeBytes = await readMaxUploadBytes(this.prisma, this.fileConfig.maxFileSizeBytes);
      assertValidUpload(
        { fileName, mimeType: file.mimetype, sizeBytes: file.size, content: file.buffer },
        { ...this.fileConfig, maxFileSizeBytes }
      );
      const fileId = randomUUID();
      const objectKey = `related-documents/${dto.entityType}/${dto.entityId}/${fileId}/${randomUUID()}${path.extname(fileName).toLowerCase()}`;
      await this.storage.putObject({
        objectKey,
        content: file.buffer,
        mimeType: file.mimetype,
        sizeBytes: file.size
      });
      uploadPlan = {
        fileId,
        objectKey,
        fileName,
        mimeType: file.mimetype,
        sizeBytes: file.size
      };
    }

    const result = await this.withObjectCleanup(uploadPlan?.objectKey ?? null, () =>
      this.prisma.$transaction(async (tx) => {
        const txClient = (tx as unknown) === this.prisma ? this.prisma : joinedTransaction(tx);
        const currentActor = await this.loadCurrentActor(txClient, actor, true);
        await this.lockEntityRow(txClient, dto.entityType, dto.entityId);
        const access = await this.resolveWritableEntity(txClient, currentActor, dto.entityType, dto.entityId);

        if (dto.scientificDocumentId) {
          await this.assertValidScientificDocumentLink(txClient, currentActor, dto.scientificDocumentId);
        }
        if (dto.fileRecordId) {
          await this.assertValidFileRecordLink(txClient, dto.entityType, dto.entityId, dto.fileRecordId);
        }

        let createdFileRecordId = dto.fileRecordId ?? null;
        if (uploadPlan) {
          const latest = await tx.fileRecord.aggregate({
            _max: { version: true },
            where: {
              relatedEntityType: UPLOADED_RELATED_FILE_ENTITY_TYPE,
              relatedEntityId: dto.entityId,
              documentType: "RELATED_DOCUMENT"
            }
          });
          const version = (latest._max.version ?? 0) + 1;
          await tx.fileRecord.create({
            data: {
              id: uploadPlan.fileId,
              relatedEntityType: UPLOADED_RELATED_FILE_ENTITY_TYPE,
              relatedEntityId: dto.entityId,
              filePurpose: "RELATED_DOCUMENT",
              documentType: "RELATED_DOCUMENT",
              version,
              originalFileName: uploadPlan.fileName,
              description: dto.note?.trim() ? dto.note.trim().slice(0, 500) : null,
              mimeType: uploadPlan.mimeType,
              sizeBytes: uploadPlan.sizeBytes,
              storageBucket: this.fileConfig.bucketName ?? "rtms-files",
              storageObjectKey: uploadPlan.objectKey,
              uploadedById: currentActor.id,
              status: "active"
            } as never
          });
          createdFileRecordId = uploadPlan.fileId;
        }

        const created = (await tx.relatedDocument.create({
          data: {
            entityType: dto.entityType,
            entityId: dto.entityId,
            documentKind: dto.documentKind,
            title: dto.title.trim(),
            documentNumber: dto.documentNumber?.trim() || null,
            issuingAuthority: dto.issuingAuthority?.trim() || null,
            issuedDate: toDate(dto.issuedDate),
            note: dto.note?.trim() || null,
            scientificDocumentId: dto.scientificDocumentId ?? null,
            fileRecordId: createdFileRecordId,
            status: "ACTIVE",
            createdById: currentActor.id
          },
          include: RELATED_DOCUMENT_INCLUDE
        })) as RelatedDocumentRow;

        const txAny = tx as unknown as {
          user?: { findMany?: unknown };
          userNotification?: { createMany?: unknown };
        };
        if (
          IMPORTANT_RELATED_DOCUMENT_KINDS.has(created.documentKind) &&
          typeof txAny.user?.findMany === "function" &&
          typeof txAny.userNotification?.createMany === "function"
        ) {
          const recipientIds = await this.resolveNotificationRecipientIds(txClient, created.entityType, created.entityId);
          await notifyUsers(tx, {
            userIds: recipientIds,
            exclude: [currentActor.id],
            type: "related-document.created",
            title: `Văn bản mới: ${created.title}`,
            body: access.entityTitle,
            link: access.entityLink,
            sourceType: "related_document",
            sourceId: created.id,
            idempotencyKey: `related-document:${created.id}:created`
          });
        }

        return { created, access, currentActor };
      })
    );

    this.realtime?.publish({
      eventId: randomUUID(),
      type: "related_document.changed",
      scope: "related_document",
      entityType: result.created.entityType as RelatedDocumentEntityType,
      entityId: result.created.entityId,
      documentId: result.created.id,
      action: "created",
      title: result.created.title,
      documentKind: result.created.documentKind,
      status: result.created.status,
      actorId: result.currentActor.id,
      actorName: result.currentActor.displayName,
      occurredAt: new Date().toISOString()
    });

    await this.auditLog.record({
      action: "create-related-document",
      result: "success",
      actorId: result.currentActor.id,
      targetEntity: "related-document",
      targetEntityId: result.created.id,
      username: result.currentActor.username,
      reason: `${dto.entityType}:${dto.entityId} kind=${dto.documentKind}`,
      afterFacts: {
        entityType: result.created.entityType,
        entityId: result.created.entityId,
        documentKind: result.created.documentKind,
        scientificDocumentId: result.created.scientificDocumentId,
        fileRecordId: result.created.fileRecordId
      }
    });

    return this.toView(result.created, result.currentActor, result.access);
  }

  async updateRelatedDocument(actor: SafeUserContext, id: string, dto: UpdateRelatedDocumentDto): Promise<RelatedDocumentView> {
    const result = await this.prisma.$transaction(async (tx) => {
      const txClient = (tx as unknown) === this.prisma ? this.prisma : joinedTransaction(tx);
      const currentActor = await this.loadCurrentActor(txClient, actor, true);
      const existing = (await tx.relatedDocument.findFirst({
        where: { id, deletedAt: null },
        include: RELATED_DOCUMENT_INCLUDE
      })) as RelatedDocumentRow | null;
      if (!existing) {
        throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
      }
      await this.lockEntityRow(txClient, existing.entityType, existing.entityId);
      const access = await this.resolveEntityAccess(txClient, currentActor, existing.entityType, existing.entityId);
      if (!access?.readable) {
        throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
      }
      if (!access.canWrite) {
        throw new ForbiddenException({
          code: "ACTION_NOT_GRANTED",
          message: "Không có quyền chỉnh sửa văn bản liên quan của đối tượng này."
        });
      }

      const data: Record<string, unknown> = {};
      if (dto.documentKind !== undefined) data.documentKind = dto.documentKind;
      if (dto.title !== undefined) data.title = dto.title.trim();
      if (dto.documentNumber !== undefined) data.documentNumber = dto.documentNumber.trim() || null;
      if (dto.issuingAuthority !== undefined) data.issuingAuthority = dto.issuingAuthority.trim() || null;
      if (dto.issuedDate !== undefined) data.issuedDate = toDate(dto.issuedDate);
      if (dto.note !== undefined) data.note = dto.note.trim() || null;
      if (dto.status !== undefined) data.status = dto.status;

      let updated: RelatedDocumentRow;
      try {
        updated = (await tx.relatedDocument.update({
          where: { id, deletedAt: null },
          data,
          include: RELATED_DOCUMENT_INCLUDE
        })) as RelatedDocumentRow;
      } catch (error) {
        if ((error as { code?: string } | null)?.code === "P2025") {
          throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
        }
        throw error;
      }

      return { existing, updated, access, currentActor };
    });

    this.realtime?.publish({
      eventId: randomUUID(),
      type: "related_document.changed",
      scope: "related_document",
      entityType: result.updated.entityType as RelatedDocumentEntityType,
      entityId: result.updated.entityId,
      documentId: result.updated.id,
      action: "updated",
      title: result.updated.title,
      documentKind: result.updated.documentKind,
      status: result.updated.status,
      actorId: result.currentActor.id,
      actorName: result.currentActor.displayName,
      occurredAt: new Date().toISOString()
    });

    await this.auditLog.record({
      action: "update-related-document",
      result: "success",
      actorId: result.currentActor.id,
      targetEntity: "related-document",
      targetEntityId: result.updated.id,
      username: result.currentActor.username,
      reason: `${result.updated.entityType}:${result.updated.entityId}`,
      beforeFacts: {
        title: result.existing.title,
        documentKind: result.existing.documentKind,
        status: result.existing.status
      },
      afterFacts: {
        title: result.updated.title,
        documentKind: result.updated.documentKind,
        status: result.updated.status
      }
    });

    return this.toView(result.updated, result.currentActor, result.access);
  }

  async deleteRelatedDocument(actor: SafeUserContext, id: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const txClient = (tx as unknown) === this.prisma ? this.prisma : joinedTransaction(tx);
      const currentActor = await this.loadCurrentActor(txClient, actor, true);
      const existing = (await tx.relatedDocument.findFirst({
        where: { id, deletedAt: null },
        select: {
          id: true,
          entityType: true,
          entityId: true,
          documentKind: true,
          title: true,
          fileRecordId: true,
          fileRecord: { select: { id: true, relatedEntityType: true, filePurpose: true, deletedAt: true } }
        }
      })) as {
        id: string;
        entityType: string;
        entityId: string;
        documentKind: string;
        title: string;
        fileRecordId: string | null;
        fileRecord?: { id: string; relatedEntityType: string; filePurpose: string; deletedAt: Date | null } | null;
      } | null;
      if (!existing) {
        throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
      }
      await this.lockEntityRow(txClient, existing.entityType, existing.entityId);
      const access = await this.resolveEntityAccess(txClient, currentActor, existing.entityType, existing.entityId);
      if (!access?.readable) {
        throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
      }
      if (!access.canWrite) {
        throw new ForbiddenException({
          code: "ACTION_NOT_GRANTED",
          message: "Không có quyền xoá văn bản liên quan của đối tượng này."
        });
      }

      const now = new Date();
      let deleted;
      try {
        deleted = await tx.relatedDocument.update({
          where: { id, deletedAt: null },
          data: {
            status: "DELETED",
            deletedAt: now
          }
        });
      } catch (error) {
        if ((error as { code?: string } | null)?.code === "P2025") {
          throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
        }
        throw error;
      }

      if (
        existing.fileRecordId &&
        existing.fileRecord?.relatedEntityType === UPLOADED_RELATED_FILE_ENTITY_TYPE &&
        existing.fileRecord.filePurpose === "RELATED_DOCUMENT" &&
        !existing.fileRecord.deletedAt
      ) {
        const remainingLinks = await tx.relatedDocument.count({
          where: { fileRecordId: existing.fileRecordId, deletedAt: null, id: { not: existing.id } }
        });
        if (remainingLinks === 0) {
          await tx.fileRecord.updateMany({
            where: { id: existing.fileRecordId, deletedAt: null },
            data: { status: "deleted", deletedAt: now }
          });
        }
      }

      return { deleted, currentActor };
    });

    this.realtime?.publish({
      eventId: randomUUID(),
      type: "related_document.changed",
      scope: "related_document",
      entityType: result.deleted.entityType as RelatedDocumentEntityType,
      entityId: result.deleted.entityId,
      documentId: result.deleted.id,
      action: "deleted",
      title: result.deleted.title,
      documentKind: result.deleted.documentKind,
      status: result.deleted.status,
      actorId: result.currentActor.id,
      actorName: result.currentActor.displayName,
      occurredAt: new Date().toISOString()
    });

    await this.auditLog.record({
      action: "delete-related-document",
      result: "success",
      actorId: result.currentActor.id,
      targetEntity: "related-document",
      targetEntityId: result.deleted.id,
      username: result.currentActor.username,
      reason: `${result.deleted.entityType}:${result.deleted.entityId} (${result.deleted.title})`
    });

    return { success: true, id: result.deleted.id };
  }

  async downloadRelatedDocument(actor: SafeUserContext, id: string) {
    const record = (await this.prisma.relatedDocument.findFirst({
      where: { id, deletedAt: null },
      include: RELATED_DOCUMENT_INCLUDE
    })) as RelatedDocumentRow | null;
    if (!record) {
      throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
    }
    const access = await this.resolveEntityAccess(this.prisma, actor, record.entityType, record.entityId);
    if (!access?.readable) {
      throw new NotFoundException({ message: "Không tìm thấy văn bản liên quan." });
    }

    let source: { storageObjectKey: string; fileName: string; mimeType: string; sizeBytes: number } | null = null;
    if (record.fileRecordId && record.fileRecord) {
      const file = record.fileRecord;
      if (
        file.status === "active" &&
        !file.deletedAt &&
        file.filePurpose !== FUNDING_VOUCHER_PURPOSE &&
        !(record.entityType === RESEARCH_PROPOSAL_ENTITY_TYPE && EVALUATION_FILE_PURPOSES.includes(file.filePurpose))
      ) {
        source = {
          storageObjectKey: file.storageObjectKey,
          fileName: file.originalFileName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes
        };
      }
    } else if (record.scientificDocumentId && record.scientificDocument) {
      const doc = record.scientificDocument;
      if (!doc.deletedAt && (this.canManageRepository(actor) || doc.status === "ACTIVE")) {
        source = {
          storageObjectKey: doc.storageObjectKey,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          sizeBytes: doc.fileSize
        };
      }
    }

    if (!source) {
      throw new NotFoundException({ message: "Không tìm thấy tệp văn bản liên quan." });
    }

    let stream: Awaited<ReturnType<ObjectStorage["getObject"]>>;
    try {
      stream = await this.storage.getObject(source.storageObjectKey);
    } catch (error) {
      throw storageReadFailure(error);
    }

    try {
      await this.auditLog.record({
        action: "download-related-document",
        result: "success",
        actorId: actor.id,
        targetEntity: "related-document",
        targetEntityId: record.id,
        username: actor.username,
        reason: `${record.entityType}:${record.entityId} (${source.fileName})`
      });
    } catch (error) {
      if (stream instanceof Readable && !stream.destroyed) {
        stream.destroy();
      }
      throw error;
    }

    return {
      stream,
      fileName: source.fileName,
      mimeType: source.mimeType,
      size: source.sizeBytes
    };
  }

  private toView(record: RelatedDocumentRow, actor: SafeUserContext, access: EntityAccessContext): RelatedDocumentView {
    const sciDoc = record.scientificDocument;
    const sciDocVisible =
      sciDoc &&
      !sciDoc.deletedAt &&
      (this.canManageRepository(actor) || sciDoc.status === "ACTIVE");

    const fileRec = record.fileRecord;
    const fileVisible = fileRec && fileRec.status === "active" && !fileRec.deletedAt;

    return {
      id: record.id,
      entityType: record.entityType,
      entityId: record.entityId,
      entityCode: access.entityCode,
      entityTitle: access.entityTitle,
      entityLink: access.entityLink,
      documentKind: record.documentKind,
      title: record.title,
      documentNumber: record.documentNumber ?? null,
      issuingAuthority: record.issuingAuthority ?? null,
      issuedDate: record.issuedDate ? record.issuedDate.toISOString() : null,
      note: record.note ?? null,
      status: record.status,
      sourceMode: record.scientificDocumentId ? "SCIENTIFIC_DOCUMENT" : "UPLOADED_FILE",
      scientificDocument: sciDocVisible
        ? {
            id: sciDoc.id,
            documentNumber: sciDoc.documentNumber,
            title: sciDoc.title,
            category: sciDoc.category,
            status: sciDoc.status,
            fileName: sciDoc.fileName,
            fileSize: sciDoc.fileSize,
            mimeType: sciDoc.mimeType
          }
        : null,
      fileRecord: fileVisible
        ? {
            id: fileRec.id,
            fileName: fileRec.originalFileName,
            fileSize: fileRec.sizeBytes,
            mimeType: fileRec.mimeType
          }
        : null,
      canEdit: access.canWrite,
      canDelete: access.canWrite,
      createdBy: access.redactCreator
        ? { id: "", displayName: "" }
        : {
            id: record.createdBy?.id ?? record.createdById,
            displayName: record.createdBy?.displayName ?? ""
          },
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString()
    };
  }

  private async resolveNotificationRecipientIds(client: PrismaService, entityType: string, entityId: string): Promise<string[]> {
    const now = new Date();
    const activeWindow = {
      status: "ACTIVE",
      effectiveFrom: { lte: now },
      OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }]
    };

    if (entityType === APPROVED_PROJECT_ENTITY_TYPE) {
      const [members, officers] = await Promise.all([
        typeof client.approvedProjectMember?.findMany === "function"
          ? client.approvedProjectMember.findMany({
              where: { projectId: entityId, userId: { not: null }, ...activeWindow },
              select: { userId: true }
            })
          : [],
        typeof client.projectManagementOfficer?.findMany === "function"
          ? client.projectManagementOfficer.findMany({
              where: { projectId: entityId, ...activeWindow },
              select: { officerUserId: true }
            })
          : []
      ]);
      return [
        ...members.map((m) => m.userId).filter((id): id is string => Boolean(id)),
        ...officers.map((o) => o.officerUserId)
      ];
    }

    if (entityType === RESEARCH_PROPOSAL_ENTITY_TYPE) {
      const [proposal, members, officers] = await Promise.all([
        typeof client.researchProposal?.findUnique === "function"
          ? client.researchProposal.findUnique({ where: { id: entityId }, select: { ownerId: true } })
          : null,
        typeof client.proposalMember?.findMany === "function"
          ? client.proposalMember.findMany({
              where: { proposalId: entityId, userId: { not: null }, ...activeWindow },
              select: { userId: true }
            })
          : [],
        typeof client.proposalManagementOfficer?.findMany === "function"
          ? client.proposalManagementOfficer.findMany({
              where: { proposalId: entityId, ...activeWindow },
              select: { officerUserId: true }
            })
          : []
      ]);
      return [
        ...(proposal?.ownerId ? [proposal.ownerId] : []),
        ...members.map((m) => m.userId).filter((id): id is string => Boolean(id)),
        ...officers.map((o) => o.officerUserId)
      ];
    }

    if (entityType === SCIENTIFIC_CONFERENCE_ENTITY_TYPE) {
      const conference =
        typeof client.scientificConference?.findUnique === "function"
          ? await client.scientificConference.findUnique({
              where: { id: entityId },
              select: { status: true }
            })
          : null;
      const [officers, invitations] = await Promise.all([
        typeof client.conferenceOfficer?.findMany === "function"
          ? client.conferenceOfficer.findMany({
              where: { conferenceId: entityId, revokedAt: null },
              select: { userId: true }
            })
          : [],
        conference?.status !== "draft" && typeof client.conferenceInvitation?.findMany === "function"
          ? client.conferenceInvitation.findMany({
              where: { conferenceId: entityId, userId: { not: null }, status: { in: ["sent", "accepted"] } },
              select: { userId: true }
            })
          : []
      ]);
      return [
        ...officers.map((o) => o.userId),
        ...invitations.map((inv) => inv.userId).filter((id): id is string => Boolean(id))
      ];
    }

    return [];
  }

  private async withObjectCleanup<T>(objectKey: string | null, write: () => Promise<T>) {
    try {
      return await write();
    } catch (error) {
      if (objectKey) {
        await this.storage.deleteObject?.(objectKey).catch(() => undefined);
      }
      throw error;
    }
  }
}
