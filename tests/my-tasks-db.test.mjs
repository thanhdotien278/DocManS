import "dotenv/config";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { AuditLogService } from "../dist/apps/api/auth/audit-log.service.js";
import { MyTasksService } from "../dist/apps/api/my-tasks/my-tasks.service.js";
import { ApprovalRoutingService } from "../dist/apps/api/approvals/approval-routing.service.js";
import { ApprovedProjectsService } from "../dist/apps/api/approved-projects/approved-projects.service.js";
import { AcceptanceCouncilService } from "../dist/apps/api/approved-projects/acceptance-council.service.js";
import { IrbCouncilService } from "../dist/apps/api/approved-projects/irb-council.service.js";
import { ProposalReviewAssignmentsService } from "../dist/apps/api/proposal-evaluations/proposal-review-assignments.service.js";
import { ResearchProposalsService } from "../dist/apps/api/research-proposals/research-proposals.service.js";
import { ProposalParticipationService } from "../dist/apps/api/research-proposals/proposal-participation.service.js";
import { ProposalReviewAccessService } from "../dist/apps/api/proposals-shared/proposal-review-access.service.js";
import { ProposalManagementOfficerService } from "../dist/apps/api/proposals-shared/proposal-management-officer.service.js";

const NOW = new Date("2026-12-29T03:00:00Z");
let database;
let db;
let service;
const originalUrl = process.env.DATABASE_URL;

before(async () => {
  database = await createMigratedDatabase("my_tasks");
  process.env.DATABASE_URL = database.url;
  db = new PrismaService();
  const audit = new AuditLogService(db);
  const participation = new ProposalParticipationService(db);
  const reviewAccess = new ProposalReviewAccessService(db);
  const projects = new ApprovedProjectsService(db, audit);
  service = new MyTasksService(
    db,
    new ResearchProposalsService(db, audit, participation, reviewAccess, new ProposalManagementOfficerService(db)),
    projects,
    new ApprovalRoutingService(db, audit),
    new ProposalReviewAssignmentsService(db, audit, participation, reviewAccess),
    new AcceptanceCouncilService(db, projects),
    new IrbCouncilService(db, projects)
  );
});

after(async () => {
  await db?.$disconnect();
  process.env.DATABASE_URL = originalUrl;
  await database?.drop();
});

