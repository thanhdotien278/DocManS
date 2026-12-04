import { Module } from "@nestjs/common";
import { ApprovedProjectsService } from "../approved-projects/approved-projects.service.js";
import { AuditLogService } from "../auth/audit-log.service.js";
import { AuthModule } from "../auth/auth.module.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { ProposalManagementOfficerService } from "../proposals-shared/proposal-management-officer.service.js";
import { ProposalReviewAccessService } from "../proposals-shared/proposal-review-access.service.js";
import { ProposalParticipationService } from "../research-proposals/proposal-participation.service.js";
import { DocumentRealtimeController } from "./document-realtime.controller.js";
import { DocumentRealtimeService } from "./document-realtime.service.js";

@Module({
  imports: [AuthModule],
  controllers: [DocumentRealtimeController],
  providers: [
    PrismaService,
    AuditLogService,
    ProposalParticipationService,
    ProposalReviewAccessService,
    ProposalManagementOfficerService,
    ApprovedProjectsService,
    DocumentRealtimeService
  ],
  exports: [DocumentRealtimeService]
})
export class DocumentRealtimeModule {}
