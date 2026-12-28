import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ForbiddenException, HttpException, UnauthorizedException } from "@nestjs/common";
import { AuthRateLimitService } from "../dist/apps/api/auth/auth-rate-limit.service.js";
import { AuthController } from "../dist/apps/api/auth/auth.controller.js";
import { AuthService } from "../dist/apps/api/auth/auth.service.js";
import { AuthStore } from "../dist/apps/api/auth/auth.store.js";
import { LoginRequestPipe } from "../dist/apps/api/auth/login-request.pipe.js";
import { PasswordService } from "../dist/apps/api/auth/password.service.js";
import { ChangePasswordRequestPipe, CompleteAccountActivationRequestPipe, CompletePasswordResetRequestPipe, RequestPasswordResetPipe } from "../dist/apps/api/auth/password-request.pipe.js";
import { SessionAuthGuard } from "../dist/apps/api/auth/session-auth.guard.js";
import { readSessionCookie } from "../dist/apps/api/auth/session-cookie.js";

const activeUser = {
  id: "user-1",
  username: "admin",
  displayName: "Admin",
  passwordHash: "hash",
  status: "active",
  role: "system-admin",
  roleLabel: "Quản trị hệ thống",
  systemRole: "SYSTEM_ADMIN",
  unit: "DocManS Research Institute"
};

function safeUser(user = activeUser) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    roleLabel: user.roleLabel,
    systemRole: user.systemRole,
    unit: user.unit
  };
}

function createAuthStore({ user = activeUser, activeSession = { id: "session-1", userId: "user-1" }, profile = null } = {}) {
  return {
    async findProfileDisplay(userId) {
      return userId === activeUser.id ? profile : null;
    },
    createdSessions: [],
    revokedSessions: [],
    passwordChanges: [],
    auditRecords: [],
    resetTokens: [],
    findUserByUsernameCalls: 0,
    pendingApprovalHash: null,
    async findPendingApprovalPasswordHash() {
      return this.pendingApprovalHash;
    },
    async findUserByUsername(username) {
      this.findUserByUsernameCalls += 1;
      return username === "admin" && user ? user : null;
    },
    async findUserById(userId) {
      return userId === activeUser.id && user ? user : null;
    },
    async createSession(userId) {
      const session = { id: "session-1", token: "token-1", userId };
      this.createdSessions.push(session);
      return session;
    },
    async revokeSession(sessionId) {
      this.revokedSessions.push(sessionId);
      return sessionId === "session-1" ? { id: sessionId, userId: "user-1" } : null;
    },
    async getActiveSession(sessionId) {
      return sessionId === activeSession?.id ? activeSession : null;
    },
    async changePassword(userId, passwordHash, _expectedCredentialVersion, audit) {
      this.passwordChanges.push({ userId, passwordHash });
      this.auditRecords.push(audit);
      return true;
    },
    resetTarget: null,
    async findPasswordResetTarget(identifier) {
      return identifier === "admin" ? this.resetTarget : null;
    },
    async createPasswordResetToken(userId, createdById, tokenHash, expiresAt, invalidateExisting = true) {
      this.resetTokens.push({ userId, createdById, tokenHash, expiresAt, invalidateExisting });
    },
    liveToken: true,
    async isPasswordResetTokenLive() {
      return this.liveToken;
    },
    async isAccountActivationTokenLive() {
      return this.liveToken;
    },
    async completePasswordReset() {
      return "user-1";
    },
    async completeAccountActivation() {
      return { userId: "user-1", status: "active" };
    },
    toSafeUser: safeUser
  };
}

function createAuditLog() {
  return {
    records: [],
    async record(input) {
      this.records.push(input);
      return input;
    },
    async list() {
      return this.records;
    }
  };
}

