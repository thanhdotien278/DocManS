import { Body, Controller, ForbiddenException, Get, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { AuthService } from "./auth.service.js";
import type { LoginRequest } from "./auth.types.js";
import { csrfTokenForSession } from "./csrf.js";
import { LoginRequestPipe } from "./login-request.pipe.js";
import { SessionAuthGuard } from "./session-auth.guard.js";
import { ChangePasswordRequestPipe, CompleteAccountActivationRequestPipe, CompletePasswordResetRequestPipe, RequestPasswordResetPipe } from "./password-request.pipe.js";
import {
  createExpiredSessionCookie,
  createSessionCookie,
  readSessionCookie,
  sessionSetCookieHeaders
} from "./session-cookie.js";

function requestContext(request: any) {
  return {
    ip: request.ip ?? request.socket?.remoteAddress,
    userAgent: request.headers?.["user-agent"]
  };
}

function issueSession(result: { session: { token?: string; expiresAt?: string }; user: unknown }, response: any) {
  const isProduction = process.env.NODE_ENV === "production";
  const token = result.session.token!;
  response.setHeader("Set-Cookie", sessionSetCookieHeaders(createSessionCookie(token, isProduction, result.session.expiresAt), isProduction));
  return { user: result.user, csrfToken: csrfTokenForSession(token) };
}

@Controller("api/v1/auth")
@ApiTags("Auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  async login(
    @Body(LoginRequestPipe) body: LoginRequest,
    @Req() request: any,
    @Res({ passthrough: true }) response: any
  ) {
    const result = await this.authService.login(body, requestContext(request));
    // Cần mã xác thực qua thư: chưa có phiên, giao diện chuyển sang bước nhập mã.
    if ("challenge" in result) return { otpRequired: true, ...result.challenge };
    return issueSession(result, response);
  }

  @Post("login/verify")
  async verifyLoginOtp(
    @Body() body: { challengeId?: unknown; code?: unknown },
    @Req() request: any,
    @Res({ passthrough: true }) response: any
  ) {
    return issueSession(await this.authService.verifyLoginOtp(body ?? {}, requestContext(request)), response);
  }

  @Post("login/resend")
  async resendLoginOtp(@Body() body: { challengeId?: unknown }, @Req() request: any) {
    return { otpRequired: true, ...(await this.authService.resendLoginOtp(body ?? {}, requestContext(request))) };
  }

  @Post("login-otp")
  @UseGuards(SessionAuthGuard)
  async setLoginOtp(@Body() body: { enabled?: unknown }, @Req() request: any) {
    return this.authService.setLoginOtpEnabled(request.currentUser.id, body?.enabled, requestContext(request));
  }

  @Post("logout")
  async logout(@Req() request: any, @Res({ passthrough: true }) response: any) {
    const sessionId = readSessionCookie(request.headers.cookie);
    const result = await this.authService.logout(sessionId, requestContext(request));
    const isProduction = process.env.NODE_ENV === "production";
    response.setHeader("Set-Cookie", sessionSetCookieHeaders(createExpiredSessionCookie(isProduction), isProduction));

    return result;
  }

  @Get("me")
  @UseGuards(SessionAuthGuard)
  async me(@Req() request: any) {
    const sessionToken = readSessionCookie(request.headers?.cookie);
    return {
      user: await this.authService.getCurrentUserView(request.currentUser),
      ...(sessionToken ? { csrfToken: csrfTokenForSession(sessionToken) } : {})
    };
  }

  @Post("change-password")
  @UseGuards(SessionAuthGuard)
  async changePassword(@Body() body: unknown, @Req() request: any, @Res({ passthrough: true }) response: any) {
    let input: { currentPassword: string; newPassword: string };
    try {
      input = new ChangePasswordRequestPipe().transform(body);
    } catch (error) {
      await this.authService.recordPasswordChangeFailure(request.currentUser.id, requestContext(request), "request_invalid");
      throw error;
    }
    await this.authService.changePassword(request.currentUser.id, input, requestContext(request));
    const isProduction = process.env.NODE_ENV === "production";
    response.setHeader("Set-Cookie", sessionSetCookieHeaders(createExpiredSessionCookie(isProduction), isProduction));
    return { success: true };
  }

  @Post("password-reset/request")
  async requestPasswordReset(@Body(new RequestPasswordResetPipe()) body: { identifier: string }, @Req() request: any) {
    return this.authService.requestPasswordReset(body, requestContext(request));
  }

  @Post("password-reset/complete")
  async completePasswordReset(@Body() body: unknown, @Req() request: any) {
    let input: { token: string; newPassword: string };
    try {
      input = new CompletePasswordResetRequestPipe().transform(body);
    } catch (error) {
      await this.authService.recordPasswordResetFailure(requestContext(request), "request_invalid");
      throw error;
    }
    await this.authService.completePasswordReset(input, requestContext(request));
    return { success: true };
  }

  @Post("account-activation/complete")
  async completeAccountActivation(@Body() body: unknown, @Req() request: any) {
    let input: { token: string; password: string };
    try {
      input = new CompleteAccountActivationRequestPipe().transform(body);
    } catch (error) {
      await this.authService.recordAccountActivationFailure(requestContext(request), "request_invalid");
      throw error;
    }
    const { status } = await this.authService.completeAccountActivation(input, requestContext(request));
    return { success: true, status };
  }

  @Get("protected")
  @UseGuards(SessionAuthGuard)
  protectedEndpoint(@Req() request: any) {
    return {
      ok: true,
      user: request.currentUser
    };
  }

  @Get("audit-logs")
  @UseGuards(SessionAuthGuard)
  async auditLogs(@Req() request: any, @Query("offset") offset?: string) {
    if (request.currentUser?.systemRole !== "SYSTEM_ADMIN") {
      throw new ForbiddenException({ message: "Không có quyền truy cập nhật ký kiểm toán." });
    }

    return { records: await this.authService.listAuditLogs(Number(offset)) };
  }
}
