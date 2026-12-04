import { Module } from "@nestjs/common";
import { ApprovedProjectsService } from "../approved-projects/approved-projects.service.js";
import { AuditLogService } from "../auth/audit-log.service.js";
import { AuthModule } from "../auth/auth.module.js";
import { DocumentRealtimeModule } from "../document-realtime/document-realtime.module.js";
import { DocumentRealtimeService } from "../document-realtime/document-realtime.service.js";
import { MinioObjectStorageService } from "../infrastructure/minio/minio-object-storage.service.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import type { FileModuleConfig } from "../modules/files/file-validation.js";
import { ProposalManagementOfficerService } from "../proposals-shared/proposal-management-officer.service.js";
import { ProposalReviewAccessService } from "../proposals-shared/proposal-review-access.service.js";
import { ProposalParticipationService } from "../research-proposals/proposal-participation.service.js";
import { ResearchProposalsService } from "../research-proposals/research-proposals.service.js";
import { RelatedDocumentsController } from "./related-documents.controller.js";
import { RelatedDocumentsService } from "./related-documents.service.js";

@Module({
  imports: [AuthModule, DocumentRealtimeModule],
  controllers: [RelatedDocumentsController],
  providers: [
    PrismaService,
    AuditLogService,
    MinioObjectStorageService,
    ProposalParticipationService,
    ProposalReviewAccessService,
    ProposalManagementOfficerService,
    ApprovedProjectsService,
    ResearchProposalsService,
    {
      provide: RelatedDocumentsService,
      useFactory: (
        prisma: PrismaService,
        auditLog: AuditLogService,
        storage: MinioObjectStorageService,
        approvedProjects: ApprovedProjectsService,
        researchProposals: ResearchProposalsService,
        fileConfig?: FileModuleConfig,
        realtime?: DocumentRealtimeService
      ) => new RelatedDocumentsService(prisma, auditLog, storage, approvedProjects, researchProposals, fileConfig, realtime),
      inject: [
        PrismaService,
        AuditLogService,
        MinioObjectStorageService,
        ApprovedProjectsService,
        ResearchProposalsService,
        { token: "RELATED_DOCUMENTS_FILE_CONFIG", optional: true },
        { token: DocumentRealtimeService, optional: true }
      ]
    }
  ],
  exports: [RelatedDocumentsService]
})
export class RelatedDocumentsModule {}
