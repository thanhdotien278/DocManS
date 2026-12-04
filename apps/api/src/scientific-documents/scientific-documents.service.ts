import { randomUUID } from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { AuditLogService } from "../auth/audit-log.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import { DocumentRealtimeService } from "../document-realtime/document-realtime.service.js";
import { storageReadFailure, type ObjectStorage } from "../infrastructure/minio/minio-object-storage.service.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { assertValidUpload, defaultFileConfig, readMaxUploadBytes, type FileModuleConfig } from "../modules/files/file-validation.js";
import { notifyUsers } from "../notifications/notification-events.js";
import type {
  CreateScientificDocumentDto,
  QueryScientificDocumentsDto,
  UpdateScientificDocumentDto,
  UploadedDocumentFile
} from "./scientific-documents.dto.js";

const MANAGER_ROLES: string[] = ["RESEARCH_MANAGEMENT_STAFF", "RESEARCH_BOARD_HEAD", "RESEARCH_MANAGEMENT_HEAD", "SYSTEM_ADMIN"];
const NOTIFIABLE_DOCUMENT_CATEGORIES = new Set(["PLAN", "LAW_REGULATION", "INTERNAL_REGULATION"]);
const DOCUMENT_INCLUDE = {
  createdBy: {
    select: {
      id: true,
      displayName: true,
      username: true,
      unit: true
    }
  },
  organizationUnit: {
    select: {
      id: true,
      code: true,
      name: true
    }
  }
} as const;

const VERSION_SELECT = {
  id: true,
  versionNumber: true,
  fileName: true,
  fileSize: true,
  mimeType: true,
  changeNote: true,
  uploadedAt: true,
  uploadedBy: {
    select: {
      id: true,
      displayName: true,
      username: true
    }
  }
} as const;

/** Ngày từ DTO đã kiểm tra: chuỗi rỗng = xoá ngày. */
function toDate(value: string | undefined) {
  return value ? new Date(value) : null;
}

