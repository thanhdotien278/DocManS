import assert from "node:assert/strict";
import { test } from "node:test";

const skip = !process.features.typescript && "Node này không nạp được TypeScript";

test("việc tiếp theo trên hồ sơ chỉ suy ra từ allowedActions của backend", { skip }, async () => {
  const { proposalNextStep } = await import("../apps/web/src/lib/proposal-next-step.ts");
  const proposal = (allowedActions, extra = {}) => ({ status: "submitted", viewerAuthorization: { allowedActions }, managementOfficer: { resolved: true, current: null, history: [] }, ...extra });

  assert.equal(proposalNextStep(proposal(["proposal.read", "proposal.file.read"])), null);
  assert.equal(proposalNextStep({ status: "submitted" }), null);
  assert.equal(proposalNextStep(proposal(["proposal.completeness.check", "proposal.decision.approve"])).waiting, "Chờ bạn quyết định phê duyệt");
  assert.equal(proposalNextStep(proposal(["proposal.submit"])).waiting, "Hoàn thiện và nộp hồ sơ");
  const assign = ["proposal.management-officer.assign"];
  assert.equal(proposalNextStep(proposal(assign)).waiting, "Phân công chuyên viên phụ trách");
  assert.equal(proposalNextStep(proposal(assign, { managementOfficer: { resolved: true, current: { id: "a" }, history: [] } })), null);
  assert.equal(proposalNextStep(proposal(assign, { managementOfficer: { resolved: false, current: null, history: [] } })), null);
  assert.equal(proposalNextStep(proposal(assign, { status: "approved" })), null);
});
