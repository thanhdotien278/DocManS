import { Body, Controller, Get, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import { assertSystemAdmin, type RequestWithCurrentUser } from "./admin-access.js";
import { AdminDashboardService } from "./admin-dashboard.service.js";
import { adminRequestPipe } from "./admin-request.pipe.js";
import { AdminUsersService } from "./admin-users.service.js";

const createUserPipe = adminRequestPipe({
  username: { maxLength: 80 },
  displayName: { maxLength: 160 },
  password: { maxLength: 256 },
  systemRole: { maxLength: 80 },
  organizationUnitId: { maxLength: 80 },
  credentialEmail: { maxLength: 254, optional: true }
});
const updateUserPipe = adminRequestPipe({
  displayName: { maxLength: 160, optional: true },
  systemRole: { maxLength: 80, optional: true },
  organizationUnitId: { maxLength: 80, optional: true },
  status: { maxLength: 40, optional: true },
  credentialEmail: { maxLength: 254, optional: true }
});
const updateUserStatusPipe = adminRequestPipe({ status: { maxLength: 40 } });
const passwordResetPipe = adminRequestPipe({});
const createOrganizationUnitPipe = adminRequestPipe({
  code: { maxLength: 80 },
  name: { maxLength: 160 },
  parentId: { maxLength: 80, optional: true },
  status: { maxLength: 40, optional: true },
  unitType: { maxLength: 40, optional: true }
});
const updateOrganizationUnitPipe = adminRequestPipe({
  code: { maxLength: 80, optional: true },
  name: { maxLength: 160, optional: true },
  parentId: { maxLength: 80, optional: true },
  status: { maxLength: 40, optional: true },
  unitType: { maxLength: 40, optional: true }
});

@Controller("api/v1/users")
@UseGuards(SessionAuthGuard)
@ApiTags("Admin - Users")
export class AdminUsersController {
  constructor(private readonly usersService: AdminUsersService) {}

  @Get()
  async listUsers(@Req() request: RequestWithCurrentUser, @Query() query: Record<string, unknown>) {
    assertSystemAdmin(request.currentUser);
    const users = await this.usersService.listUsers(query);
    return { users, total: users.length };
  }

  @Post()
  async createUser(@Req() request: RequestWithCurrentUser, @Body(createUserPipe) body: Record<string, unknown>) {
    const actor = assertSystemAdmin(request.currentUser);
    return { user: await this.usersService.createUser(actor, body as Record<string, unknown>) };
  }

  @Patch(":id")
  async updateUser(@Req() request: RequestWithCurrentUser, @Param("id") id: string, @Body(updateUserPipe) body: Record<string, unknown>) {
    const actor = assertSystemAdmin(request.currentUser);
    return { user: await this.usersService.updateUser(actor, id, body as Record<string, unknown>) };
  }

  @Patch(":id/status")
  async updateUserStatus(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(updateUserStatusPipe) body: Record<string, unknown>
  ) {
    const actor = assertSystemAdmin(request.currentUser);
    return { user: await this.usersService.setUserStatus(actor, id, body?.status) };
  }

  /** Chức danh của tài khoản tại các đơn vị (chỉ để hiển thị). Thay toàn bộ danh sách. */
  @Put(":id/positions")
  async setUserPositions(@Req() request: RequestWithCurrentUser, @Param("id") id: string, @Body() body: unknown) {
    const actor = assertSystemAdmin(request.currentUser);
    const input = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    return { user: await this.usersService.setUserPositions(actor, id, input) };
  }

  @Post(":id/password-reset")
  async initiatePasswordReset(@Req() request: RequestWithCurrentUser, @Param("id") id: string, @Body(passwordResetPipe) _body: Record<string, unknown>) {
    const actor = assertSystemAdmin(request.currentUser);
    const rawRequest = request as RequestWithCurrentUser & { ip?: string; headers?: Record<string, string | undefined> };
    return this.usersService.initiatePasswordReset(actor, id, { ip: rawRequest.ip, userAgent: rawRequest.headers?.["user-agent"] });
  }
}

@Controller("api/v1/roles")
@UseGuards(SessionAuthGuard)
@ApiTags("Admin - Roles")
export class AdminRolesController {
  constructor(private readonly usersService: AdminUsersService) {}

  @Get()
  async listRoles(@Req() request: RequestWithCurrentUser) {
    assertSystemAdmin(request.currentUser);
    return { roles: await this.usersService.listRoles() };
  }

}

@Controller("api/v1/organization-units")
@UseGuards(SessionAuthGuard)
@ApiTags("Admin - Organization Units")
export class AdminOrganizationUnitsController {
  constructor(private readonly usersService: AdminUsersService) {}

  @Get()
  async listOrganizationUnits(@Req() request: RequestWithCurrentUser, @Query("includeInactive") includeInactive?: string) {
    assertSystemAdmin(request.currentUser);
    return { organizationUnits: await this.usersService.listOrganizationUnits({ includeInactive: includeInactive === "true" }) };
  }

  /** Loại đơn vị và chức danh áp dụng cho từng loại. */
  @Get("position-catalog")
  async positionCatalog(@Req() request: RequestWithCurrentUser) {
    assertSystemAdmin(request.currentUser);
    return { unitTypes: this.usersService.listPositionCatalog() };
  }

  @Post()
  async createOrganizationUnit(@Req() request: RequestWithCurrentUser, @Body(createOrganizationUnitPipe) body: Record<string, unknown>) {
    const actor = assertSystemAdmin(request.currentUser);
    return { organizationUnit: await this.usersService.createOrganizationUnit(actor, body as Record<string, unknown>) };
  }

  @Patch(":id")
  async updateOrganizationUnit(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(updateOrganizationUnitPipe) body: Record<string, unknown>
  ) {
    const actor = assertSystemAdmin(request.currentUser);
    return { organizationUnit: await this.usersService.updateOrganizationUnit(actor, id, body as Record<string, unknown>) };
  }
}

@Controller("api/v1/admin/dashboard")
@UseGuards(SessionAuthGuard)
@ApiTags("Admin - Dashboard")
export class AdminDashboardController {
  constructor(private readonly dashboardService: AdminDashboardService) {}

  @Get()
  async getOverview(@Req() request: RequestWithCurrentUser) {
    assertSystemAdmin(request.currentUser);
    return this.dashboardService.getOverview();
  }
}
