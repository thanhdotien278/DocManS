import { Module } from "@nestjs/common";
import { AuditLogService } from "../auth/audit-log.service.js";
import { AuthModule } from "../auth/auth.module.js";
import { DocumentRealtimeModule } from "../document-realtime/document-realtime.module.js";
import { DocumentRealtimeService } from "../document-realtime/document-realtime.service.js";
import { MinioObjectStorageService } from "../infrastructure/minio/minio-object-storage.service.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import type { FileModuleConfig } from "../modules/files/file-validation.js";
import { ScientificDocumentsController } from "./scientific-documents.controller.js";
import { ScientificDocumentsService } from "./scientific-documents.service.js";

@Module({
  imports: [AuthModule, DocumentRealtimeModule],
  controllers: [ScientificDocumentsController],
  providers: [
    PrismaService,
    AuditLogService,
    MinioObjectStorageService,
    {
      provide: ScientificDocumentsService,
      useFactory: (
        prisma: PrismaService,
        auditLog: AuditLogService,
        storage: MinioObjectStorageService,
        fileConfig?: FileModuleConfig,
        realtime?: DocumentRealtimeService
      ) => new ScientificDocumentsService(prisma, auditLog, storage, fileConfig, realtime),
      inject: [
        PrismaService,
        AuditLogService,
        MinioObjectStorageService,
        { token: "SCIENTIFIC_DOCUMENTS_FILE_CONFIG", optional: true },
        { token: DocumentRealtimeService, optional: true }
      ]
    }
  ]
})
export class ScientificDocumentsModule {}
