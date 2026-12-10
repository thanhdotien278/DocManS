// @ts-ignore runtime package is JavaScript; API imports the TypeScript contract.
import type { AuthorizationDecisionCodeV1, PermissionActionV1, ViewerAuthorizationV1, ViewerRelationshipV1 } from "@rtms/permissions";
import type { SafeUserContext } from "../auth/auth.types.js";
import { publicAuthorizationReasonV1 } from "../permissions/authorization-v1.service.js";

export const PROJECT_ACTIONS: PermissionActionV1[] = [
  "project.read", "project.monitor", "project.setup.configure", "project.setup.confirm", "project.plan.maintain", "project.officer.assign", "project.officer.revoke",
  "project.report.draft", "project.report.submit", "project.report.review", "project.report.request-supplement", "project.report.accept",
  "project.evidence.contribute",
  "project.adjustment.create", "project.adjustment.edit-draft", "project.adjustment.submit", "project.adjustment.review", "project.adjustment.request-supplement", "project.adjustment.approve", "project.adjustment.reject", "project.adjustment.withdraw",
  "project.extension.create", "project.extension.edit-draft", "project.extension.submit", "project.extension.validate", "project.extension.prepare", "project.extension.request-supplement", "project.extension.approve", "project.extension.reject", "project.extension.withdraw",
  "project.history.read",
  "project.historical-archive.manage",
  "ethics-dossier.read", "ethics-dossier.create", "ethics-dossier.edit", "ethics-dossier.submit", "ethics-dossier.request-supplement",
  "irb-council.read", "irb-council.invite", "irb-council.revoke", "irb-council.respond", "irb-council.submit", "irb-council.sign", "irb-council.review", "irb-council.conclude", "irb-council.submit-certificate", "irb-council.sign-certificate",
  "acceptance-dossier.read", "acceptance-dossier.create", "acceptance-dossier.edit", "acceptance-dossier.contribute", "acceptance-dossier.submit", "acceptance-dossier.request-supplement",
  "acceptance-council.invite", "acceptance-council.revoke", "acceptance-council.respond", "acceptance-council.submit", "acceptance-council.sign", "acceptance-council.record-result"
];

export const PROJECT_STATUSES = {
  preparing: "preparing",
  executing: "executing",
  paused: "paused",
  pendingAcceptance: "pending_acceptance",
  accepted: "accepted",
  failed: "failed",
  closed: "closed"
} as const;

export const TERMINAL_REQUEST_STATUSES = ["approved", "rejected", "withdrawn"];

export type ProjectOfficerFact = {
  officerUserId: string;
  status: string;
  effectiveFrom: Date;
  effectiveUntil: Date | null;
};

export type ProjectCapabilityInput = {
  actor: SafeUserContext;
  project: {
    id: string;
    ownerId: string;
    hostOrganizationUnitId: string;
    status: string;
    origin?: string;
    updatedAt: Date;
    aggregateVersion?: number;
    relationshipVersion?: number;
    conflictVersion?: number;
    delegationVersion?: number;
    ethicsDossier?: { status: string } | null;
    acceptanceDossier?: { status: string } | null;
  };
  projectOfficer?: ProjectOfficerFact | null;
  participant?: { isParticipant: boolean; role?: string; effectiveFrom?: string; effectiveUntil?: string | null };
  responsibleMember?: boolean;
  /** D-041 phần 2: "Phụ trách" của vai trò người xem; bật thì PI/thành viên vẫn được thao tác CV phụ trách/TP. Không đổi quyền ký. */
  participantManage?: boolean;
  request?: { requestType: string; status: string; requesterId: string };
  report?: { status: string; authorId: string };
  /** Story 6.9: dữ kiện hội đồng nghiệm thu do loader tính; `seat` là hàng chưa thu hồi của người xem. */
  acceptanceCouncil?: { canForm: boolean; seat: { councilRole: string; invitationStatus: string } | null; established: boolean; pendingStage: string | null; projectMember: boolean };
  /** Story 22.1–22.6: dữ kiện hội đồng IRB do loader tính; giữ fail-closed cho tới các story sau. */
  irbCouncil?: {
    canForm: boolean;
    seat: { councilRole: string; invitationStatus: string } | null;
    established: boolean;
    pendingStage: string | null;
    pendingCertificateStage: string | null;
    projectMember: boolean;
    concluded: boolean;
    conclusionDecision: string | null;
    hasCertificate?: boolean;
    reviewsLocked?: boolean;
    ownReviewSubmitted?: boolean;
  };
};

