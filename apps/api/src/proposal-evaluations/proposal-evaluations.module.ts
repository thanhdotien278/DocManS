import { Module } from "@nestjs/common";
import { AuditLogService } from "../auth/audit-log.service.js";
import { AuthModule } from "../auth/auth.module.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { ProposalReviewAccessService } from "../proposals-shared/proposal-review-access.service.js";
import { ProposalParticipationService } from "../research-proposals/proposal-participation.service.js";
import { ProposalDecisionsService } from "./proposal-decisions.service.js";
import { ProposalEvaluationCouncilService } from "./proposal-evaluation-council.service.js";
import { ProposalEvaluationSummaryService } from "./proposal-evaluation-summary.service.js";
import { ProposalEvaluationsController } from "./proposal-evaluations.controller.js";
import { ProposalReviewAssignmentsService } from "./proposal-review-assignments.service.js";
import { ProposalReviewsService } from "./proposal-reviews.service.js";

@Module({
  imports: [AuthModule],
  controllers: [ProposalEvaluationsController],
  providers: [
    PrismaService,
    AuditLogService,
    ProposalParticipationService,
    ProposalReviewAccessService,
    ProposalReviewAssignmentsService,
    ProposalReviewsService,
    ProposalEvaluationSummaryService,
    ProposalEvaluationCouncilService,
    ProposalDecisionsService
  ],
  exports: [ProposalReviewAccessService, ProposalReviewAssignmentsService]
})
export class ProposalEvaluationsModule {}
