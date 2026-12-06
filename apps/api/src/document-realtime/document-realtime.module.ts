import { Module } from "@nestjs/common";
import { ApprovedProjectsModule } from "../approved-projects/approved-projects.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { ResearchProposalsModule } from "../research-proposals/research-proposals.module.js";
import { DocumentRealtimeController } from "./document-realtime.controller.js";
import { DocumentRealtimeService } from "./document-realtime.service.js";

@Module({
  imports: [AuthModule, ApprovedProjectsModule, ResearchProposalsModule],
  controllers: [DocumentRealtimeController],
  providers: [
    PrismaService,
    DocumentRealtimeService
  ],
  exports: [DocumentRealtimeService]
})
export class DocumentRealtimeModule {}