function isHead(actor: SafeUserContext) { return actor.systemRole === "RESEARCH_MANAGEMENT_HEAD"; }
function isStaff(actor: SafeUserContext) { return actor.systemRole === "RESEARCH_MANAGEMENT_STAFF"; }
function isLeadership(actor: SafeUserContext) { return actor.systemRole === "LEADERSHIP_APPROVAL_AUTHORITY"; }
function isOversight(actor: SafeUserContext) { return actor.systemRole === "RESEARCH_OVERSIGHT_AUTHORITY"; }
function isSignerRole(actor: SafeUserContext) { return actor.systemRole === "LEADERSHIP_APPROVAL_AUTHORITY" || actor.systemRole === "SCIENCE_DEPUTY_DIRECTOR"; }
// GĐ, PGĐ-KH, TP và TB xem toàn Học viện; các vai trò khác theo đơn vị.
function academyWide(actor: SafeUserContext) { return isHead(actor) || isSignerRole(actor) || actor.systemRole === "RESEARCH_BOARD_HEAD"; }
function inScope(actor: SafeUserContext, project: ProjectCapabilityInput["project"]) { return actor.organizationScopes.some((scope) => scope.id === project.hostOrganizationUnitId); }
function activeOfficer(officer: ProjectOfficerFact | null | undefined, actorId: string, asOf = new Date()) {
  return !!officer && officer.status === "ACTIVE" && officer.officerUserId === actorId && officer.effectiveFrom <= asOf && (officer.effectiveUntil === null || asOf < officer.effectiveUntil);
}
function blocked(code: AuthorizationDecisionCodeV1) { return { code, reason: publicAuthorizationReasonV1(code) }; }

