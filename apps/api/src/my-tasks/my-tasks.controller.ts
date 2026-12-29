import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import type { RequestWithCurrentUser } from "../proposals-shared/proposal-types.js";
import { MyTasksService } from "./my-tasks.service.js";

@Controller("api/v1/my-tasks")
@UseGuards(SessionAuthGuard)
@ApiTags("My tasks")
export class MyTasksController {
  constructor(private readonly tasks: MyTasksService) {}

  @Get()
  async list(@Req() request: RequestWithCurrentUser) {
    return this.tasks.list(request.currentUser!);
  }
}
