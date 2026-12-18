import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ForbiddenException, PayloadTooLargeException } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants.js";
import { AuthRateLimitService } from "../dist/apps/api/auth/auth-rate-limit.service.js";
import { requireRoles } from "../dist/apps/api/auth/roles.guard.js";
import { MAX_TOTAL_UPLOAD_BODY_BYTES, maxContentLengthGuard } from "../dist/apps/api/modules/files/upload-limits.js";
import { ProposalIntakePeriodsController } from "../dist/apps/api/proposal-intake-periods/proposal-intake-periods.controller.js";
import { ScientificDocumentsController } from "../dist/apps/api/scientific-documents/scientific-documents.controller.js";
import { ApprovedProjectsController } from "../dist/apps/api/approved-projects/approved-projects.controller.js";
import { ConferencesController, ConferenceProgramController } from "../dist/apps/api/conferences/conferences.controller.js";
import { StudentResearchController } from "../dist/apps/api/student-research/student-research.controller.js";

const httpContext = (request) => ({
  switchToHttp: () => ({ getRequest: () => request })
});

test("requireRoles chặn vai trò không được phép và cho phép vai trò hợp lệ", () => {
  const guard = requireRoles("RESEARCH_MANAGEMENT_STAFF", "RESEARCH_MANAGEMENT_HEAD");
  assert.equal(guard.canActivate(httpContext({ currentUser: { systemRole: "RESEARCH_MANAGEMENT_STAFF" } })), true);
  assert.equal(guard.canActivate(httpContext({ currentUser: { systemRole: "RESEARCH_MANAGEMENT_HEAD" } })), true);
  assert.throws(
    () => guard.canActivate(httpContext({ currentUser: { systemRole: "STUDENT_USER" } })),
    (err) => err instanceof ForbiddenException && err.getStatus() === 403
  );
  assert.throws(() => guard.canActivate(httpContext({})), ForbiddenException);
});

test("maxContentLengthGuard chặn payload vượt giới hạn 60 MB bằng HTTP 413", () => {
  const guard = maxContentLengthGuard();
  assert.equal(guard.canActivate(httpContext({ headers: { "content-length": String(MAX_TOTAL_UPLOAD_BODY_BYTES) } })), true);
  assert.equal(guard.canActivate(httpContext({ headers: {} })), true);
  assert.throws(
    () => guard.canActivate(httpContext({ headers: { "content-length": String(MAX_TOTAL_UPLOAD_BODY_BYTES + 1) } })),
    (err) => err instanceof PayloadTooLargeException && err.getStatus() === 413
  );
});

test("các endpoint upload chỉ dành cho quản trị/quản lý đều gắn Role Guard chặn STUDENT_USER trước Multer", () => {
  const endpoints = [
    [ProposalIntakePeriodsController, "createPeriod"],
    [ProposalIntakePeriodsController, "updatePeriod"],
    [ScientificDocumentsController, "createDocument"],
    [ScientificDocumentsController, "updateDocument"],
    [ApprovedProjectsController, "previewHistoricalExcel"],
    [ApprovedProjectsController, "commitHistoricalExcel"],
    [ConferencesController, "importInvitations"],
    [ConferenceProgramController, "uploadProceedings"],
    [StudentResearchController, "uploadTemplate"]
  ];

  for (const [ControllerClass, methodName] of endpoints) {
    const guards = Reflect.getMetadata(GUARDS_METADATA, ControllerClass.prototype[methodName]) ?? [];
    assert.ok(guards.length >= 1, `${ControllerClass.name}.${methodName} phải có @UseGuards cấp method`);
    assert.throws(
      () => guards[0].canActivate(httpContext({ currentUser: { systemRole: "STUDENT_USER" } })),
      ForbiddenException,
      `${ControllerClass.name}.${methodName} phải chặn STUDENT_USER trước Multer`
    );
  }
  const intakeGuards = Reflect.getMetadata(GUARDS_METADATA, ProposalIntakePeriodsController.prototype.createPeriod) ?? [];
  assert.ok(intakeGuards.length >= 2, "ProposalIntakePeriodsController.createPeriod phải có maxContentLengthGuard");
  assert.throws(
    () => intakeGuards[1].canActivate(httpContext({ headers: { "content-length": String(MAX_TOTAL_UPLOAD_BODY_BYTES + 1) } })),
    PayloadTooLargeException
  );
});

test("AuthRateLimitService dọn entry hết hạn trước rồi eviction entry cũ nhất để giữ trần cứng 10_000", () => {
  const baseNow = 1_000_000_000;

  const flooded = new AuthRateLimitService();
  for (let i = 0; i < 5; i += 1) flooded.recordFailure("old-user", baseNow);
  assert.throws(() => flooded.assertCanAttempt("old-user", baseNow), (err) => err.getStatus() === 429);

  for (let i = 0; i < 10_000; i += 1) flooded.recordFailure(`flood-${i}`, baseNow + 1000);
  for (let i = 0; i < 4; i += 1) flooded.recordFailure("flood-9999", baseNow + 1000);

  assert.equal(flooded.attempts.size, 10_000);
  assert.doesNotThrow(() => flooded.assertCanAttempt("old-user", baseNow + 1000));
  assert.throws(() => flooded.assertCanAttempt("flood-9999", baseNow + 1000), (err) => err.getStatus() === 429);

  const mixed = new AuthRateLimitService();
  for (let i = 0; i < 500; i += 1) mixed.recordFailure(`expired-${i}`, baseNow);
  const activeNow = baseNow + 10 * 60 * 1000;
  for (let i = 0; i < 5; i += 1) mixed.recordFailure("active-0", activeNow);
  for (let i = 1; i < 9_500; i += 1) mixed.recordFailure(`active-${i}`, activeNow);

  mixed.recordFailure("trigger-prune", baseNow + 16 * 60 * 1000);
  assert.equal(mixed.attempts.size, 9_501);
  assert.throws(() => mixed.assertCanAttempt("active-0", baseNow + 16 * 60 * 1000), (err) => err.getStatus() === 429);
});