export function projectViewerAuthorizationV1(input: ProjectCapabilityInput): ViewerAuthorizationV1 {
  const scoped = inScope(input.actor, input.project);
  const officerFact = input.projectOfficer && activeOfficer(input.projectOfficer, input.actor.id) ? input.projectOfficer : null;
  const hasOfficer = officerFact !== null;
  const participant = input.participant?.isParticipant === true;
  const isPi = input.project.ownerId === input.actor.id && scoped;
  const wide = academyWide(input.actor);
  const canRead = wide || (scoped && (isPi || participant || isOversight(input.actor) || (isStaff(input.actor) && hasOfficer)));
  const canMonitor = wide || (scoped && (isOversight(input.actor) || hasOfficer || isPi || participant));
  // Chữ ký GĐ/PGĐ-KH trên tờ trình là đường quyết định cuối duy nhất (Story 6.11); người trong đề tài không ký.
  const canSign = isSignerRole(input.actor) && !participant && !isPi;
  const notInProject = input.participantManage === true || (!participant && !isPi);
  const canOperate = scoped && isStaff(input.actor) && hasOfficer && notInProject;
  const canHeadDecide = scoped && isHead(input.actor) && notInProject;
  const canPi = isPi && input.project.status === PROJECT_STATUSES.executing;
  const statusesForExecution = [PROJECT_STATUSES.executing, PROJECT_STATUSES.paused];
  const inExecution = statusesForExecution.includes(input.project.status as typeof PROJECT_STATUSES.executing | typeof PROJECT_STATUSES.paused);

  const blockedActions: Array<{ action: PermissionActionV1; code: AuthorizationDecisionCodeV1; reason: string }> = [];
  const allowedActions: PermissionActionV1[] = [];
  for (const action of PROJECT_ACTIONS) {
    const denial = projectActionDenial(action, { ...input, scoped, officer: hasOfficer, participantActive: participant, isPi, canRead, canMonitor, canOperate, canHeadDecide, canSign, canPi, inExecution, notInProject });
    if (denial) blockedActions.push({ action, ...denial });
    else allowedActions.push(action);
  }

  const viewerRelationships: ViewerRelationshipV1[] = [];
  if (isPi) viewerRelationships.push({ type: "TOPIC_PI", status: "ACTIVE", effectiveFrom: input.participant?.effectiveFrom ?? input.project.updatedAt.toISOString(), effectiveUntil: input.participant?.effectiveUntil ?? null });
  if (participant && input.participant?.role) viewerRelationships.push({ type: input.participant.role === "TOPIC_SECRETARY" ? "TOPIC_SECRETARY" : "TOPIC_MEMBER", status: "ACTIVE", effectiveFrom: input.participant.effectiveFrom ?? input.project.updatedAt.toISOString(), effectiveUntil: input.participant.effectiveUntil ?? null });
  if (officerFact) viewerRelationships.push({ type: "PROJECT_MANAGEMENT_OFFICER", status: "ACTIVE", effectiveFrom: officerFact.effectiveFrom.toISOString(), effectiveUntil: officerFact.effectiveUntil?.toISOString() ?? null });
  viewerRelationships.sort((left, right) => left.type.localeCompare(right.type));

  return {
    schemaVersion: "v1",
    systemRole: input.actor.systemRole,
    viewerRelationships,
    allowedActions: allowedActions.sort(),
    blockedActions: blockedActions.sort((left, right) => left.action.localeCompare(right.action)),
    policyVersion: "v1",
    evaluatedAsOf: new Date().toISOString(),
    contextVersion: {
      domain: "approved-project",
      recordId: input.project.id,
      aggregateVersion: input.project.aggregateVersion ?? input.project.updatedAt.getTime(),
      relationshipVersion: input.project.relationshipVersion ?? 0,
      conflictVersion: input.project.conflictVersion ?? 0,
      delegationVersion: input.project.delegationVersion ?? 0,
      policyVersion: "v1"
    },
    accessReasons: [isPi ? "TOPIC_PI" : "", participant ? (input.participant?.role ?? "TOPIC_MEMBER") : "", hasOfficer ? "PROJECT_MANAGEMENT_OFFICER" : "", isHead(input.actor) ? "RESEARCH_MANAGEMENT_HEAD_OVERSIGHT" : "", isLeadership(input.actor) ? "LEADERSHIP_APPROVAL_AUTHORITY_OVERSIGHT" : "", isOversight(input.actor) ? "RESEARCH_OVERSIGHT_AUTHORITY_OVERSIGHT" : ""].filter(Boolean)
  };
}

