import assert from "node:assert/strict";
import test from "node:test";
import { projectViewerAuthorizationV1 } from "../dist/apps/api/approved-projects/project-capability-v1.js";
import { projectProposalViewerAuthorizationV1 } from "../dist/apps/api/permissions/proposal-capability-v1.js";
import { projectMilestoneProgressPipe } from "../dist/apps/api/approved-projects/approved-projects.dto.js";
import { ApprovedProjectsService } from "../dist/apps/api/approved-projects/approved-projects.service.js";
import { ApprovalRoutingService } from "../dist/apps/api/approvals/approval-routing.service.js";

// docs/permission-matrix.md §7: TB giao chuyên viên như TP; Phó phòng chỉ xem. Đơn vị không quyết định quyền nào.
const now = new Date();
const project = { id: "project-1", ownerId: "pi", hostOrganizationUnitId: "unit-1", status: "executing", updatedAt: now, aggregateVersion: 1, relationshipVersion: 1 };
const view = (role, { scoped = true, member = false } = {}) => projectViewerAuthorizationV1({
  actor: { id: "x", username: "x", displayName: "x", systemRole: role, unit: "unit", organizationScopes: scoped ? [{ id: "unit-1", code: "UNIT", name: "Unit" }] : [] },
  project,
  ...(member ? { participant: { isParticipant: true, role: "TOPIC_MEMBER" } } : {})
}).allowedActions;

test("Trưởng ban assigns and revokes the project officer in any unit, but not on own projects", () => {
  for (const action of ["project.officer.assign", "project.officer.revoke"]) {
    assert(view("RESEARCH_BOARD_HEAD").includes(action), action);
    assert(view("RESEARCH_BOARD_HEAD", { scoped: false }).includes(action), action);
    assert(!view("RESEARCH_BOARD_HEAD", { member: true }).includes(action), action);
    for (const role of ["RESEARCH_MANAGEMENT_DEPUTY_HEAD", "RESEARCH_MANAGEMENT_STAFF", "LEADERSHIP_APPROVAL_AUTHORITY"]) assert(!view(role).includes(action), `${role} ${action}`);
  }
});

test("Phó phòng reads and monitors projects of any unit and nothing else", () => {
  const allowed = view("RESEARCH_MANAGEMENT_DEPUTY_HEAD");
  assert.deepEqual(allowed.filter((action) => !/\.(read|monitor)$/.test(action)), []);
  assert(allowed.includes("project.read") && allowed.includes("project.monitor"));
  assert(!allowed.includes("ethics-dossier.read"));
  assert.deepEqual(view("RESEARCH_MANAGEMENT_DEPUTY_HEAD", { scoped: false }), allowed);
});

test("Phó phòng là chủ nhiệm đọc được hồ sơ đạo đức của đề tài mình", () => {
  const pi = projectViewerAuthorizationV1({
    actor: { id: "pi", username: "pi", displayName: "pi", systemRole: "RESEARCH_MANAGEMENT_DEPUTY_HEAD", unit: "unit", organizationScopes: [{ id: "unit-1", code: "UNIT", name: "Unit" }] },
    project,
    participant: { isParticipant: true, role: "TOPIC_PI" }
  }).allowedActions;
  assert(pi.includes("ethics-dossier.read") && pi.includes("ethics-dossier.create"));
  assert(!view("RESEARCH_MANAGEMENT_DEPUTY_HEAD", { member: true }).includes("ethics-dossier.read"));
});

test("Trưởng ban assigns the proposal officer like Trưởng phòng; CV and Phó phòng do not", () => {
  const can = (systemRole, unit = "unit-1") => projectProposalViewerAuthorizationV1({
    actor: { id: "x", username: "x", systemRole, organizationScopes: [{ id: unit }] },
    proposal: { id: "p-1", hostOrganizationUnitId: "unit-1", status: "submitted", updatedAt: now, authorizationContextUpdatedAt: now, authorizationRelationshipVersion: 1, authorizationConflictVersion: 1, authorizationDelegationVersion: 0 },
    participation: { role: "none", label: "", roles: [], labels: [], isOwner: false, isParticipant: false, relationshipEffectiveFrom: {}, relationshipEffectiveUntil: {} },
    reviewAccess: { isAssignedReviewer: false },
    managementOfficer: { resolved: true, officer: null },
    canRead: true, canEdit: false, canManageFiles: false
  }).allowedActions.includes("proposal.management-officer.assign");
  assert(can("RESEARCH_MANAGEMENT_HEAD"));
  assert(can("RESEARCH_BOARD_HEAD"));
  assert(can("RESEARCH_BOARD_HEAD", "unit-2"));
  assert(!can("RESEARCH_MANAGEMENT_STAFF"));
  assert(!can("RESEARCH_MANAGEMENT_DEPUTY_HEAD"));
});

test("story 16.1: only PI or a responsible member may update milestone progress, only while executing", () => {
  const run = (over) => projectViewerAuthorizationV1({
    actor: { id: "x", username: "x", displayName: "x", systemRole: "RESEARCHER_INTERNAL_USER", unit: "unit", organizationScopes: [{ id: "unit-1", code: "UNIT", name: "Unit" }] },
    project: { ...project, ...over.project },
    participant: { isParticipant: true, role: "TOPIC_MEMBER" },
    responsibleMember: over.responsible
  }).allowedActions.includes("project.milestone.update-progress");
  assert(run({ responsible: true }));
  assert(!run({ responsible: false }));
  assert(!run({ responsible: true, project: { status: "paused" } }));
  for (const bad of [100, -1, 1.5, "50", undefined]) assert.throws(() => projectMilestoneProgressPipe.transform({ progressPercent: bad }), /0 đến 99/, String(bad));
  assert.equal(projectMilestoneProgressPipe.transform({ progressPercent: 0 }).progressPercent, 0);
});

test("approval history hides money tờ trình from a Phó phòng who is not a project member", async () => {
  const rows = ["LIQUIDATION", "FUNDING_INCREASE", "PROJECT_EXTENSION"].map((kind, i) => ({ id: `a${i}`, kind, subjectType: "project", subjectId: "project-1", submittedById: "other", steps: [] }));
  const kinds = async (member) => {
    const service = new ApprovalRoutingService({ approvalSubmission: { findMany: async () => rows }, approvedProjectMember: { findFirst: async () => member } }, {});
    service.canReadSubject = async () => true;
    service.toResponse = (row) => row.kind;
    return (await service.forSubject({ id: "pp", systemRole: "RESEARCH_MANAGEMENT_DEPUTY_HEAD", organizationScopes: [] }, "project", "project-1")).submissions;
  };
  assert.deepEqual(await kinds(null), ["PROJECT_EXTENSION"]);
  assert.deepEqual(await kinds({ id: "m" }), ["LIQUIDATION", "FUNDING_INCREASE", "PROJECT_EXTENSION"]);
});

test("Phó phòng outside the project does not receive liquidation free text", () => {
  const service = new ApprovedProjectsService({}, {}, {});
  const project = { status: "closed", members: [], liquidations: [{ id: "l1", status: "REJECTED", report: "Thu hồi 70 triệu", decisionNote: "Còn 70 triệu" }] };
  const read = (systemRole) => service.liquidationView(project, { id: "x", systemRole, organizationScopes: [] }, null).current;
  assert.deepEqual([read("RESEARCH_MANAGEMENT_DEPUTY_HEAD").report, read("RESEARCH_MANAGEMENT_DEPUTY_HEAD").decisionNote], [null, null]);
  assert.equal(read("RESEARCH_MANAGEMENT_HEAD").decisionNote, "Còn 70 triệu");
});
