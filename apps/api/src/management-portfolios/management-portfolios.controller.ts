import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import type { RequestWithCurrentUser } from "../proposals-shared/proposal-types.js";
import {
  createManagementPortfolioPipe,
  type CreateManagementPortfolioDto
} from "./management-portfolios.dto.js";
import { ManagementPortfoliosService } from "./management-portfolios.service.js";

@Controller("api/v1/management-portfolios")
@UseGuards(SessionAuthGuard)
@ApiTags("Management Portfolios")
export class ManagementPortfoliosController {
  constructor(private readonly managementPortfoliosService: ManagementPortfoliosService) {}

  @Get()
  async list(@Req() request: RequestWithCurrentUser) {
    return this.managementPortfoliosService.list(request.currentUser!);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Req() request: RequestWithCurrentUser,
    @Body(createManagementPortfolioPipe) body: CreateManagementPortfolioDto
  ) {
    return this.managementPortfoliosService.create(request.currentUser!, body);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async revoke(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return this.managementPortfoliosService.revoke(request.currentUser!, id);
  }

  @Post("assign-unassigned")
  @HttpCode(HttpStatus.OK)
  async assignUnassigned(@Req() request: RequestWithCurrentUser) {
    return this.managementPortfoliosService.assignUnassigned(request.currentUser!);
  }
}