function projectActionDenial(action: PermissionActionV1, input: ProjectCapabilityInput & { scoped: boolean; officer: boolean; participantActive: boolean; isPi: boolean; canRead: boolean; canMonitor: boolean; canOperate: boolean; canHeadDecide: boolean; canSign: boolean; canPi: boolean; inExecution: boolean; notInProject: boolean }): { code: AuthorizationDecisionCodeV1; reason: string } | null {
  if (action === "project.read" || action === "project.history.read") return input.canRead ? null : blocked("ACTION_NOT_GRANTED");
  if (action === "project.historical-archive.manage") {
    if (input.project.origin !== "historical_import") return blocked("WORKFLOW_STATE_DENIED");
    return input.canOperate ? null : blocked("ACTION_NOT_GRANTED");
  }
  if (action === "project.monitor") return input.canMonitor ? null : blocked("ACTION_NOT_GRANTED");
  if (action === "project.setup.configure" || action === "project.setup.confirm") return input.canOperate && input.project.status === PROJECT_STATUSES.preparing ? null : blocked(input.project.status === PROJECT_STATUSES.preparing ? "ACTION_NOT_GRANTED" : "WORKFLOW_STATE_DENIED");
  if (action === "project.plan.maintain") return input.canOperate && input.inExecution ? null : blocked(input.inExecution ? "ACTION_NOT_GRANTED" : "WORKFLOW_STATE_DENIED");
  if (action === "project.officer.assign" || action === "project.officer.revoke") return input.canHeadDecide ? null : blocked("ACTION_NOT_GRANTED");
  if (action === "project.report.draft" || action === "project.report.submit") {
    if (!(input.canPi && input.isPi)) return blocked(input.inExecution ? "ACTION_NOT_GRANTED" : "WORKFLOW_STATE_DENIED");
    return input.report ? piItemDenial(input.report.authorId, input.report.status, action === "project.report.submit", input) : null;
  }
  if (action === "project.evidence.contribute") return input.project.status === PROJECT_STATUSES.executing && input.scoped && (input.isPi || (input.participantActive && input.responsibleMember)) ? null : blocked(input.inExecution ? "ACTION_NOT_GRANTED" : "WORKFLOW_STATE_DENIED");
  if (action === "project.report.review") return input.canOperate && (!input.report || input.report.status === "submitted") ? null : blocked(input.report && input.report.status !== "submitted" ? "WORKFLOW_STATE_DENIED" : "ACTION_NOT_GRANTED");
  if (action === "project.report.request-supplement") return input.canOperate && (!input.report || ["submitted", "under_review"].includes(input.report.status)) ? null : blocked(input.report && !["submitted", "under_review"].includes(input.report.status) ? "WORKFLOW_STATE_DENIED" : "ACTION_NOT_GRANTED");
  if (action === "project.report.accept") return input.canOperate && (!input.report || input.report.status === "under_review") ? null : blocked(input.report && input.report.status !== "under_review" ? "WORKFLOW_STATE_DENIED" : "ACTION_NOT_GRANTED");
  if (action === "project.adjustment.withdraw" || action === "project.extension.withdraw") return withdrawDenial(action === "project.adjustment.withdraw" ? "adjustment" : "extension", input);
  if (action.startsWith("project.adjustment.")) {
    if (["project.adjustment.create", "project.adjustment.edit-draft", "project.adjustment.submit"].includes(action)) return piRequestDenial("adjustment", action, input);
    if (action === "project.adjustment.review") return input.canOperate && (!input.request || (input.request.requestType === "adjustment" && ["submitted", "under_staff_review"].includes(input.request.status))) ? null : blocked(input.request && input.request.requestType === "adjustment" ? "WORKFLOW_STATE_DENIED" : "ACTION_NOT_GRANTED");
    if (action === "project.adjustment.request-supplement") return input.canOperate && (!input.request || (input.request.requestType === "adjustment" && ["submitted", "under_staff_review"].includes(input.request.status))) ? null : blocked(input.request && input.request.requestType === "adjustment" ? "WORKFLOW_STATE_DENIED" : "ACTION_NOT_GRANTED");
    if (action === "project.adjustment.approve" || action === "project.adjustment.reject") return signDenial("adjustment", input);
  }
  if (action.startsWith("project.extension.")) {
    if (["project.extension.create", "project.extension.edit-draft", "project.extension.submit"].includes(action)) return piRequestDenial("extension", action, input);
    if (action === "project.extension.validate") return input.canOperate && (!input.request || (input.request.requestType === "extension" && input.request.status === "submitted")) ? null : blocked(input.request && input.request.requestType === "extension" ? "WORKFLOW_STATE_DENIED" : "ACTION_NOT_GRANTED");
    if (action === "project.extension.prepare") return input.canOperate && (!input.request || (input.request.requestType === "extension" && input.request.status === "under_staff_validation")) ? null : blocked(input.request && input.request.requestType === "extension" ? "WORKFLOW_STATE_DENIED" : "ACTION_NOT_GRANTED");
    if (action === "project.extension.request-supplement" && !input.request) return input.canOperate ? null : blocked("ACTION_NOT_GRANTED");
    if (action === "project.extension.request-supplement") return input.canOperate && !!input.request && input.request.requestType === "extension" && ["submitted", "under_staff_validation"].includes(input.request.status) ? null : blocked(input.request && input.request.requestType === "extension" ? "WORKFLOW_STATE_DENIED" : "ACTION_NOT_GRANTED");
    if (action === "project.extension.approve" || action === "project.extension.reject") return signDenial("extension", input);
  }
  if (action.startsWith("ethics-dossier.")) return ethicsDossierDenial(action, input);
  if (action.startsWith("irb-council.")) return irbCouncilDenial(action, input);
  if (action.startsWith("acceptance-dossier.")) return acceptanceDossierDenial(action, input);
  if (action.startsWith("acceptance-council.")) return acceptanceCouncilDenial(action, input);
  return blocked("ACTION_NOT_GRANTED");
}