test("việc của tôi: đúng người, đúng thứ tự, mất khi thu hồi phân công", async () => {
  const unit = await db.organizationUnit.create({ data: { code: "U", name: "Đơn vị" } });
  const user = async (username, systemRole) => {
    const row = await db.user.create({ data: { username, usernameKey: username, displayName: username, passwordHash: "x", status: "active", systemRole, unit: unit.name, organizationScopes: { create: [{ organizationUnitId: unit.id, isPrimary: true }] } } });
    return { id: row.id, username, displayName: username, systemRole, unit: unit.name, organizationScopes: [{ id: unit.id, code: unit.code, name: unit.name }] };
  };
  const pi = await user("pi", "RESEARCHER_INTERNAL_USER");
  const member = await user("member", "RESEARCHER_INTERNAL_USER");
  const idle = await user("idle", "RESEARCHER_INTERNAL_USER");
  const staff = await user("cv", "RESEARCH_MANAGEMENT_STAFF");
  const head = await user("tp", "RESEARCH_MANAGEMENT_HEAD");
  const leader = await user("gd", "LEADERSHIP_APPROVAL_AUTHORITY");
  const admin = await user("qt", "SYSTEM_ADMIN");

  const since = new Date("2025-01-01");
  const draft = await db.researchProposal.create({ data: { ownerId: pi.id, hostOrganizationUnitId: unit.id, title: "Hồ sơ nháp", status: "draft", intakePeriodId: (await db.proposalIntakePeriod.create({ data: { code: "D1", title: "Đợt", status: "open", startsAt: since, endsAt: new Date("2030-01-01"), requiredPackage: {} } })).id } });
  const project = (title, status, sourceId) => db.approvedProject.create({ data: { origin: "historical_import", historicalYear: 2025, hostOrganizationUnitId: unit.id, title, scopeSnapshot: { title }, status, startDate: since, endDate: new Date("2030-01-01"), createdById: head.id } });
  const executing = await project("Đề tài đang chạy", "executing");
  const unassigned = await project("Đề tài chưa có CV", "preparing");
  const members = {};
  for (const [key, who, role] of [["pi", pi, "TOPIC_PI"], ["member", member, "TOPIC_MEMBER"], ["idle", idle, "TOPIC_MEMBER"]]) {
    members[key] = await db.approvedProjectMember.create({ data: { projectId: executing.id, userId: who.id, name: who.displayName, role, participationRole: role, status: "ACTIVE", effectiveFrom: since, createdById: head.id } });
  }
  const officer = await db.projectManagementOfficer.create({ data: { projectId: executing.id, officerUserId: staff.id, assignedById: head.id, status: "ACTIVE", effectiveFrom: since, assignmentContextVersion: {} } });
  await db.projectMilestone.create({ data: { projectId: executing.id, title: "M1", dueDate: new Date("2027-01-03"), responsibleMemberId: members.member.id, createdById: staff.id } });
  await db.projectMilestone.create({ data: { projectId: executing.id, title: "M2", position: 1, dueDate: new Date("2028-01-01"), createdById: staff.id } });
  await db.projectCheckpoint.create({ data: { projectId: executing.id, title: "Kỳ 1", dueDate: new Date("2026-12-01") } });
  await db.approvalSubmission.create({ data: { kind: "PROJECT_EXTENSION", subjectType: "project", subjectId: executing.id, title: "Gia hạn", hostOrganizationUnitId: unit.id, stage: "LEADERSHIP", status: "PENDING", signer: "DIRECTOR_OR_SCIENCE_DEPUTY", submittedById: staff.id, authorRole: staff.systemRole } });

  const mine = async (actor) => service.list(actor, NOW);
  const titles = (result) => result.items.map((item) => item.title);

  const piTasks = await mine(pi);
  // quá hạn trước, rồi còn hạn, không hạn sau cùng
  assert.deepEqual(titles(piTasks).slice(0, 2), ["Nộp báo cáo đến hạn: Kỳ 1", "Cập nhật tiến độ cho mốc: M1"]);
  assert.ok(titles(piTasks).includes("Cập nhật tiến độ cho mốc: M2"));
  assert.ok(piTasks.items.some((item) => item.recordId === draft.id && item.taskType === "proposal_submit"));
  assert.deepEqual({ overdue: piTasks.summary.overdue, dueIn7Days: piTasks.summary.dueIn7Days, pending: piTasks.summary.pending }, { overdue: 1, dueIn7Days: 1, pending: 4 });
  assert.equal(piTasks.items[0].overdueDays, 28);
  assert.equal(piTasks.items[1].remainingDays, 5);

  assert.deepEqual(titles(await mine(member)), ["Cập nhật tiến độ cho mốc: M1"]);
  assert.deepEqual(titles(await mine(idle)), []);
  assert.deepEqual(titles(await mine(admin)), []);
  assert.deepEqual((await mine(leader)).items.map((item) => item.taskType), ["approval_decision"]);
  assert.ok((await mine(head)).items.some((item) => item.taskType === "assign_project_officer" && item.recordId === unassigned.id));

  // Lời mời hội đồng nghiệm thu; báo cáo đã nộp chờ chuyên viên; lãnh đạo tham gia đề tài không được ký đề tài đó.
  await db.acceptanceCouncilMember.create({ data: { projectId: unassigned.id, userId: idle.id, councilRole: "reviewer", invitationStatus: "invited", invitedById: head.id } });
  await db.approvedProject.update({ where: { id: unassigned.id }, data: { status: "pending_acceptance" } });
  assert.deepEqual((await mine(idle)).items.map((item) => item.taskType), ["acceptance_council_invite"]);
  await db.approvedProject.update({ where: { id: unassigned.id }, data: { status: "preparing" } });
  const checkpoint = await db.projectCheckpoint.findFirstOrThrow({ where: { projectId: executing.id } });
  await db.projectReportRevision.create({ data: { projectId: executing.id, checkpointId: checkpoint.id, revision: 1, status: "submitted", authorId: pi.id, progressResults: "Kết quả", submittedAt: NOW } });
  assert.deepEqual((await mine(staff)).items.map((item) => item.taskType), ["report_review"]);
  assert.ok(!(await mine(pi)).items.some((item) => item.taskType === "report_due"));
  await db.approvedProjectMember.create({ data: { projectId: executing.id, userId: leader.id, name: leader.displayName, role: "TOPIC_MEMBER", participationRole: "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: since, createdById: head.id } });
  assert.ok(!(await mine(leader)).items.some((item) => item.taskType === "approval_decision"));

  await db.projectManagementOfficer.create({ data: { projectId: unassigned.id, officerUserId: staff.id, assignedById: head.id, status: "ACTIVE", effectiveFrom: since, assignmentContextVersion: {} } });
  assert.deepEqual((await mine(staff)).items.map((item) => item.taskType).sort(), ["project_setup", "report_review"]);
  await db.projectManagementOfficer.updateMany({ where: { officerUserId: staff.id, id: { not: officer.id } }, data: { status: "REVOKED" } });
  assert.deepEqual((await mine(staff)).items.map((item) => item.taskType), ["report_review"]);
  await db.projectManagementOfficer.update({ where: { id: officer.id }, data: { status: "REVOKED" } });
  assert.deepEqual((await mine(staff)).items, []);

  // Bổ sung đề nghị: chỉ khi còn sửa được (đề tài đang thực hiện), kể cả sau khi đã lưu bản sửa thành draft.
  const request = await db.projectRequest.create({ data: { projectId: executing.id, requestType: "extension", status: "supplement_requested", requesterId: pi.id, currentValues: {}, proposedValues: {}, reason: "x", decisionNote: "Bổ sung minh chứng" } });
  const supplements = async () => (await mine(pi)).items.filter((item) => item.taskType === "request_supplement").length;
  assert.equal(await supplements(), 1);
  await db.projectRequest.update({ where: { id: request.id }, data: { status: "draft" } });
  assert.equal(await supplements(), 1);
  await db.approvedProject.update({ where: { id: executing.id }, data: { status: "pending_acceptance" } });
  assert.equal(await supplements(), 0);
  await db.approvedProject.update({ where: { id: executing.id }, data: { status: "executing" } });
  await db.projectRequest.update({ where: { id: request.id }, data: { decisionNote: null } });
  assert.equal(await supplements(), 0, "bản nháp chưa từng nộp không phải việc bổ sung");

  // Chuyên viên phụ trách hồ sơ mới nộp.
  const submitted = await db.researchProposal.create({ data: { ownerId: pi.id, hostOrganizationUnitId: unit.id, title: "Hồ sơ đã nộp", status: "submitted", submittedAt: new Date("2026-12-20"), intakePeriodId: draft.intakePeriodId } });
  await db.proposalSubmissionEvent.create({ data: { proposalId: submitted.id, actorId: pi.id, fromStatus: "draft", toStatus: "submitted", submittedAt: new Date("2026-12-20"), snapshot: { members: [], attachments: [], requiredPackage: [] } } });
  await db.proposalManagementOfficer.create({ data: { proposalId: submitted.id, officerUserId: staff.id, assignedById: head.id, effectiveFrom: since } });
  assert.deepEqual((await mine(staff)).items.map((item) => item.taskType), ["proposal_check"]);

  // Hội đồng đạo đức: lời mời, nhận xét, kết luận.
  await db.ethicsDossier.create({ data: { projectId: unassigned.id, applicantUserId: pi.id, hostOrganizationUnitId: unit.id, status: "submitted", sections: {}, sourceContext: {}, createdById: pi.id } });
  const council = await db.irbCouncil.create({ data: { projectId: unassigned.id, createdById: head.id } });
  const reviewer = await user("irb-rv", "RESEARCHER_INTERNAL_USER");
  const secretary = await user("irb-tk", "RESEARCHER_INTERNAL_USER");
  for (const [who, councilRole] of [[reviewer, "reviewer"], [secretary, "council_secretary"]]) {
    await db.irbCouncilMember.create({ data: { councilId: council.id, projectId: unassigned.id, userId: who.id, councilRole, invitedById: head.id } });
  }
  const types = async (actor) => (await mine(actor)).items.map((item) => item.taskType);
  assert.deepEqual(await types(reviewer), ["irb_council_invite"]);
  await db.irbCouncilMember.updateMany({ where: { councilId: council.id }, data: { invitationStatus: "accepted", councilEstablishedAt: NOW } });
  await db.irbCouncil.update({ where: { id: council.id }, data: { status: "established", establishedAt: NOW } });
  assert.deepEqual(await types(reviewer), ["irb_review"]);
  assert.deepEqual(await types(secretary), ["irb_conclusion"]);
});
