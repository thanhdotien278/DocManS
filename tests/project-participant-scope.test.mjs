import assert from "node:assert/strict";
import test from "node:test";
import { projectViewerAuthorizationV1 } from "../dist/apps/api/approved-projects/project-capability-v1.js";

// docs/permission-matrix.md: chủ nhiệm và thành viên có quyền trên đề tài của mình dù đơn vị chủ trì khác đơn vị của họ; đơn vị không quyết định quyền nào.
const project = { id: "p1", ownerId: "pi", hostOrganizationUnitId: "unit-1", status: "executing", updatedAt: new Date(), aggregateVersion: 1, relationshipVersion: 1, acceptanceDossier: { status: "draft" } };
const view = (role, { id = "x", unit = "unit-2", participant, responsibleMember = false, officer = false } = {}) => projectViewerAuthorizationV1({
  actor: { id, username: id, displayName: id, systemRole: role, unit: "unit", organizationScopes: [{ id: unit, code: unit, name: unit }] },
  project,
  responsibleMember,
  ...(participant ? { participant: { isParticipant: true, role: participant } } : {}),
  ...(officer ? { projectOfficer: { officerUserId: id, status: "ACTIVE", effectiveFrom: new Date(0), effectiveUntil: null } } : {})
}).allowedActions;
const NCV = "RESEARCHER_INTERNAL_USER";

test("chủ nhiệm ngoài phạm vi đơn vị vẫn làm được việc của chủ nhiệm", () => {
  const actions = view(NCV, { id: "pi" });
  for (const action of ["project.read", "project.monitor", "project.report.submit", "project.adjustment.submit", "project.extension.submit", "project.milestone.update-progress", "acceptance-dossier.submit"]) assert(actions.includes(action), action);
});

test("thành viên phụ trách và thư ký ngoài phạm vi đơn vị xem được và làm được phần của mình", () => {
  const member = view(NCV, { participant: "TOPIC_MEMBER", responsibleMember: true });
  for (const action of ["project.read", "project.evidence.contribute", "project.milestone.update-progress", "acceptance-dossier.contribute"]) assert(member.includes(action), action);
  assert(!member.includes("project.report.submit"));
  assert(view(NCV, { participant: "TOPIC_SECRETARY" }).includes("acceptance-dossier.contribute"));
});

test("người không có quan hệ vẫn bị chặn; cán bộ quản lý xét theo vai trò, không theo đơn vị", () => {
  for (const role of [NCV, "RESEARCH_MANAGEMENT_STAFF"]) assert(!view(role).includes("project.read"), role);
  for (const [role, options] of [["RESEARCH_MANAGEMENT_STAFF", { officer: true }], ["RESEARCH_MANAGEMENT_DEPUTY_HEAD", {}], ["RESEARCH_OVERSIGHT_AUTHORITY", {}]]) {
    assert(view(role, options).includes("project.read"), role);
  }
});

test("Giám đốc làm chủ nhiệm đề tài ngoài phạm vi vẫn không được ký đề tài của mình", () => {
  const signOf = (options) => view("LEADERSHIP_APPROVAL_AUTHORITY", options).filter((action) => /sign|\.approve$/.test(action));
  assert(signOf({}).length > 0);
  assert.deepEqual(signOf({ id: "pi" }), []);
});

test("thành viên đang giữ ghế hội đồng IRB của đề tài đọc như thành viên, không được nhận xét hay kết luận", () => {
  const actions = projectViewerAuthorizationV1({
    actor: { id: "x", username: "x", displayName: "x", systemRole: NCV, unit: "unit", organizationScopes: [] },
    project,
    participant: { isParticipant: true, role: "TOPIC_MEMBER" },
    irbCouncil: { established: true, projectMember: true, seat: { councilRole: "council_member", invitationStatus: "accepted" } }
  }).allowedActions;
  for (const action of ["project.read", "ethics-dossier.read", "irb-council.read"]) assert(actions.includes(action), action);
  assert.deepEqual(actions.filter((action) => /^irb-council\.|^ethics-dossier\./.test(action) && !action.endsWith(".read")), []);
});
