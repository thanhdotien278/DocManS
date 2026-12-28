import assert from "node:assert/strict";
import { test } from "node:test";
import { AdminConfigService } from "../dist/apps/api/admin/admin-config.service.js";
import { projectViewerAuthorizationV1 } from "../dist/apps/api/approved-projects/project-capability-v1.js";
import { irbConflictOptionEnabled, IRB_SEAT_SIGNER_KEY } from "../dist/apps/api/proposals-shared/irb-conflict-policy.js";

const allowed = (systemRole, facts) => projectViewerAuthorizationV1({
  actor: { id: "u1", systemRole, organizationScopes: [{ id: "o1" }] },
  project: { id: "p1", ownerId: "pi", updatedAt: new Date(), status: "executing", hostOrganizationUnitId: "o1", ethicsDossier: { status: "submitted" } },
  irbCouncil: { canForm: false, seat: { councilRole: "council_member", invitationStatus: "accepted" }, established: true, pendingStage: null, pendingCertificateStage: null, projectMember: false, concluded: false, conclusionDecision: null, ...facts }
}).allowedActions;

test("người ký giữ ghế IRB chỉ ký được khi admin bật", () => {
  const sign = "project.extension.approve";
  assert.ok(!allowed("LEADERSHIP_APPROVAL_AUTHORITY", {}).includes(sign));
  assert.ok(allowed("LEADERSHIP_APPROVAL_AUTHORITY", { seatMaySign: true }).includes(sign));
});

test("Phó phòng và PGĐ theo dõi giữ ghế IRB chỉ đọc hồ sơ đạo đức khi admin bật", () => {
  for (const role of ["RESEARCH_MANAGEMENT_DEPUTY_HEAD", "RESEARCH_OVERSIGHT_AUTHORITY"]) {
    assert.ok(!allowed(role, {}).includes("ethics-dossier.read"), role);
    assert.ok(allowed(role, { observerMayRead: true }).includes("ethics-dossier.read"), role);
  }
});

test("chưa lưu hoặc đọc lỗi thì coi như tắt", async () => {
  assert.equal(await irbConflictOptionEnabled({ systemParameter: { findUnique: async () => null } }, IRB_SEAT_SIGNER_KEY), false);
  assert.equal(await irbConflictOptionEnabled({}, IRB_SEAT_SIGNER_KEY), false);
});

test("admin thấy hai tuỳ chọn đang tắt, bật được, không nhân đôi dòng", async () => {
  const rows = [];
  const systemParameter = {
    findMany: async () => [...rows],
    upsert: async ({ where, update, create }) => {
      const found = rows.find((row) => row.key === where.key);
      if (found) return Object.assign(found, update);
      const row = { id: create.key, ...create };
      rows.push(row);
      return row;
    }
  };
  const service = new AdminConfigService({ systemParameter, $transaction: async (work) => work({ systemParameter }) }, { record: async () => {} });
  const keys = ["irb_member_can_sign_own_project", "irb_observer_can_read_ethics_dossier"];
  assert.deepEqual((await service.listSystemParameters()).map((row) => [row.key, row.value]), keys.map((key) => [key, "false"]));
  for (const key of keys) await service.updateSystemParameter({ id: "admin" }, { key, value: "true", label: "x" });
  assert.deepEqual((await service.listSystemParameters()).map((row) => [row.key, row.value]), keys.map((key) => [key, "true"]));
  await assert.rejects(() => service.updateSystemParameter({ id: "admin" }, { key: keys[0], value: "yes", label: "x" }));
});