// Story 10.3 (D-042): PI hoặc CV phụ trách tạo/nộp; thư ký đề tài chỉ soạn nháp; PP và PGĐ-TD không xem nội dung.
// Story 22.6: TP/TB/CV phụ trách (không thuộc đề tài trừ ngoại lệ cấu hình) yêu cầu bổ sung khi hồ sơ đang `submitted` trước thành lập IRB;
// sửa và nộp lại áp dụng cho cả `draft` và `supplement_requested`.
const ETHICS_DOSSIER_PROJECT_STATUSES: string[] = [PROJECT_STATUSES.preparing, PROJECT_STATUSES.executing, PROJECT_STATUSES.paused];
function ethicsDossierDenial(action: PermissionActionV1, input: ProjectCapabilityInput & { scoped: boolean; officer: boolean; participantActive: boolean; isPi: boolean; canRead: boolean; canOperate: boolean; notInProject: boolean }) {
  const irbReader = input.irbCouncil?.established === true && input.irbCouncil.seat?.invitationStatus === "accepted" && !input.irbCouncil.projectMember;
  if (action === "ethics-dossier.read") return (input.canRead && !isOversight(input.actor) && input.actor.systemRole !== "RESEARCH_MANAGEMENT_DEPUTY_HEAD") || irbReader ? null : blocked("ACTION_NOT_GRANTED");
  if (action === "ethics-dossier.request-supplement") {
    const canManage = isHead(input.actor) || input.actor.systemRole === "RESEARCH_BOARD_HEAD" || (input.scoped && isStaff(input.actor) && input.officer);
    if (!canManage) return blocked("ACTION_NOT_GRANTED");
    if (!input.notInProject || !!input.irbCouncil?.seat) return blocked("CONFLICT_DENIED");
    if (!ETHICS_DOSSIER_PROJECT_STATUSES.includes(input.project.status)) return blocked("WORKFLOW_STATE_DENIED");
    const forming = input.project.ethicsDossier?.status === "submitted" && !input.irbCouncil?.established && !input.irbCouncil?.pendingStage;
    return forming ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  const secretary = input.scoped && input.participantActive && input.participant?.role === "TOPIC_SECRETARY";
  const granted = input.isPi || input.canOperate || (action === "ethics-dossier.edit" && secretary);
  if (!granted) return blocked("ACTION_NOT_GRANTED");
  if (!ETHICS_DOSSIER_PROJECT_STATUSES.includes(input.project.status)) return blocked("WORKFLOW_STATE_DENIED");
  const dossier = input.project.ethicsDossier;
  if (action === "ethics-dossier.create") return dossier ? blocked("WORKFLOW_STATE_DENIED") : null;
  return ["draft", "supplement_requested"].includes(dossier?.status ?? "") ? null : blocked("WORKFLOW_STATE_DENIED");
}

function irbOpen(input: ProjectCapabilityInput) {
  return input.project.ethicsDossier?.status === "submitted";
}

function irbForming(input: ProjectCapabilityInput) {
  const council = input.irbCouncil;
  return irbOpen(input) && !council?.established && !council?.pendingStage;
}

// Story 22.2–22.3: đọc theo project.read hoặc ghế IRB hiệu lực; mời/thu hồi theo cấu hình IRB và xung đột thành viên đề tài;
// trình IRB_COUNCIL cho TP/TB/CV phụ trách (không thuộc hội đồng); ký thành lập cho GĐ/PGĐ-KH ở LEADERSHIP;
// người được mời trả lời khi lời mời đang invited và hội đồng chưa trình/thành lập. Các bước 22.4+ giữ fail-closed.
function irbCouncilDenial(action: PermissionActionV1, input: ProjectCapabilityInput & { scoped: boolean; officer: boolean; canRead: boolean; canSign: boolean; notInProject: boolean }) {
  const council = input.irbCouncil;
  const seat = council?.seat ?? null;
  if (action === "irb-council.read") return input.canRead || !!seat ? null : blocked("ACTION_NOT_GRANTED");
  if (action === "irb-council.invite" || action === "irb-council.revoke") {
    if (!council?.canForm) return blocked("ACTION_NOT_GRANTED");
    if (!input.participantManage && (council.projectMember || !input.notInProject)) return blocked("CONFLICT_DENIED");
    return irbForming(input) ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "irb-council.submit") {
    const canManage = isHead(input.actor) || input.actor.systemRole === "RESEARCH_BOARD_HEAD" || (input.scoped && isStaff(input.actor) && input.officer);
    if (!canManage) return blocked("ACTION_NOT_GRANTED");
    if ((!input.participantManage && council?.projectMember) || !input.notInProject || !!seat) return blocked("CONFLICT_DENIED");
    return irbForming(input) ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "irb-council.sign") {
    if (!isSignerRole(input.actor)) return blocked("ACTION_NOT_GRANTED");
    if (!input.canSign || !!seat || council?.projectMember) return blocked("CONFLICT_DENIED");
    return irbOpen(input) && !council?.established && council?.pendingStage === "LEADERSHIP" ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "irb-council.respond") {
    if (!seat) return blocked("ACTION_NOT_GRANTED");
    if (council?.projectMember) return blocked("CONFLICT_DENIED");
    return irbForming(input) && seat.invitationStatus === "invited" ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "irb-council.review") {
    const seatRole = seat?.invitationStatus === "accepted" ? seat.councilRole : null;
    if (!seatRole || seatRole === "council_secretary") return blocked("ACTION_NOT_GRANTED");
    if (council?.projectMember) return blocked("CONFLICT_DENIED");
    const locked = council?.reviewsLocked ?? council?.concluded ?? false;
    return council?.established && !locked && !council?.ownReviewSubmitted ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "irb-council.conclude") {
    const seatRole = seat?.invitationStatus === "accepted" ? seat.councilRole : null;
    if (seatRole !== "council_secretary") return blocked("ACTION_NOT_GRANTED");
    if (council?.projectMember) return blocked("CONFLICT_DENIED");
    return council?.established && !council?.concluded ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "irb-council.submit-certificate") {
    const canManage = isHead(input.actor) || input.actor.systemRole === "RESEARCH_BOARD_HEAD" || (input.scoped && isStaff(input.actor) && input.officer);
    if (!canManage) return blocked("ACTION_NOT_GRANTED");
    if (!input.notInProject || !!seat) return blocked("CONFLICT_DENIED");
    const ready = council?.established === true && council.concluded === true && council.conclusionDecision === "approved" && !council.pendingCertificateStage && !council.hasCertificate;
    return ready ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "irb-council.sign-certificate") {
    if (!isSignerRole(input.actor)) return blocked("ACTION_NOT_GRANTED");
    if (!input.canSign || !!seat || council?.projectMember) return blocked("CONFLICT_DENIED");
    const ready = council?.established === true && council.concluded === true && council.conclusionDecision === "approved" && council.pendingCertificateStage === "LEADERSHIP" && !council.hasCertificate;
    return ready ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  return blocked("ACTION_NOT_GRANTED");
}

// Story 6.9: TP, TB hoặc CV phụ trách quản lý bước nghiệm thu (trình tờ trình, yêu cầu bổ sung hồ sơ).
function acceptanceManager(input: ProjectCapabilityInput & { officer: boolean; notInProject: boolean }) {
  return (isHead(input.actor) || input.actor.systemRole === "RESEARCH_BOARD_HEAD" || (isStaff(input.actor) && input.officer)) && input.notInProject;
}
// Hồ sơ đã nộp, chưa có tờ trình ACCEPTANCE_COUNCIL đang chờ và hội đồng chưa thành lập.
function acceptanceForming(input: ProjectCapabilityInput) {
  const council = input.acceptanceCouncil;
  return input.project.status === PROJECT_STATUSES.pendingAcceptance && input.project.acceptanceDossier?.status === "submitted" && !council?.established && !council?.pendingStage;
}

// Story 6.8: chỉ PI soạn và nộp; thành viên/thư ký có trách nhiệm chỉ đóng góp tệp; chỉ khi đề tài đang thực hiện và hồ sơ còn nháp
// hoặc cần bổ sung (6.9 phần 3).
function acceptanceDossierDenial(action: PermissionActionV1, input: ProjectCapabilityInput & { scoped: boolean; participantActive: boolean; isPi: boolean; canRead: boolean; officer: boolean; notInProject: boolean }) {
  // Story 6.9: thành viên đã nhận lời của hội đồng đã thành lập chỉ đọc hồ sơ (không có project.read).
  const councilReader = input.acceptanceCouncil?.established === true && input.acceptanceCouncil.seat?.invitationStatus === "accepted";
  if (action === "acceptance-dossier.read") return input.canRead || councilReader ? null : blocked("ACTION_NOT_GRANTED");
  if (action === "acceptance-dossier.request-supplement") {
    if (!acceptanceManager(input)) return blocked("ACTION_NOT_GRANTED");
    return acceptanceForming(input) ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  const granted = input.isPi || (action === "acceptance-dossier.contribute" && input.scoped && input.participantActive && (input.participant?.role === "TOPIC_SECRETARY" || input.responsibleMember === true));
  if (!granted) return blocked("ACTION_NOT_GRANTED");
  if (input.project.status !== PROJECT_STATUSES.executing) return blocked("WORKFLOW_STATE_DENIED");
  const dossier = input.project.acceptanceDossier;
  if (action === "acceptance-dossier.create") return dossier ? blocked("WORKFLOW_STATE_DENIED") : null;
  return ["draft", "supplement_requested"].includes(dossier?.status ?? "") ? null : blocked("WORKFLOW_STATE_DENIED");
}

// Story 6.9: người được cấu hình lập hội đồng mời/thu hồi; TP, TB hoặc CV phụ trách trình tờ trình; GĐ/PGĐ-KH ký;
// chủ tịch hội đồng đã thành lập ghi kết quả (không áp "Phụ trách"). Mã lỗi chi tiết (COUNCIL_*, APPROVAL_*) do service ném.
function acceptanceCouncilDenial(action: PermissionActionV1, input: ProjectCapabilityInput & { officer: boolean; canSign: boolean; notInProject: boolean }) {
  const council = input.acceptanceCouncil;
  const open = input.project.status === PROJECT_STATUSES.pendingAcceptance && input.project.acceptanceDossier?.status === "submitted";
  const forming = acceptanceForming(input);
  const seat = council?.seat ?? null;
  if (action === "acceptance-council.invite" || action === "acceptance-council.revoke") {
    if (!council?.canForm || !input.notInProject) return blocked("ACTION_NOT_GRANTED");
    return forming ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "acceptance-council.submit") {
    if (!acceptanceManager(input)) return blocked("ACTION_NOT_GRANTED");
    return forming ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "acceptance-council.respond") {
    if (!seat) return blocked("ACTION_NOT_GRANTED");
    return open && seat.invitationStatus === "invited" ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  if (action === "acceptance-council.sign") {
    if (!input.canSign || seat || council?.projectMember) return blocked("ACTION_NOT_GRANTED");
    return open && council?.pendingStage === "LEADERSHIP" ? null : blocked("WORKFLOW_STATE_DENIED");
  }
  // record-result: quyền theo ghế chủ tịch đã nhận lời; trạng thái (đã ký, chưa có kết quả) xét sau.
  if (seat?.councilRole !== "council_chair" || seat.invitationStatus !== "accepted" || council?.projectMember) return blocked("ACTION_NOT_GRANTED");
  return council?.established && input.project.status === PROJECT_STATUSES.pendingAcceptance ? null : blocked("WORKFLOW_STATE_DENIED");
}

// Ký: chỉ GĐ/PGĐ-KH, khi yêu cầu đã trình (ready_for_head_decision = có tờ trình đang mở; bước TB/TP do routing quản lý).
function signDenial(requestType: string, input: ProjectCapabilityInput & { canSign: boolean }) {
  if (!input.canSign) return blocked("ACTION_NOT_GRANTED");
  return !input.request || (input.request.requestType === requestType && input.request.status === "ready_for_head_decision") ? null : blocked("WORKFLOW_STATE_DENIED");
}

// With a report/request in context, PI draft actions also need authorship and an editable state.
function piItemDenial(ownerId: string, status: string, submit: boolean, input: ProjectCapabilityInput) {
  if (ownerId !== input.actor.id) return blocked("ACTION_NOT_GRANTED");
  return (submit ? ["draft"] : ["draft", "supplement_requested"]).includes(status) ? null : blocked("WORKFLOW_STATE_DENIED");
}

function piRequestDenial(requestType: string, action: PermissionActionV1, input: ProjectCapabilityInput & { isPi: boolean; canPi: boolean; inExecution: boolean }) {
  if (!(input.canPi && input.isPi)) return blocked(input.inExecution ? "ACTION_NOT_GRANTED" : "WORKFLOW_STATE_DENIED");
  if (!input.request || action.endsWith(".create")) return null;
  if (input.request.requestType !== requestType) return blocked("WORKFLOW_STATE_DENIED");
  return piItemDenial(input.request.requesterId, input.request.status, action.endsWith(".submit"), input);
}

// Requester PI may withdraw while executing or paused (not canPi, which is executing-only).
function withdrawDenial(requestType: string, input: ProjectCapabilityInput & { isPi: boolean; inExecution: boolean }) {
  if (!input.isPi) return blocked("ACTION_NOT_GRANTED");
  if (!input.inExecution) return blocked("WORKFLOW_STATE_DENIED");
  if (!input.request) return null;
  if (input.request.requesterId !== input.actor.id) return blocked("ACTION_NOT_GRANTED");
  return input.request.requestType === requestType && !TERMINAL_REQUEST_STATUSES.includes(input.request.status) ? null : blocked("WORKFLOW_STATE_DENIED");
}

export function projectContextVersion(project: Record<string, any>) {
  return {
    domain: "approved-project",
    recordId: project.id,
    aggregateVersion: project.aggregateVersion ?? project.updatedAt.getTime(),
    relationshipVersion: project.relationshipVersion ?? 0,
    conflictVersion: project.conflictVersion ?? 0,
    delegationVersion: project.delegationVersion ?? 0,
    policyVersion: "v1"
  };
}
