import { Body, Controller, Get, Param, Put, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import { assertSystemAdmin, type RequestWithCurrentUser } from "./admin-access.js";
import { adminRequestPipe } from "./admin-request.pipe.js";
import { AdminConfigService } from "./admin-config.service.js";

const systemParameterPipe = adminRequestPipe({
  key: { maxLength: 80 },
  value: { maxLength: 1000 },
  label: { maxLength: 160 }
});
const notificationTemplatePipe = adminRequestPipe({
  key: { maxLength: 80 },
  subject: { maxLength: 200 },
  body: { maxLength: 4000 }
});

@Controller("api/v1/config")
@UseGuards(SessionAuthGuard)
@ApiTags("Admin - Config")
export class AdminConfigController {
  constructor(private readonly configService: AdminConfigService) {}

  @Get("system-parameters")
  async listSystemParameters(@Req() request: RequestWithCurrentUser) {
    assertSystemAdmin(request.currentUser);
    return { parameters: await this.configService.listSystemParameters() };
  }

  @Put("system-parameters")
  async updateSystemParameter(@Req() request: RequestWithCurrentUser, @Body(systemParameterPipe) body: Record<string, unknown>) {
    const actor = assertSystemAdmin(request.currentUser);
    return { parameter: await this.configService.updateSystemParameter(actor, body as Record<string, unknown>) };
  }

  @Get("council-formation")
  async listCouncilFormation(@Req() request: RequestWithCurrentUser) {
    assertSystemAdmin(request.currentUser);
    return this.configService.listCouncilFormation();
  }

  @Put("council-formation/:councilType")
  async updateCouncilFormation(
    @Req() request: RequestWithCurrentUser,
    @Param("councilType") councilType: string,
    @Body() body: { allowedRoles?: unknown; memberCount?: unknown }
  ) {
    const actor = assertSystemAdmin(request.currentUser);
    return this.configService.updateCouncilFormation(actor, councilType, body ?? {});
  }

  @Get("participant-policy")
  async getParticipantPolicy(@Req() request: RequestWithCurrentUser) {
    assertSystemAdmin(request.currentUser);
    return this.configService.getParticipantPolicy();
  }

  @Put("participant-policy")
  async updateParticipantPolicy(@Req() request: RequestWithCurrentUser, @Body() body: { policy?: unknown }) {
    const actor = assertSystemAdmin(request.currentUser);
    return this.configService.updateParticipantPolicy(actor, body ?? {});
  }

  @Get("notification-templates")
  async listNotificationTemplates(@Req() request: RequestWithCurrentUser) {
    assertSystemAdmin(request.currentUser);
    return { templates: await this.configService.listNotificationTemplates() };
  }

  @Put("notification-templates")
  async updateNotificationTemplate(@Req() request: RequestWithCurrentUser, @Body(notificationTemplatePipe) body: Record<string, unknown>) {
    const actor = assertSystemAdmin(request.currentUser);
    return { template: await this.configService.updateNotificationTemplate(actor, body as Record<string, unknown>) };
  }
}

// Không gắn SessionAuthGuard: tên theme không nhạy cảm và trang đăng nhập cũng cần đọc.
@Controller("api/v1/ui-theme")
@ApiTags("Admin - UI Theme")
export class UiThemeController {
  constructor(private readonly configService: AdminConfigService) {}

  @Get()
  async getUiTheme() {
    return { theme: await this.configService.getUiTheme() };
  }
}
