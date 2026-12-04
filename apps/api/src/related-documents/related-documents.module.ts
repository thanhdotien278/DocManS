import { Module } from "@nestjs/common";
import { ApprovedProjectsModule } from "../approved-projects/approved-projects.module.js";
import { ApprovedProjectsService } from "../approved-projects/approved-projects.service.js";
import { AuditLogService } from "../auth/audit-log.service.js";
import { AuthModule } from "../auth/auth.module.js";
import { MinioObjectStorageService } from "../infrastructure/minio/minio-object-storage.service.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import type { FileModuleConfig } from "../modules/files/file-validation.js";
import { ResearchProposalsModule } from "../research-proposals/research-proposals.module.js";
import { ResearchProposalsService } from "../research-proposals/research-proposals.service.js";
import { RelatedDocumentsController } from "./related-documents.controller.js";
import { RelatedDocumentsService } from "./related-documents.service.js";

@Module({
  imports: [AuthModule, ApprovedProjectsModule, ResearchProposalsModule],
  controllers: [RelatedDocumentsController],
  providers: [
    PrismaService,
    AuditLogService,
    MinioObjectStorageService,
    {
      provide: RelatedDocumentsService,
      useFactory: (
        prisma: PrismaService,
        auditLog: AuditLogService,
        storage: MinioObjectStorageService,
        approvedProjects: ApprovedProjectsService,
        researchProposals: ResearchProposalsService,
        fileConfig?: FileModuleConfig
      ) => new RelatedDocumentsService(prisma, auditLog, storage, approvedProjects, researchProposals, fileConfig),
      inject: [
        PrismaService,
        AuditLogService,
        MinioObjectStorageService,
        ApprovedProjectsService,
        ResearchProposalsService,
        { token: "RELATED_DOCUMENTS_FILE_CONFIG", optional: true }
      ]
    }
  ],
  exports: [RelatedDocumentsService]
})
export class RelatedDocumentsModule {}