@Injectable()
export class ScientificDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly storage: ObjectStorage,
    @Optional() @Inject("SCIENTIFIC_DOCUMENTS_FILE_CONFIG") private readonly fileConfig: FileModuleConfig = defaultFileConfig(),
    @Optional() private readonly realtime?: DocumentRealtimeService
  ) {}

  private canManage(actor: SafeUserContext) {
    return MANAGER_ROLES.includes(actor.systemRole);
  }

  /** Chặn lộ sự tồn tại của văn bản đã ngừng hiệu lực đối với người dùng không thuộc nhóm quản lý. */
  private readableWhere(actor: SafeUserContext, id: string) {
    return this.canManage(actor) ? { id, deletedAt: null } : { id, deletedAt: null, status: "ACTIVE" };
  }

  private isReplacementVisible(
    actor: SafeUserContext,
    replacement: { status: string; deletedAt: Date | null }
  ) {
    return !replacement.deletedAt && (this.canManage(actor) || replacement.status === "ACTIVE");
  }

  private async validateRelations(
    client: Pick<Prisma.TransactionClient, "organizationUnit" | "scientificDocument">,
    documentId: string | null,
    organizationUnitId?: string | null,
    replacedByDocumentId?: string | null
  ) {
    if (organizationUnitId) {
      const unit = await client.organizationUnit.findUnique({
        where: { id: organizationUnitId },
        select: { id: true }
      });
      if (!unit) {
        throw new BadRequestException({ message: "Đơn vị áp dụng không tồn tại." });
      }
    }
    if (replacedByDocumentId) {
      if (documentId && replacedByDocumentId === documentId) {
        throw new BadRequestException({ message: "Văn bản thay thế không được trùng với chính văn bản hiện tại." });
      }
      const visited = new Set<string>(documentId ? [documentId] : []);
      let currentId: string | null = replacedByDocumentId;
      while (currentId) {
        if (visited.has(currentId)) {
          throw new BadRequestException({ message: "Chuỗi văn bản thay thế không được tạo vòng lặp." });
        }
        visited.add(currentId);
        const target: { id: string; replacedByDocumentId?: string | null } | null =
          await client.scientificDocument.findFirst({
            where: { id: currentId, deletedAt: null },
            select: { id: true, replacedByDocumentId: true }
          });
        if (!target) {
          if (currentId === replacedByDocumentId) {
            throw new BadRequestException({ message: "Văn bản thay thế không tồn tại hoặc đã bị xoá." });
          }
          break;
        }
        currentId = target.replacedByDocumentId ?? null;
      }
    }
  }

  assertCanManage(actor: SafeUserContext) {
    if (!this.canManage(actor)) {
      throw new ForbiddenException({
        message: "Chỉ nhà quản lý khoa học hoặc quản trị hệ thống mới có quyền quản lý văn bản, biểu mẫu."
      });
    }
  }

  async listDocuments(actor: SafeUserContext, query: QueryScientificDocumentsDto) {
    const where: Record<string, unknown> = {
      deletedAt: null
    };

    if (query.category && query.category !== "ALL") {
      where.category = query.category;
    }

    // Văn bản hết hiệu lực chỉ hiện cho người quản lý; người dùng khác luôn chỉ thấy văn bản đang hiệu lực.
    where.status = query.status && this.canManage(actor) ? query.status : "ACTIVE";

    if (query.planYear !== undefined) {
      where.planYear = query.planYear;
    }
    if (query.organizationUnitId?.trim()) {
      where.organizationUnitId = query.organizationUnitId.trim();
    }
    if (query.issuingAuthority?.trim()) {
      where.issuingAuthority = { contains: query.issuingAuthority.trim(), mode: "insensitive" };
    }

    if (query.search?.trim()) {
      const searchTerm = query.search.trim();
      where.OR = [
        { title: { contains: searchTerm, mode: "insensitive" } },
        { documentNumber: { contains: searchTerm, mode: "insensitive" } },
        { issuingAuthority: { contains: searchTerm, mode: "insensitive" } },
        { description: { contains: searchTerm, mode: "insensitive" } }
      ];
    }

    const documents = await this.prisma.scientificDocument.findMany({
      where,
      include: {
        ...DOCUMENT_INCLUDE,
        replacedBy: {
          select: {
            id: true,
            status: true,
            deletedAt: true
          }
        },
        _count: {
          select: { versions: true }
        }
      },
      orderBy: [
        { issuedDate: "desc" },
        { createdAt: "desc" }
      ]
    });

    return documents.map((doc) => {
      const { _count, replacedBy, ...rest } = doc as typeof doc & {
        _count?: { versions?: number };
        replacedBy?: { id: string; status: string; deletedAt: Date | null } | null;
      };
      const replacedByDocumentId =
        replacedBy === undefined
          ? doc.replacedByDocumentId
          : replacedBy && this.isReplacementVisible(actor, replacedBy)
            ? doc.replacedByDocumentId
            : null;
      return {
        ...rest,
        replacedByDocumentId,
        versionCount: _count?.versions ?? doc.version ?? 1
      };
    });
  }

  async getDocument(actor: SafeUserContext, id: string) {
    const doc = await this.prisma.scientificDocument.findFirst({
      where: this.readableWhere(actor, id),
      include: {
        ...DOCUMENT_INCLUDE,
        replacedBy: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
            status: true,
            deletedAt: true
          }
        },
        versions: {
          orderBy: { versionNumber: "desc" },
          select: VERSION_SELECT
        }
      }
    });

    if (!doc) {
      throw new NotFoundException({ message: "Không tìm thấy văn bản hoặc biểu mẫu." });
    }

    const docWithRelations = doc as typeof doc & {
      replacedBy?: { id: string; documentNumber: string; title: string; status: string; deletedAt: Date | null } | null;
      versions?: Array<unknown>;
    };
    const replacedBy =
      docWithRelations.replacedBy && this.isReplacementVisible(actor, docWithRelations.replacedBy)
        ? {
            id: docWithRelations.replacedBy.id,
            documentNumber: docWithRelations.replacedBy.documentNumber,
            title: docWithRelations.replacedBy.title
          }
        : null;
    const replacedByDocumentId =
      docWithRelations.replacedBy === undefined
        ? doc.replacedByDocumentId
        : replacedBy
          ? doc.replacedByDocumentId
          : null;

    return {
      ...doc,
      replacedBy,
      replacedByDocumentId,
      versionCount: docWithRelations.versions?.length ?? doc.version ?? 1
    };
  }

  async createDocument(
    actor: SafeUserContext,
    dto: CreateScientificDocumentDto,
    file?: UploadedDocumentFile
  ) {
    this.assertCanManage(actor);

    if (!dto.title?.trim()) {
      throw new BadRequestException({ message: "Tiêu đề văn bản không được để trống." });
    }
    if (!dto.documentNumber?.trim()) {
      throw new BadRequestException({ message: "Số hiệu văn bản không được để trống." });
    }
    if (!dto.category?.trim()) {
      throw new BadRequestException({ message: "Phân loại văn bản không được để trống." });
    }
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException({ message: "Vui lòng đính kèm tệp văn bản / biểu mẫu." });
    }

    const docId = randomUUID();
    const organizationUnitId = dto.organizationUnitId?.trim() || null;
    const replacedByDocumentId = dto.replacedByDocumentId?.trim() || null;
    await this.validateRelations(this.prisma, docId, organizationUnitId, replacedByDocumentId);

    const stored = await this.storeFile(docId, file);
    const { fileName: safeOriginalName, objectKey } = stored;

    const issuedDate = toDate(dto.issuedDate);
    const effectiveDate = toDate(dto.effectiveDate);
    const expiryDate = toDate(dto.expiryDate);

    const created = await this.withObjectCleanup(objectKey, () =>
      this.prisma.$transaction(async (tx) => {
        await this.validateRelations(tx, docId, organizationUnitId, replacedByDocumentId);
        const doc = await tx.scientificDocument.create({
          data: {
            id: docId,
            documentNumber: dto.documentNumber.trim(),
            title: dto.title.trim(),
            category: dto.category.trim(),
            issuingAuthority: dto.issuingAuthority?.trim() || null,
            issuedDate,
            effectiveDate,
            expiryDate,
            planYear: dto.planYear ?? null,
            version: 1,
            organizationUnitId,
            replacedByDocumentId,
            description: dto.description?.trim() || null,
            status: "ACTIVE",
            fileName: safeOriginalName,
            fileSize: file.size,
            mimeType: file.mimetype,
            storageObjectKey: objectKey,
            createdById: actor.id
          },
          include: DOCUMENT_INCLUDE
        });
        const initialVersion = await tx.scientificDocumentVersion.create({
          data: {
            documentId: doc.id,
            versionNumber: 1,
            fileName: safeOriginalName,
            fileSize: file.size,
            mimeType: file.mimetype,
            storageObjectKey: objectKey,
            changeNote: dto.changeNote?.trim() || null,
            uploadedById: actor.id
          },
          select: VERSION_SELECT
        });
        const txAny = tx as unknown as {
          user?: { findMany?: (args: unknown) => Promise<Array<{ id: string }>> };
          userNotification?: { createMany?: unknown };
        };
        if (
          NOTIFIABLE_DOCUMENT_CATEGORIES.has(doc.category) &&
          typeof txAny.user?.findMany === "function" &&
          typeof txAny.userNotification?.createMany === "function"
        ) {
          const recipients = await tx.user.findMany({
            where: { status: "active", id: { not: actor.id } },
            select: { id: true }
          });
          await notifyUsers(tx as never, {
            userIds: recipients.map((user) => user.id),
            exclude: [actor.id],
            type: "scientific-document.published",
            title: `Ban hành văn bản mới: ${doc.documentNumber}`,
            body: doc.title,
            link: "/documents",
            sourceType: "scientific_document",
            sourceId: doc.id,
            idempotencyKey: `scientific-document:${doc.id}:v1`
          });
        }
        return {
          ...doc,
          versionCount: 1,
          versions: initialVersion ? [initialVersion] : []
        };
      })
    );

    this.realtime?.publish({
      eventId: randomUUID(),
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: created.id,
      documentId: created.id,
      action: "created",
      title: created.title,
      category: created.category,
      status: created.status,
      actorId: actor.id,
      actorName: actor.displayName,
      occurredAt: new Date().toISOString()
    });

    await this.auditLog.record({
      action: "create-scientific-document",
      result: "success",
      actorId: actor.id,
      targetEntity: "scientific-document",
      targetEntityId: created.id,
      username: actor.username,
      reason: `Uploaded ${created.category}: ${created.documentNumber}`
    });

    return created;
  }

  async updateDocument(
    actor: SafeUserContext,
    id: string,
    dto: UpdateScientificDocumentDto,
    file?: UploadedDocumentFile
  ) {
    this.assertCanManage(actor);

    if (file !== undefined && (!file.buffer || file.buffer.length === 0)) {
      throw new BadRequestException({ message: "Tệp văn bản tải lên không hợp lệ hoặc rỗng." });
    }
    if (!file && dto.changeNote?.trim()) {
      throw new BadRequestException({ message: "Chỉ được nhập ghi chú phiên bản khi tải lên tệp thay thế mới." });
    }

    const existing = await this.prisma.scientificDocument.findFirst({
      where: { id, deletedAt: null }
    });
    if (!existing) {
      throw new NotFoundException({ message: "Không tìm thấy văn bản để cập nhật." });
    }

    const organizationUnitId = dto.organizationUnitId !== undefined ? (dto.organizationUnitId?.trim() || null) : undefined;
    const replacedByDocumentId = dto.replacedByDocumentId !== undefined ? (dto.replacedByDocumentId?.trim() || null) : undefined;
    await this.validateRelations(this.prisma, id, organizationUnitId, replacedByDocumentId);

    const data: Record<string, unknown> = {};
    if (dto.documentNumber !== undefined) data.documentNumber = dto.documentNumber.trim();
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.category !== undefined) data.category = dto.category.trim();
    if (dto.issuingAuthority !== undefined) data.issuingAuthority = dto.issuingAuthority.trim() || null;
    if (dto.description !== undefined) data.description = dto.description.trim() || null;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.issuedDate !== undefined) data.issuedDate = toDate(dto.issuedDate);
    if (dto.effectiveDate !== undefined) data.effectiveDate = toDate(dto.effectiveDate);
    if (dto.expiryDate !== undefined) data.expiryDate = toDate(dto.expiryDate);
    if (dto.planYear !== undefined) data.planYear = dto.planYear;
    if (organizationUnitId !== undefined) data.organizationUnitId = organizationUnitId;
    if (replacedByDocumentId !== undefined) data.replacedByDocumentId = replacedByDocumentId;

    // Tệp mới luôn có khoá riêng: tệp cũ (kể cả cùng tên) vẫn nằm nguyên trên MinIO, không bị ghi đè.
    let newObjectKey: string | null = null;
    if (file) {
      const stored = await this.storeFile(existing.id, file);
      newObjectKey = stored.objectKey;
      data.fileName = stored.fileName;
      data.fileSize = file.size;
      data.mimeType = file.mimetype;
      data.storageObjectKey = stored.objectKey;
      data.version = { increment: 1 };
    }

    let previousStatus = existing.status;
    const updated = await this.withObjectCleanup(newObjectKey, () =>
      this.prisma.$transaction(async (tx) => {
        const current = await tx.scientificDocument.findFirst({
          where: { id, deletedAt: null },
          select: { id: true, status: true }
        });
        if (!current) {
          throw new NotFoundException({ message: "Không tìm thấy văn bản để cập nhật." });
        }
        previousStatus = current.status;
        await this.validateRelations(tx, id, organizationUnitId, replacedByDocumentId);
        let doc;
        try {
          doc = await tx.scientificDocument.update({
            where: { id, deletedAt: null },
            data,
            include: DOCUMENT_INCLUDE
          });
        } catch (error) {
          if ((error as { code?: string } | null)?.code === "P2025") {
            throw new NotFoundException({ message: "Không tìm thấy văn bản để cập nhật." });
          }
          throw error;
        }
        if (newObjectKey) {
          await tx.scientificDocumentVersion.create({
            data: {
              documentId: doc.id,
              versionNumber: doc.version,
              fileName: doc.fileName,
              fileSize: doc.fileSize,
              mimeType: doc.mimeType,
              storageObjectKey: doc.storageObjectKey,
              changeNote: dto.changeNote?.trim() || null,
              uploadedById: actor.id
            }
          });
        }
        return {
          ...doc,
          versionCount: doc.version ?? 1
        };
      })
    );

    this.realtime?.publish({
      eventId: randomUUID(),
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: updated.id,
      documentId: updated.id,
      action: previousStatus !== updated.status ? "status_changed" : "updated",
      title: updated.title,
      category: updated.category,
      status: updated.status,
      actorId: actor.id,
      actorName: actor.displayName,
      occurredAt: new Date().toISOString()
    });

    await this.auditLog.record({
      action: "update-scientific-document",
      result: "success",
      actorId: actor.id,
      targetEntity: "scientific-document",
      targetEntityId: updated.id,
      username: actor.username,
      reason: `Updated ${updated.category}: ${updated.documentNumber}${newObjectKey ? ` (thay tệp v${updated.version}, bản trước: ${existing.storageObjectKey})` : ""}`
    });

    return updated;
  }

  async deleteDocument(actor: SafeUserContext, id: string) {
    this.assertCanManage(actor);

    const existing = await this.prisma.scientificDocument.findFirst({
      where: { id, deletedAt: null }
    });
    if (!existing) {
      throw new NotFoundException({ message: "Không tìm thấy văn bản để xóa." });
    }

    const deleted = await this.prisma.scientificDocument.update({
      where: { id },
      data: {
        status: "DELETED",
        deletedAt: new Date()
      }
    });

    this.realtime?.publish({
      eventId: randomUUID(),
      type: "document.changed",
      scope: "scientific_document",
      entityType: "scientific_document",
      entityId: deleted.id,
      documentId: deleted.id,
      action: "deleted",
      title: deleted.title,
      category: deleted.category,
      status: deleted.status,
      actorId: actor.id,
      actorName: actor.displayName,
      occurredAt: new Date().toISOString(),
      meta: {
        previousStatus: existing.status
      }
    });

    await this.auditLog.record({
      action: "delete-scientific-document",
      result: "success",
      actorId: actor.id,
      targetEntity: "scientific-document",
      targetEntityId: deleted.id,
      username: actor.username,
      reason: `Deleted ${deleted.category}: ${deleted.documentNumber}`
    });

    return { success: true, id: deleted.id };
  }

  async downloadDocument(actor: SafeUserContext, id: string) {
    const doc = await this.prisma.scientificDocument.findFirst({
      where: this.readableWhere(actor, id)
    });

    if (!doc) {
      throw new NotFoundException({ message: "Không tìm thấy tệp văn bản." });
    }

    return this.streamStoredFile(actor, doc.id, doc, { reason: `Downloaded ${doc.fileName}` });
  }

  async downloadVersion(actor: SafeUserContext, documentId: string, versionId: string) {
    const doc = await this.prisma.scientificDocument.findFirst({
      where: this.readableWhere(actor, documentId),
      select: { id: true }
    });

    if (!doc) {
      throw new NotFoundException({ message: "Không tìm thấy phiên bản văn bản." });
    }

    const version = await this.prisma.scientificDocumentVersion.findFirst({
      where: { id: versionId, documentId: doc.id }
    });

    if (!version) {
      throw new NotFoundException({ message: "Không tìm thấy phiên bản văn bản." });
    }

    return this.streamStoredFile(actor, doc.id, version, {
      reason: `Downloaded v${version.versionNumber}: ${version.fileName}`,
      afterFacts: { versionId: version.id, versionNumber: version.versionNumber }
    });
  }

  private async streamStoredFile(
    actor: SafeUserContext,
    documentId: string,
    file: { fileName: string; mimeType: string; fileSize: number; storageObjectKey: string },
    audit: { reason: string; afterFacts?: Record<string, unknown> }
  ) {
    let stream: Awaited<ReturnType<ObjectStorage["getObject"]>>;
    try {
      stream = await this.storage.getObject(file.storageObjectKey);
    } catch (error) {
      throw storageReadFailure(error);
    }

    try {
      await this.auditLog.record({
        action: "download-scientific-document",
        result: "success",
        actorId: actor.id,
        targetEntity: "scientific-document",
        targetEntityId: documentId,
        username: actor.username,
        reason: audit.reason,
        ...(audit.afterFacts ? { afterFacts: audit.afterFacts } : {})
      });
    } catch (error) {
      if (stream instanceof Readable && !stream.destroyed) {
        stream.destroy();
      }
      throw error;
    }

    return {
      stream,
      fileName: file.fileName,
      mimeType: file.mimeType,
      size: file.fileSize
    };
  }

  /** Kiểm tra tệp theo quy tắc chung rồi lưu dưới khoá UUID (tên gốc chỉ giữ trong CSDL). */
  private async storeFile(documentId: string, file: UploadedDocumentFile) {
    const fileName = typeof file.originalname === "string" ? file.originalname.trim().normalize("NFC") : "";
    if (!fileName || fileName.length > 255) throw new BadRequestException({ message: "Tên tệp không hợp lệ." });
    // Giới hạn dung lượng QT đặt trong tham số hệ thống, không vượt trần triển khai (cùng quy tắc với FilesService).
    const maxFileSizeBytes = await readMaxUploadBytes(this.prisma, this.fileConfig.maxFileSizeBytes);
    assertValidUpload({ fileName, mimeType: file.mimetype, sizeBytes: file.size, content: file.buffer }, { ...this.fileConfig, maxFileSizeBytes });
    const objectKey = `scientific-documents/${documentId}/${randomUUID()}${path.extname(fileName).toLowerCase()}`;
    await this.storage.putObject({ objectKey, content: file.buffer, mimeType: file.mimetype, sizeBytes: file.size });
    return { fileName, objectKey };
  }

  /** Ghi CSDL lỗi thì xoá object vừa tải lên để không để lại tệp mồ côi. */
  private async withObjectCleanup<T>(objectKey: string | null, write: () => Promise<T>) {
    try {
      return await write();
    } catch (error) {
      if (objectKey) await this.storage.deleteObject?.(objectKey).catch(() => undefined);
      throw error;
    }
  }
}