function createPasswordService(isValid = true) {
  return {
    verifyPasswordCalls: 0,
    async verifyPassword(password) {
      this.verifyPasswordCalls += 1;
      return isValid && password !== "ValidPassword1" && password !== "ActivationPassword1";
    },
    hashPasswordCalls: 0,
    async hashPassword(password) {
      this.hashPasswordCalls += 1;
      return `hash:${password}`;
    },
    createResetToken() {
      return { token: "raw-reset-token", tokenHash: "hashed-reset-token" };
    },
    hashResetToken(token) {
      return `digest:${token}`;
    }
  };
}

function createResponse() {
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    }
  };
}

function createMailService({ fail = false } = {}) {
  return {
    sent: [],
    configuration() {
      return { loginUrl: "http://localhost:3000" };
    },
    passwordResetUrl(token) {
      return `http://localhost:3000/password-reset?token=${token}`;
    },
    async sendPasswordReset(input) {
      if (fail) throw new Error("SMTP down");
      this.sent.push(input);
    }
  };
}

function createService({ passwordIsValid = true, store = createAuthStore(), auditLog = createAuditLog(), mailService = createMailService() } = {}) {
  const passwordService = createPasswordService(passwordIsValid);

  return {
    mailService,
    service: new AuthService(auditLog, new AuthRateLimitService(), store, passwordService, mailService),
    auditLog,
    passwordService,
    store
  };
}

