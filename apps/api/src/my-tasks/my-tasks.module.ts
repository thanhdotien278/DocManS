import { Module } from "@nestjs/common";
import { ApprovalsModule } from "../approvals/approvals.module.js";
import { ApprovedProjectsModule } from "../approved-projects/approved-projects.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { ProposalEvaluationsModule } from "../proposal-evaluations/proposal-evaluations.module.js";
import { ResearchProposalsModule } from "../research-proposals/research-proposals.module.js";
import { MyTasksController } from "./my-tasks.controller.js";
import { MyTasksService } from "./my-tasks.service.js";

@Module({
  imports: [AuthModule, ApprovalsModule, ApprovedProjectsModule, ProposalEvaluationsModule, ResearchProposalsModule],
  controllers: [MyTasksController],
  providers: [MyTasksService, PrismaService]
})
export class MyTasksModule {}
