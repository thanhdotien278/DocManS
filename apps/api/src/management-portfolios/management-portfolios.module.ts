import { Module } from "@nestjs/common";
import { AuditLogService } from "../auth/audit-log.service.js";
import { AuthModule } from "../auth/auth.module.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { ManagementPortfoliosController } from "./management-portfolios.controller.js";
import { ManagementPortfoliosService } from "./management-portfolios.service.js";

@Module({
  imports: [AuthModule],
  controllers: [ManagementPortfoliosController],
  providers: [ManagementPortfoliosService, AuditLogService, PrismaService],
  exports: [ManagementPortfoliosService]
})
export class ManagementPortfoliosModule {}
