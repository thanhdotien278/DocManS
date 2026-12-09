import { createHash, randomBytes } from "node:crypto";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { positionDisplay } from "../organization/unit-positions.js";
import { notifyUsers } from "../notifications/notification-events.js";
import { REGISTRATION_APPROVER_ROLES, SYSTEM_ROLES, type AuthSession, type InternalUser, type SafeUserContext, type SystemRole } from "./auth.types.js";
import { isLoginOtpRequiredRole, loginOtpApplies, loginOtpMode } from "./login-otp.js";

const DEFAULT_SESSION_TIMEOUT_MINUTES = 720;

// The session row id is the hash of the cookie token, so a leaked id (audit log, backup) cannot be replayed as a cookie.
const sessionIdOf = (token: string) => createHash("sha256").update(token).digest("hex");

export type ProfileDisplayRow = { fullName: string; rankCode: string | null; degreeCode: string | null; organization: string | null };

@Injectable()
export class AuthStore {
  constructor(private readonly prisma: PrismaService) {}

  async findUserByUsername(username: string) {
    const identifier = username.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ usernameKey: identifier }, { credentialEmail: identifier }] },
      include: {
        organizationScopes: { include: { organizationUnit: true }, orderBy: { isPrimary: "desc" } },
        researcherProfile: { select: { id: true, status: true } },
        unitPositions: { include: { organizationUnit: { select: { name: true, unitType: true, status: true } } }, orderBy: { createdAt: "asc" } }
      }
    });

    return user ? this.toInternalUser(user) : null;
  }

  /** Story 13.11: chỉ để login báo "đang chờ duyệt" sau khi mật khẩu đúng; tài khoản chờ duyệt chưa có scope nên không qua `toInternalUser`. */
  async findPendingApprovalPasswordHash(username: string) {
    const identifier = username.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({ where: { status: "pending_approval", OR: [{ usernameKey: identifier }, { credentialEmail: identifier }] }, select: { passwordHash: true } });
    return user?.passwordHash ?? null;
  }

  /** Quên mật khẩu: chỉ tài khoản đang hoạt động và có email nhận thư. */
  async findPasswordResetTarget(identifier: string) {
    const key = identifier.trim().toLowerCase();
    return this.prisma.user.findFirst({ where: { status: "active", credentialEmail: { not: null }, OR: [{ usernameKey: key }, { credentialEmail: key }] }, select: { id: true, displayName: true, credentialEmail: true } });
  }

  async findUserById(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        organizationScopes: { include: { organizationUnit: true }, orderBy: { isPrimary: "desc" } },
        researcherProfile: { select: { id: true, status: true } },
        unitPositions: { include: { organizationUnit: { select: { name: true, unitType: true, status: true } } }, orderBy: { createdAt: "asc" } }
      }
    });

    return user ? this.toInternalUser(user) : null;
  }

  /** `/auth/me` only. Reads just the CV organization path so the (possibly ~1 MB) CV JSON never leaves the DB. */
  async findProfileDisplay(userId: string): Promise<ProfileDisplayRow | null> {
    const rows = await this.prisma.$queryRaw<ProfileDisplayRow[]>`
      SELECT p.full_name AS "fullName", r.code AS "rankCode", d.code AS "degreeCode",
             p.curriculum_vitae #>> '{personalInfo,organization}' AS "organization"
      FROM researcher_profiles p
      LEFT JOIN catalog_items r ON r.id = p.academic_rank_catalog_item_id
      LEFT JOIN catalog_items d ON d.id = p.academic_degree_catalog_item_id
      WHERE p.linked_user_id = ${userId} AND p.status = 'ACTIVE'
      LIMIT 1`;
    return rows[0] ?? null;
  }

  toSafeUser(user: InternalUser): SafeUserContext {
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      systemRole: user.systemRole,
      unit: user.unit,
      organizationScopes: user.organizationScopes,
      mustChangePassword: user.mustChangePassword,
      loginOtp: {
        required: isLoginOtpRequiredRole(user.systemRole),
        enabled: loginOtpApplies(user, "required-roles"),
        modeActive: loginOtpMode() !== "off"
      },
      researcherProfileId: user.researcherProfileId,
      positions: user.positions
    };
  }

  async setLoginOtpEnabled(userId: string, enabled: boolean) {
    await this.prisma.user.update({ where: { id: userId }, data: { loginOtpEnabled: enabled } });
  }

  async createSession(userId: string, credentialVersion: number) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user || user.status !== "active" || user.credentialVersion !== credentialVersion) throw new UnauthorizedException();
      // QT chỉnh `session_timeout_minutes` (15–1440); áp dụng cho phiên tạo sau khi đổi.
      const timeout = Number((await tx.systemParameter.findUnique({ where: { key: "session_timeout_minutes" } }))?.value);
      const minutes = Number.isInteger(timeout) && timeout >= 15 && timeout <= 1440 ? timeout : DEFAULT_SESSION_TIMEOUT_MINUTES;
      const token = randomBytes(32).toString("base64url");
      const session = await tx.session.create({ data: { id: sessionIdOf(token), userId, credentialVersion, expiresAt: new Date(Date.now() + minutes * 60 * 1000) } });
      return { ...this.toAuthSession(session), token };
    });
  }

  async revokeSession(sessionToken: string) {
    const sessionId = sessionIdOf(sessionToken);
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId }
    });

    if (!session || session.revokedAt) {
      return null;
    }

    const revokedSession = await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() }
    });

    return this.toAuthSession(revokedSession);
  }

  async changePassword(userId: string, passwordHash: string, expectedCredentialVersion: number, audit: { action: string; username: string; ip?: string; userAgent?: string }) {
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.user.updateMany({
        where: { id: userId, status: "active", credentialVersion: expectedCredentialVersion },
        data: { passwordHash, mustChangePassword: false, credentialVersion: { increment: 1 } }
      });
      if (changed.count !== 1) return false;
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
      await tx.auditLog.create({ data: { ...audit, actorId: userId, targetEntity: "user", targetEntityId: userId, result: "success" } });
      return true;
    });
  }

  async createPasswordResetToken(userId: string, createdById: string, tokenHash: string, expiresAt: Date, invalidateExisting = true) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (invalidateExisting) await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
      return tx.passwordResetToken.create({ data: { userId, createdById, tokenHash, expiresAt, credentialVersion: user.credentialVersion } });
    });
  }

  async createAccountActivationToken(userId: string, createdById: string, tokenHash: string, expiresAt: Date) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      await tx.accountActivationToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
      return tx.accountActivationToken.create({ data: { userId, createdById, tokenHash, expiresAt, credentialVersion: user.credentialVersion } });
    });
  }

  async isPasswordResetTokenLive(tokenHash: string) {
    return Boolean(await this.prisma.passwordResetToken.findFirst({ where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } }));
  }

  async isAccountActivationTokenLive(tokenHash: string) {
    return Boolean(await this.prisma.accountActivationToken.findFirst({ where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } }));
  }

  async completePasswordReset(tokenHash: string, passwordHash: string) {
    return this.prisma.$transaction(async (tx) => {
      const token = await tx.passwordResetToken.findFirst({
        where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } }
      });
      if (!token) {
        return null;
      }
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${token.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: token.userId } });
      if (!user || user.status !== "active" || user.credentialVersion !== token.credentialVersion) return null;
      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() }
      });
      if (consumed.count !== 1) {
        return null;
      }
      await tx.user.update({ where: { id: token.userId }, data: { passwordHash, mustChangePassword: false, credentialVersion: { increment: 1 } } });
      await tx.session.updateMany({ where: { userId: token.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.passwordResetToken.updateMany({ where: { userId: token.userId, usedAt: null }, data: { usedAt: new Date() } });
      return token.userId;
    });
  }

  async completeAccountActivation(tokenHash: string, passwordHash: string) {
    return this.prisma.$transaction(async (tx) => {
      const token = await tx.accountActivationToken.findFirst({
        where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } }
      });
      if (!token) return null;
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${token.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: token.userId } });
      if (!user || !["pending_activation", "pending_email_verification"].includes(user.status) || user.credentialVersion !== token.credentialVersion) return null;
      // Story 13.11: tự đăng ký xác minh email xong vẫn phải chờ QT/TB/CV duyệt.
      // Sinh viên tự kích hoạt: xác minh email xong là dùng được ngay.
      const isStudent = user.systemRole === "STUDENT_USER";
      const status = user.status === "pending_email_verification" && !isStudent ? "pending_approval" : "active";
      const consumed = await tx.accountActivationToken.updateMany({
        where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() }
      });
      if (consumed.count !== 1) return null;
      await tx.user.update({ where: { id: token.userId }, data: { passwordHash, status, mustChangePassword: false, credentialVersion: { increment: 1 } } });
      await tx.session.updateMany({ where: { userId: token.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.passwordResetToken.updateMany({ where: { userId: token.userId, usedAt: null }, data: { usedAt: new Date() } });
      await tx.accountActivationToken.updateMany({ where: { userId: token.userId, usedAt: null }, data: { usedAt: new Date() } });
      // Lời mời vào nhóm đề tài gửi tới email này trước khi có tài khoản.
      if (isStudent && user.credentialEmail) await tx.studentResearchTopicMember.updateMany({ where: { invitedEmail: user.credentialEmail, userId: null }, data: { userId: user.id, invitedEmail: null } });
      if (status === "pending_approval") await notifyRegistrationApprovers(tx, { id: user.id, displayName: user.displayName });
      return { userId: token.userId, status };
    });
  }

  async getActiveSession(sessionToken: string) {
    const session = await this.prisma.session.findFirst({
      where: {
        id: sessionIdOf(sessionToken),
        revokedAt: null,
        expiresAt: {
          gt: new Date()
        }
      }
    });

    if (!session) {
      return null;
    }

    return this.toAuthSession(session);
  }

  private toInternalUser(user: {
    id: string;
    username: string | null;
    displayName: string;
    passwordHash: string;
    status: string;
    systemRole: string | null;
    unit: string;
    mustChangePassword?: boolean;
    credentialVersion?: number;
    credentialEmail?: string | null;
    loginOtpEnabled?: boolean;
    researcherProfile?: { id: string; status: string } | null;
    unitPositions?: Array<{ positionCode: string; organizationUnit: { name: string; unitType: string; status: string } }>;
    organizationScopes?: Array<{
      isPrimary: boolean;
      organizationUnit: {
        id: string;
        code: string;
        name: string;
        status: string;
      };
    }>;
  }): InternalUser | null {
    if (!user.systemRole || !SYSTEM_ROLES.includes(user.systemRole as SystemRole)) {
      return null;
    }
    const systemRole = user.systemRole as SystemRole;
    const organizationScopes =
      [...(user.organizationScopes ?? [])]
        .filter((scope) => scope.organizationUnit.status === "active")
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
        .map((scope) => ({
          id: scope.organizationUnit.id,
          code: scope.organizationUnit.code,
          name: scope.organizationUnit.name
        }));

    if (organizationScopes.length === 0) {
      return null;
    }

    return {
      id: user.id,
      username: user.username ?? "",
      displayName: user.displayName,
      passwordHash: user.passwordHash,
      status: user.status === "active" ? "active" : "disabled",
      systemRole,
      unit: organizationScopes[0].name,
      organizationScopes,
      mustChangePassword: user.mustChangePassword ?? false,
      credentialVersion: user.credentialVersion ?? 0,
      credentialEmail: user.credentialEmail ?? null,
      loginOtpEnabled: user.loginOtpEnabled ?? false,
      researcherProfileId: user.researcherProfile?.status === "ACTIVE" ? user.researcherProfile.id : undefined,
      // Chức danh tại đơn vị (chỉ để hiển thị, không dùng để phân quyền).
      positions: (user.unitPositions ?? []).filter((position) => position.organizationUnit.status === "active").map((position) => positionDisplay(position.organizationUnit.unitType, position.positionCode, position.organizationUnit.name))
    };
  }

  private toAuthSession(session: {
    id: string;
    userId: string;
    createdAt: Date;
    expiresAt: Date;
    revokedAt: Date | null;
    credentialVersion: number;
  }): AuthSession {
    return {
      credentialVersion: session.credentialVersion,
      id: session.id,
      userId: session.userId,
      createdAt: session.createdAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      revokedAt: session.revokedAt?.toISOString()
    };
  }
}

async function notifyRegistrationApprovers(tx: Prisma.TransactionClient, user: { id: string; displayName: string }) {
  const approvers = await tx.user.findMany({ where: { systemRole: { in: [...REGISTRATION_APPROVER_ROLES] }, status: "active" }, select: { id: true } });
  await notifyUsers(tx, {
    userIds: approvers.map((approver) => approver.id),
    type: "registration_request.submitted",
    title: "Yêu cầu đăng ký tài khoản mới",
    body: `${user.displayName} đã xác minh email và đang chờ duyệt tài khoản.`,
    link: "/registration-requests",
    sourceType: "registration_request",
    sourceId: user.id,
    idempotencyKey: `registration-request:${user.id}`
  });
}