describe("auth API behavior", () => {
  it("valid login creates a session and cookie", async () => {
    const { service, store } = createService();
    const controller = new AuthController(service);
    const response = createResponse();

    const body = await controller.login(
      { username: "admin", password: "correct-password" },
      { ip: "127.0.0.1", headers: { "user-agent": "node-test" } },
      response
    );

    assert.deepEqual(body.user, safeUser());
    assert.deepEqual(store.createdSessions, [{ id: "session-1", token: "token-1", userId: "user-1" }]);
    assert.match(response.headers["Set-Cookie"], /rtms_session=token-1/);
    assert.match(response.headers["Set-Cookie"], /HttpOnly/);
  });

  it("invalid login returns 401 with a generic error and creates a failure audit row", async () => {
    const { service, auditLog } = createService({ passwordIsValid: false });

    await assert.rejects(
      () => service.login({ username: "admin", password: "wrong" }, { ip: "127.0.0.1" }),
      (error) =>
        error instanceof UnauthorizedException &&
        error.getStatus() === 401 &&
        error.getResponse().message === "Tên đăng nhập hoặc mật khẩu không hợp lệ."
    );
    assert.equal(auditLog.records.length, 1);
    assert.equal(auditLog.records[0].action, "login");
    assert.equal(auditLog.records[0].result, "failure");
    assert.equal(auditLog.records[0].targetEntity, "auth-session");
    assert.equal(auditLog.records[0].targetEntityId, "admin");
    assert.equal("password" in auditLog.records[0], false);
  });

  it("login is capped per account even when every attempt comes from a new address", async () => {
    const { service } = createService({ passwordIsValid: false });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await assert.rejects(() => service.login({ username: "admin", password: "wrong" }, { ip: `203.0.113.${attempt}` }), UnauthorizedException);
    }
    await assert.rejects(
      () => service.login({ username: "admin", password: "wrong" }, { ip: "198.51.100.1" }),
      (error) => error instanceof HttpException && error.getStatus() === 429
    );
  });

  it("an address the account already logged in from is not locked out by guesses from elsewhere", async () => {
    const { service } = createService();
    await service.login({ username: "admin", password: "correct" }, { ip: "10.0.0.5" });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await assert.rejects(() => service.login({ username: "admin", password: "ValidPassword1" }, { ip: `203.0.113.${attempt}` }), UnauthorizedException);
    }
    await assert.rejects(() => service.login({ username: "admin", password: "correct" }, { ip: "198.51.100.1" }), (error) => error instanceof HttpException && error.getStatus() === 429);
    assert.equal((await service.login({ username: "admin", password: "correct" }, { ip: "10.0.0.5" })).user.username, "admin");
  });

  it("logout revokes the session, expires the cookie, and creates an audit row", async () => {
    const { service, store, auditLog } = createService();
    const controller = new AuthController(service);
    const response = createResponse();

    const body = await controller.logout(
      { headers: { cookie: "rtms_session=session-1" }, ip: "127.0.0.1" },
      response
    );

    assert.deepEqual(body, { success: true });
    assert.deepEqual(store.revokedSessions, ["session-1"]);
    assert.match(response.headers["Set-Cookie"], /rtms_session=/);
    assert.match(response.headers["Set-Cookie"], /Max-Age=0/);
    assert.equal(auditLog.records[0].action, "logout");
    assert.equal(auditLog.records[0].result, "success");
    assert.equal(auditLog.records[0].targetEntity, "auth-session");
    assert.equal(auditLog.records[0].targetEntityId, "session-1");
  });

  it("/auth/me rejects missing, revoked, and expired sessions", async () => {
    const { service } = createService({ store: createAuthStore({ activeSession: null }) });
    const guard = new SessionAuthGuard(service);

    for (const cookie of [undefined, "rtms_session=revoked", "rtms_session=expired"]) {
      await assert.rejects(
        () =>
          guard.canActivate({
            switchToHttp: () => ({
              getRequest: () => ({ headers: { cookie } })
            })
          }),
        UnauthorizedException
      );
    }
  });

  it("/auth/me adds CV unit and academic-title name for a linked active profile, display only", async () => {
    const me = async (profile) => {
      const { service } = createService({ store: createAuthStore({ profile }) });
      const request = { currentUser: safeUser() };
      const body = await new AuthController(service).me(request);
      assert.deepEqual(request.currentUser, safeUser());
      return body.user;
    };
    const profile = { fullName: "Trần Thị Mai", rankCode: "professor", degreeCode: "doctor", organization: "Ban Quản lý KHQS" };

    assert.deepEqual(await me(null), safeUser());
    assert.deepEqual(await me(profile), { ...safeUser(), displayFullName: "GS. TS. Trần Thị Mai", displayUnit: "Ban Quản lý KHQS" });
    assert.equal((await me({ ...profile, fullName: "TS. Trần Thị Mai" })).displayFullName, "GS. TS. Trần Thị Mai");
    assert.equal((await me({ ...profile, fullName: "Thiếu tướng PGS. TS. Lê Quang Khải" })).displayFullName, "GS. TS. Thiếu tướng Lê Quang Khải");
    assert.equal((await me({ ...profile, fullName: "PGS.TS Trần Thị Mai" })).displayFullName, "GS. TS. Trần Thị Mai");
    assert.equal((await me({ ...profile, rankCode: null, degreeCode: "other" })).displayFullName, "Trần Thị Mai");
    assert.equal((await me({ ...profile, organization: "   " })).displayUnit, activeUser.unit);
    assert.equal((await me({ ...profile, organization: null })).displayUnit, activeUser.unit);
  });

  it("malformed session cookies fail closed instead of throwing", async () => {
    const { service } = createService();
    const guard = new SessionAuthGuard(service);

    assert.equal(readSessionCookie("rtms_session=%"), null);

    await assert.rejects(
      () =>
        guard.canActivate({
          switchToHttp: () => ({
            getRequest: () => ({ headers: { cookie: "rtms_session=%" } })
          })
        }),
      (error) => error instanceof UnauthorizedException && error.getStatus() === 401
    );
  });

  it("revoked, expired, and deleted sessions are rejected", async () => {
    for (const store of [
      createAuthStore({ activeSession: null }),
      createAuthStore({ activeSession: { id: "expired", userId: "user-1" } }),
      createAuthStore({ activeSession: { id: "session-1", userId: "deleted-user" } })
    ]) {
      const { service } = createService({ store });

      assert.equal(await service.getUserForSession("session-1"), null);
    }
  });

  it("middleware validates session cookies through the auth API", () => {
    const middlewareSource = readFileSync("apps/web/src/proxy.ts", "utf8");

    assert.equal(/hasSessionCookie\s*&&\s*pathname\s*===\s*["']\/login["']/.test(middlewareSource), false);
    assert.match(middlewareSource, /PUBLIC_ROUTES\.includes\(pathname\)/);
    assert.match(readFileSync("apps/web/src/lib/session.ts", "utf8"), /PUBLIC_ROUTES = \["\/login", "\/password-reset", "\/forgot-password", "\/register", "\/conference-invitation"\]/);
    assert.match(middlewareSource, /!hasSessionCookie && !isPublicRoute/);
    assert.match(middlewareSource, /hasValidSession/);
    assert.match(middlewareSource, /\/auth\/me/);
    assert.match(middlewareSource, /API_INTERNAL_BASE_URL/);
  });

  it("disabled or unknown-status users with old valid sessions are rejected", async () => {
    for (const status of ["disabled", "pending", "locked"]) {
      const disabledUser = { ...activeUser, status };
      const { service } = createService({ store: createAuthStore({ user: disabledUser }) });

      assert.equal(await service.getUserForSession("session-1"), null);
    }
  });

  it("login and logout audit rows are created", async () => {
    const { service, auditLog } = createService();

    await service.login({ username: "admin", password: "correct-password" }, { ip: "127.0.0.1" });
    await service.logout("session-1", { ip: "127.0.0.1" });

    assert.deepEqual(
      auditLog.records.map((record) => `${record.action}:${record.result}`),
      ["login:success", "logout:success"]
    );
    assert.deepEqual(
      auditLog.records.map((record) => record.targetEntity),
      ["auth-session", "auth-session"]
    );
  });

  it("current-user context includes role and organization scope assignments", async () => {
    const authStore = new AuthStore({
      user: {
        async findUnique() {
          return {
            ...activeUser,
            roleAssignments: [
              {
                isPrimary: true,
                role: {
                  code: "system-admin",
                  label: "Quản trị hệ thống",
                  status: "active"
                }
              }
            ],
            organizationScopes: [
              {
                isPrimary: true,
                organizationUnit: {
                  id: "org-root",
                  code: "DOCMANS",
                  name: "DocManS Research Institute",
                  status: "active"
                }
              }
            ]
          };
        }
      }
    });

    const user = await authStore.findUserById("user-1");

    assert.equal(user.systemRole, "SYSTEM_ADMIN");
    assert.deepEqual(user.organizationScopes, [{ id: "org-root", code: "DOCMANS", name: "DocManS Research Institute" }]);
    assert.deepEqual(authStore.toSafeUser(user).organizationScopes, [
      { id: "org-root", code: "DOCMANS", name: "DocManS Research Institute" }
    ]);
  });

  it("uses the primary active organization scope for user.unit even when secondary scopes appear first", async () => {
    const authStore = new AuthStore({
      user: {
        async findUnique() {
          return {
            ...activeUser,
            systemRole: "SYSTEM_ADMIN",
            organizationScopes: [
              { isPrimary: false, organizationUnit: { id: "org-k30", code: "K30", name: "Công tác Đảng, Công tác Chính trị", status: "active" } },
              { isPrimary: true, organizationUnit: { id: "org-khti", code: "KHTI", name: "Khoa Toán - Tin học", status: "active" } }
            ]
          };
        }
      }
    });

    const user = await authStore.findUserById("user-admin");

    assert.equal(user.unit, "Khoa Toán - Tin học");
    assert.equal(user.organizationScopes[0].id, "org-khti");
    assert.equal(authStore.toSafeUser(user).unit, "Khoa Toán - Tin học");
  });

  it("TEST-ST-1.3-AUTH-04 an account without an active organization unit still resolves; units never gate sign-in", async () => {
    const inactive = { isPrimary: true, organizationUnit: { id: "org-old", code: "OLD", name: "Đơn vị đã ngừng", status: "inactive" } };
    for (const organizationScopes of [[], [inactive]]) {
      const authStore = new AuthStore({
        user: {
          async findUnique() {
            return { ...activeUser, organizationScopes };
          }
        }
      });

      const user = await authStore.findUserById("user-1");

      assert.equal(user.status, "active");
      assert.deepEqual(user.organizationScopes, []);
      assert.equal(user.unit, activeUser.unit, "giữ tên đơn vị đã ghi trên tài khoản");
    }
  });

  it("fails closed for an unresolved system-role migration even when legacy assignments exist", async () => {
    const authStore = new AuthStore({
      user: {
        async findUnique() {
          return {
            ...activeUser,
            systemRole: null,
            roleAssignments: [{ isPrimary: true, role: { code: "reviewer", label: "Reviewer", status: "active" } }],
            organizationScopes: [{ isPrimary: true, organizationUnit: { id: "org-root", code: "DOCMANS", name: "DocManS Research Institute", status: "active" } }]
          };
        }
      }
    });

    assert.equal(await authStore.findUserById("user-1"), null);
  });

  it("DTO validation rejects invalid login payloads", () => {
    const pipe = new LoginRequestPipe();

    for (const payload of [null, {}, { username: "", password: "x" }, { username: "admin" }, { password: "x" }]) {
      assert.throws(() => pipe.transform(payload), {
        name: "BadRequestException"
      });
    }
  });

  it("password-change validation and service reject invalid current credentials without mutation", async () => {
    const pipe = new ChangePasswordRequestPipe();
    assert.throws(() => pipe.transform({ currentPassword: "x", newPassword: "short" }), { name: "BadRequestException" });
    const { service, store, auditLog } = createService({ passwordIsValid: false });
    await assert.rejects(() => service.changePassword("user-1", { currentPassword: "wrong", newPassword: "ValidPassword1" }, {}), HttpException);
    assert.deepEqual(store.passwordChanges, []);
    assert.equal(auditLog.records.at(-1).action, "change-password");

    for (let i = 0; i < 4; i += 1) await assert.rejects(() => service.changePassword("user-1", { currentPassword: "wrong", newPassword: "ValidPassword1" }, {}), { name: "BadRequestException" });
    await assert.rejects(() => service.changePassword("user-1", { currentPassword: "wrong", newPassword: "ValidPassword1" }, {}), (error) => error instanceof HttpException && error.getStatus() === 429);
  });

  it("logout without a valid session writes no audit row", async () => {
    const { service, auditLog } = createService();
    assert.deepEqual(await service.logout(null, {}), { success: true });
    assert.deepEqual(await service.logout("unknown-session", {}), { success: true });
    assert.deepEqual(auditLog.records, []);
  });

  it("reset and activation with an unknown token fail before any password hashing", async () => {
    const { service, store, passwordService } = createService();
    store.liveToken = false;
    await assert.rejects(() => service.completePasswordReset({ token: "junk", newPassword: "ValidPassword1" }, {}), { name: "BadRequestException" });
    await assert.rejects(() => service.completeAccountActivation({ token: "junk", password: "ActivationPassword1" }, {}), { name: "BadRequestException" });
    assert.equal(passwordService.hashPasswordCalls, 0);
  });

  it("successful password change invalidates server-side credentials and audits without secrets", async () => {
    const { service, store, auditLog } = createService();
    await service.changePassword("user-1", { currentPassword: "correct", newPassword: "ValidPassword1" }, {});
    assert.deepEqual(store.passwordChanges, [{ userId: "user-1", passwordHash: "hash:ValidPassword1" }]);
    const record = store.auditRecords.at(-1);
    assert.equal(record.action, "change-password");
    assert.equal(JSON.stringify(record).includes("ValidPassword1"), false);
  });

  it("change-password controller clears the caller cookie and audits invalid request input", async () => {
    const { service, auditLog } = createService();
    const controller = new AuthController(service);
    const response = createResponse();
    const result = await controller.changePassword(
      { currentPassword: "correct", newPassword: "ValidPassword1" },
      { currentUser: safeUser(), headers: {}, ip: "127.0.0.1" },
      response
    );
    assert.deepEqual(result, { success: true });
    assert.match(response.headers["Set-Cookie"], /Max-Age=0/);
    await assert.rejects(() => controller.changePassword({ currentPassword: "x", newPassword: "short" }, { currentUser: safeUser(), headers: {} }, createResponse()));
    assert.equal(auditLog.records.at(-1).reason, "request_invalid");
  });

  it("reset completion validates the token shape, consumes a digest, and never audits the raw token", async () => {
    const pipe = new CompletePasswordResetRequestPipe();
    assert.throws(() => pipe.transform({ token: "", newPassword: "ValidPassword1" }), { name: "BadRequestException" });
    const { service, store, auditLog } = createService();
    await service.completePasswordReset({ token: "raw-reset-token", newPassword: "ValidPassword1" }, {});
    assert.equal(store.passwordChanges.length, 0);
    assert.equal(auditLog.records.at(-1).action, "complete-password-reset");
    assert.equal(JSON.stringify(auditLog.records.at(-1)).includes("raw-reset-token"), false);
  });

  it("account activation completion validates confirmation, consumes a digest, and audits without secrets", async () => {
    const pipe = new CompleteAccountActivationRequestPipe();
    assert.throws(() => pipe.transform({ token: "raw-token", password: "ValidPassword1", passwordConfirmation: "Mismatch1" }), { name: "BadRequestException" });
    const { service, auditLog } = createService();
    await service.completeAccountActivation({ token: "raw-activation-token", password: "ActivationPassword1" }, {});
    assert.equal(auditLog.records.at(-1).action, "complete-account-activation");
    assert.equal(JSON.stringify(auditLog.records.at(-1)).includes("raw-activation-token"), false);
  });

  it("self-service reset request returns one generic message and only mails active users with an email", async () => {
    const pipe = new RequestPasswordResetPipe();
    assert.throws(() => pipe.transform({ identifier: "  " }), { name: "BadRequestException" });
    assert.deepEqual(pipe.transform({ identifier: " Admin " }), { identifier: "admin" });

    const unknown = createService();
    const unknownResult = await unknown.service.requestPasswordReset({ identifier: "nobody" }, { ip: "1.1.1.1" });
    assert.equal(unknown.mailService.sent.length, 0);
    assert.equal(unknown.store.resetTokens.length, 0);

    const known = createService();
    known.store.resetTarget = { id: "user-1", displayName: "Admin", credentialEmail: "admin@example.vn" };
    const knownResult = await known.service.requestPasswordReset({ identifier: "admin" }, { ip: "1.1.1.1" });
    assert.deepEqual(knownResult, unknownResult);
    assert.deepEqual(known.store.resetTokens.map(({ userId, createdById, tokenHash, invalidateExisting }) => ({ userId, createdById, tokenHash, invalidateExisting })), [{ userId: "user-1", createdById: "user-1", tokenHash: "hashed-reset-token", invalidateExisting: false }]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(known.auditLog.records.at(-1).result, "success");
    assert.equal(known.mailService.sent[0].to, "admin@example.vn");
    assert.equal(known.mailService.sent[0].resetUrl, "http://localhost:3000/password-reset?token=raw-reset-token");
    assert.equal(JSON.stringify(known.auditLog.records).includes("raw-reset-token"), false);

    const failing = createService({ mailService: createMailService({ fail: true }) });
    failing.store.resetTarget = known.store.resetTarget;
    assert.deepEqual(await failing.service.requestPasswordReset({ identifier: "admin" }, {}), unknownResult);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(failing.auditLog.records.at(-1).reason, "MAIL_DELIVERY_FAILED");
  });

  it("self-service reset request is rate limited per identifier", async () => {
    const { service } = createService();
    for (let i = 0; i < 5; i += 1) await service.requestPasswordReset({ identifier: "admin" }, { ip: `10.0.0.${i}` });
    await assert.rejects(() => service.requestPasswordReset({ identifier: "admin" }, { ip: "10.0.0.99" }), (error) => error instanceof HttpException && error.getStatus() === 429);
  });

  it("admin reset initiation stores only a digest with a 30-minute expiry and does not audit secrets", async () => {
    const { service, store, auditLog } = createService();
    const result = await service.initiatePasswordReset({ id: "admin-1", username: "admin" }, "user-1", {});
    assert.equal(result.token, "raw-reset-token");
    assert.equal(store.resetTokens.length, 1);
    assert.equal(store.resetTokens[0].tokenHash, "hashed-reset-token");
    assert.equal(JSON.stringify(auditLog.records.at(-1)).includes("raw-reset-token"), false);
    assert.ok(new Date(store.resetTokens[0].expiresAt).getTime() - Date.now() <= 30 * 60 * 1000);
  });

  it("admin reset initiation refuses an account that is not active", async () => {
    const store = createAuthStore();
    store.findUserById = async () => ({ id: "user-1", status: "disabled" });
    const { service } = createService({ store });
    await assert.rejects(() => service.initiatePasswordReset({ id: "admin-1", username: "admin" }, "user-1", {}), { name: "BadRequestException" });
    assert.equal(store.resetTokens.length, 0);
  });

  it("auth store consumes a valid reset token only once before changing credentials", async () => {
    let used = false;
    const writes = [];
    const tx = {
      async $queryRaw() {},
      passwordResetToken: {
        async findFirst() { return used ? null : { id: "reset-1", userId: "user-1", credentialVersion: 0 }; },
        async updateMany({ data }) { if (data.usedAt && !used) { used = true; return { count: 1 }; } return { count: 0 }; }
      },
      user: {
        async findUnique() { return { id: "user-1", status: "active", credentialVersion: 0 }; },
        async update(input) { writes.push(input); }
      },
      session: { async updateMany(input) { writes.push(input); } }
    };
    const store = new AuthStore({ $transaction: async (callback) => callback(tx) });
    assert.equal(await store.completePasswordReset("digest", "new-hash"), "user-1");
    assert.equal(await store.completePasswordReset("digest", "new-hash"), null);
    assert.equal(writes.length, 2);
  });

  it("auth store activates a pending account once and revokes stale credentials", async () => {
    let used = false;
    const writes = [];
    const tx = {
      async $queryRaw() {},
      accountActivationToken: {
        async findFirst() { return used ? null : { id: "activation-1", userId: "user-1", credentialVersion: 0 }; },
        async updateMany({ where, data }) {
          writes.push({ activationWhere: where, data });
          if (where.id === "activation-1" && data.usedAt && !used) {
            used = true;
            return { count: 1 };
          }
          return { count: 0 };
        }
      },
      user: {
        async findUnique() { return { id: "user-1", status: "pending_activation", credentialVersion: 0 }; },
        async update(input) { writes.push(input); }
      },
      session: { async updateMany(input) { writes.push(input); } },
      passwordResetToken: { async updateMany(input) { writes.push(input); } }
    };
    const store = new AuthStore({ $transaction: async (callback) => callback(tx) });
    assert.deepEqual(await store.completeAccountActivation("digest", "new-hash"), { userId: "user-1", status: "active" });
    assert.equal(await store.completeAccountActivation("digest", "new-hash"), null);
    assert.deepEqual(writes.find((write) => write.data?.status === "active").data, { passwordHash: "new-hash", status: "active", mustChangePassword: false, credentialVersion: { increment: 1 } });
  });

  it("auth store sizes new sessions from session_timeout_minutes and falls back to 720 when invalid", async () => {
    let parameter = { value: "30" };
    const created = [];
    const tx = {
      async $queryRaw() {},
      user: { async findUnique() { return { id: "user-1", status: "active", credentialVersion: 0 }; } },
      systemParameter: { async findUnique() { return parameter; } },
      session: { async create({ data }) { created.push(data); return { id: "s", userId: data.userId, createdAt: new Date(), expiresAt: data.expiresAt, revokedAt: null, credentialVersion: 0 }; } }
    };
    const store = new AuthStore({ $transaction: async (callback) => callback(tx) });
    const minutesOf = () => Math.round((created.at(-1).expiresAt.getTime() - Date.now()) / 60000);
    const { token } = await store.createSession("user-1", 0);
    assert.equal(minutesOf(), 30);
    assert.equal(created.at(-1).id, createHash("sha256").update(token).digest("hex"));
    parameter = { value: "5" };
    await store.createSession("user-1", 0);
    assert.equal(minutesOf(), 720);
    parameter = null;
    await store.createSession("user-1", 0);
    assert.equal(minutesOf(), 720);
  });

  it("auth store revokes all sessions and outstanding reset tokens when a password changes", async () => {
    const writes = [];
    const tx = {
      user: { async updateMany(input) { writes.push(input); return { count: 1 }; } },
      session: { async updateMany(input) { writes.push(input); } },
      passwordResetToken: { async updateMany(input) { writes.push(input); } },
      auditLog: { async create(input) { writes.push(input); } }
    };
    const store = new AuthStore({ $transaction: async (callback) => callback(tx) });
    assert.equal(await store.changePassword("user-1", "new-hash", 0, { action: "change-password", username: "admin" }), true);
    assert.deepEqual(writes[0], { where: { id: "user-1", status: "active", credentialVersion: 0 }, data: { passwordHash: "new-hash", mustChangePassword: false, credentialVersion: { increment: 1 } } });
    assert.deepEqual(writes[1].where, { userId: "user-1", revokedAt: null });
    assert.deepEqual(writes[2].where, { userId: "user-1", usedAt: null });
  });

  it("oversized login credentials are rejected before auth lookup or hash verification", async () => {
    const pipe = new LoginRequestPipe();
    const store = createAuthStore();
    const { service, passwordService } = createService({ store });

    assert.throws(() => pipe.transform({ username: "a".repeat(129), password: "x" }), {
      name: "BadRequestException"
    });
    assert.throws(() => pipe.transform({ username: "admin", password: "x".repeat(257) }), {
      name: "BadRequestException"
    });

    assert.equal(store.findUserByUsernameCalls, 0);
    assert.equal(passwordService.verifyPasswordCalls, 0);

    await service.login(pipe.transform({ username: "admin", password: "correct-password" }), {});
    assert.equal(store.findUserByUsernameCalls, 1);
    assert.equal(passwordService.verifyPasswordCalls, 1);
  });

  it("unknown usernames still run password verification to reduce timing leakage", async () => {
    const { service, passwordService, store } = createService();

    await assert.rejects(
      () => service.login({ username: "missing-user", password: "wrong" }, { ip: "127.0.0.1" }),
      UnauthorizedException
    );

    assert.equal(store.findUserByUsernameCalls, 1);
    assert.equal(passwordService.verifyPasswordCalls, 1);
  });

  it("malformed stored password hashes fail closed", async () => {
    const passwordService = new PasswordService();

    for (const storedHash of ["", "plaintext", "scrypt:salt:not-hex", "scrypt:salt:abcd"]) {
      assert.equal(await passwordService.verifyPassword("password", storedHash), false);
    }
  });

  it("rate protection rejects excessive login failures", async () => {
    const { service } = createService({ passwordIsValid: false });

    for (let index = 0; index < 5; index += 1) {
      await assert.rejects(
        () => service.login({ username: "admin", password: "wrong" }, { ip: "127.0.0.1" }),
        UnauthorizedException
      );
    }

    await assert.rejects(
      () => service.login({ username: "admin", password: "wrong" }, { ip: "127.0.0.1" }),
      (error) => error instanceof HttpException && error.getStatus() === 429
    );
  });

  it("audit logs fail closed for non-admin users", async () => {
    const { service } = createService();
    const controller = new AuthController(service);

    await assert.rejects(
      () => controller.auditLogs({ currentUser: { role: "leadership" } }),
      (error) => error instanceof ForbiddenException && error.getStatus() === 403
    );
  });
});
