import { Module } from "@nestjs/common";
import { AuditLogService } from "../auth/audit-log.service.js";
import { AuthModule } from "../auth/auth.module.js";
import { MinioObjectStorageService } from "../infrastructure/minio/minio-object-storage.service.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import type { FileModuleConfig } from "../modules/files/file-validation.js";
import { ScientificDocumentsController } from "./scientific-documents.controller.js";
import { ScientificDocumentsService } from "./scientific-documents.service.js";

@Module({
  imports: [AuthModule],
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
        fileConfig?: FileModuleConfig
      ) => new ScientificDocumentsService(prisma, auditLog, storage, fileConfig),
      inject: [
        PrismaService,
        AuditLogService,
        MinioObjectStorageService,
        { token: "SCIENTIFIC_DOCUMENTS_FILE_CONFIG", optional: true }
      ]
    }
  ]
})
export class ScientificDocumentsModule {}
