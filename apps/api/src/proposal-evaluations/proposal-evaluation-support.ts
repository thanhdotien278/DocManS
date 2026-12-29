import { REVIEW_ASSIGNMENT_ROLE_LABELS, REVIEW_ASSIGNMENT_STATUS, REVIEW_STATUS, REVIEW_MAX_TOTAL_SCORE, isScoringRole, normalizeAssignmentRole, type ReviewAssignmentRole } from "../proposals-shared/proposal-review-access.js";
import { EVALUATION_COUNCIL_STRUCTURE, canFormCouncil, readCouncilFormationConfig, type CouncilFormationConfig } from "../proposals-shared/council-formation.js";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { ProposalParticipationService } from "../research-proposals/proposal-participation.service.js";
import { ProposalReviewAccessService } from "../proposals-shared/proposal-review-access.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import type { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { isLeadership, isResearchBoardHead, isScienceDeputyDirector, isResearchManagementDeputyHead, isResearchOversightAuthority, isResearchManagementHead, isResearchManagementStaff } from "../proposals-shared/proposal-access.js";
import type { ProposalConflictDecision } from "../proposals-shared/proposal-participation.js";
import { isWorkflowVisibleStatus, PROPOSAL_STATUS_LABELS } from "../proposals-shared/proposal-workflow.js";
import { proposalContextVersion } from "../proposals-shared/proposal-mutation.js";
import { participantPolicyFor, readParticipantPolicy } from "../proposals-shared/participant-policy.js";
import { AuditLogService } from "../auth/audit-log.service.js";

export type EvaluationProposalRecord = {
  id: string;
  code: string | null;
  title: string;
  ownerId: string;
  hostOrganizationUnitId: string;
  status: string;
  submittedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  authorizationRelationshipVersion: number;
  authorizationConflictVersion: number;
  authorizationDelegationVersion: number;
};

export type ReviewAssignmentRecord = {
  id: string;
  proposalId: string;
  reviewerUserId: string;
  researcherProfileId: string | null;
  assignmentRole: string;
  status: string;
  assignedById: string;
  assignedAt: Date;
  effectiveFrom: Date;
  effectiveUntil: Date | null;
  dueDate: Date | null;
  revokedAt: Date | null;
  completedAt: Date | null;
  reviewedSubmissionEventId: string | null;
  invitationStatus?: string;
  respondedAt?: Date | null;
  declineReason?: string | null;
  councilEstablishedAt?: Date | null;
  reviewer?: {
    displayName: string;
    username: string | null;
    unit: string;
    status?: string;
    researcherProfile?: {
      fullName?: string | null;
      militaryRank?: string | null;
      position?: string | null;
      profileType?: string | null;
      externalAffiliation?: string | null;
      academicRankCatalogItem?: { code?: string | null; name?: string | null } | null;
      academicDegreeCatalogItem?: { code?: string | null; name?: string | null } | null;
    } | null;
  } | null;
  assignedBy?: { displayName: string } | null;
};

export function filterCurrentRoundAssignments(assignments: ReviewAssignmentRecord[], submissionEventId: string, asOf = new Date()) {
  return assignments.filter((assignment) => assignment.reviewedSubmissionEventId === submissionEventId &&
    ["assigned", "completed"].includes(assignment.status) &&
    (!assignment.effectiveFrom || assignment.effectiveFrom <= asOf) &&
    (!assignment.effectiveUntil || assignment.effectiveUntil > asOf) &&
    assignment.reviewer?.status === "active");
}

export type ProposalReviewRecord = {
  id: string;
  proposalId: string;
  assignmentId: string;
  reviewerUserId: string;
  status: string;
  scoreData: unknown;
  totalScore: number | null;
  comment: string | null;
  recommendation: string | null;
  submittedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  submissionEventId: string | null;
  contextVersion: unknown;
  evidenceSnapshot: unknown;
  reviewer?: { displayName: string } | null;
};

export type EvaluationSummaryRecord = {
  id: string;
  proposalId: string;
  summary: string;
  recommendation: string;
  status: string;
  createdById: string;
  updatedById: string;
  markedReadyAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  revision: number;
  contextVersion: unknown;
  evidenceSnapshot: unknown;
  updatedBy?: { displayName: string } | null;
};

export type ProposalDecisionRecord = {
  id: string;
  proposalId: string;
  decision: string;
  note: string | null;
  decidedById: string;
  decidedAt: Date;
  fromStatus: string;
  toStatus: string;
  packageRevision: number | null;
  contextVersion: unknown;
  packageSnapshot: unknown;
  publicSummary: unknown;
  decisionNumber?: string | null;
  decidedBy?: { displayName: string } | null;
};

export type ProposalSubmissionEvidence = {
  eventId: string;
  submittedAt: Date;
  submissionVersion: string;
  contextVersion: ReturnType<typeof proposalContextVersion>;
  snapshot: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function findEvaluationProposal(prisma: PrismaService, proposalId: string) {
  const proposal = (await prisma.researchProposal.findUnique({
    where: { id: proposalId }
  })) as EvaluationProposalRecord | null;

  if (!proposal) {
    throw new NotFoundException({ message: "Không tìm thấy hồ sơ đề xuất." });
  }

  return proposal;
}

export async function findCurrentSubmissionEvidence(prisma: Pick<PrismaService, "proposalSubmissionEvent">, proposal: EvaluationProposalRecord): Promise<ProposalSubmissionEvidence> {
  if (!proposal.submittedAt) {
    throw new BadRequestException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được lần nộp hiện tại." });
  }

  const events = await prisma.proposalSubmissionEvent.findMany({
    where: { proposalId: proposal.id, toStatus: { in: ["submitted", "resubmitted"] }, submittedAt: { gte: proposal.submittedAt } },
    orderBy: { submittedAt: "desc" },
    select: { id: true, submittedAt: true, snapshot: true }
  });
  const event = events.find((candidate) => isRecord(candidate.snapshot) && !candidate.snapshot.kind &&
    Array.isArray(candidate.snapshot.members) && Array.isArray(candidate.snapshot.attachments) &&
    Array.isArray(candidate.snapshot.requiredPackage));
  if (!event) {
    throw new BadRequestException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được bằng chứng lần nộp hiện tại." });
  }
  if (!isRecord(event.snapshot) || !Array.isArray(event.snapshot.members) || !Array.isArray(event.snapshot.attachments) || !Array.isArray(event.snapshot.requiredPackage)) {
    throw new BadRequestException({ code: "CONTEXT_UNRESOLVED", message: "Bằng chứng lần nộp hiện tại không hợp lệ." });
  }

  return {
    eventId: event.id,
    submittedAt: event.submittedAt,
    submissionVersion: event.id,
    contextVersion: proposalContextVersion(proposal),
    snapshot: event.snapshot
  };
}

export async function assertCurrentCompletenessEvidence(
  prisma: Pick<PrismaService, "proposalSubmissionEvent">,
  proposal: EvaluationProposalRecord
) {
  const submissionEvidence = await findCurrentSubmissionEvidence(prisma, proposal);
  const checks = await prisma.proposalSubmissionEvent.findMany({
    where: {
      proposalId: proposal.id,
      submittedAt: { gte: submissionEvidence.submittedAt },
      snapshot: { path: ["kind"], equals: "completeness_check" }
    },
    select: { snapshot: true }
  });
  const valid = checks.some((event) => {
    const snapshot = event.snapshot as { readiness?: { ready?: unknown }; submissionEventId?: unknown } | null;
    return snapshot?.submissionEventId === submissionEvidence.eventId && snapshot?.readiness?.ready === true;
  });
  if (!valid) {
    throw new BadRequestException({ message: "Cần xác nhận hồ sơ đầy đủ cho đúng phiên bản hiện tại trước khi tiếp tục vòng đánh giá." });
  }
  return submissionEvidence;
}

export async function assertScientificManagementScope(prisma: PrismaService, actor: SafeUserContext | undefined, proposal: EvaluationProposalRecord, waiveParticipation = false) {
  if (!actor || !isResearchManagementStaff(actor)) {
    throw new ForbiddenException({ message: "Chỉ chuyên viên quản lý khoa học được phân công cho hồ sơ mới được thực hiện thao tác này." });
  }

  const current = await prisma.proposalManagementOfficer.findFirst({
    where: {
      proposalId: proposal.id,
      officerUserId: actor.id,
      status: "ACTIVE",
      effectiveFrom: { lte: new Date() },
      OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: new Date() } }]
    },
    select: { id: true }
  });
  if (!current) {
    throw new ForbiddenException({ message: "Bạn không còn là chuyên viên phụ trách hồ sơ này." });
  }
  const conflict = await resolveReadConflict({ participation: new ProposalParticipationService(prisma), reviewAccess: new ProposalReviewAccessService(prisma) }, actor.id, proposal.id, waiveParticipation);
  if (conflict.conflicted) throw new ForbiddenException({ code: "CONFLICT_DENIED", message: conflict.viewerMessage });
  return actor;
}

export function assertScientificManagementHeadScope(actor: SafeUserContext | undefined, proposal: EvaluationProposalRecord) {
  if (!actor || !isResearchManagementHead(actor)) {
    throw new ForbiddenException({ message: "Chỉ Trưởng phòng quản lý khoa học được thực hiện nghiệp vụ phân công và tổng hợp hồ sơ." });
  }
  return actor;
}

export async function assertProposalManagementWriteScope(prisma: PrismaService, actor: SafeUserContext | undefined, proposal: EvaluationProposalRecord) {
  if (actor && (isResearchManagementHead(actor) || isResearchBoardHead(actor))) {
    return actor;
  }
  if (actor && isResearchManagementStaff(actor)) return assertScientificManagementScope(prisma, actor, proposal, participantPolicyFor(actor, await readParticipantPolicy(prisma)).manage);
  throw new ForbiddenException({ message: "Chỉ Trưởng phòng, Trưởng ban hoặc Chuyên viên phụ trách hồ sơ mới được tổng hợp và lập tờ trình." });
}

export async function assertReviewAssignmentReadScope(prisma: PrismaService, actor: SafeUserContext | undefined, proposal: EvaluationProposalRecord, participantView = false) {
  if (isResearchManagementHead(actor)) return assertScientificManagementHeadScope(actor, proposal);
  if (actor && isResearchBoardHead(actor)) return actor;
  if (isResearchManagementStaff(actor)) return assertScientificManagementScope(prisma, actor, proposal, participantView);
  throw new ForbiddenException({ message: "Không có quyền xem phân công đánh giá của hồ sơ này." });
}

export async function assertEvaluationReadScope(prisma: PrismaService, actor: SafeUserContext | undefined, proposal: EvaluationProposalRecord, participantView = false) {
  if (!actor) throw new ForbiddenException({ message: "Không có quyền xem thông tin đánh giá của hồ sơ này." });
  if (isLeadership(actor) || isResearchManagementHead(actor) || isResearchBoardHead(actor) || isResearchOversightAuthority(actor) || isScienceDeputyDirector(actor) || isResearchManagementDeputyHead(actor)) return actor;
  if (isResearchManagementStaff(actor)) {
    await assertScientificManagementScope(prisma, actor, proposal, participantView);
    return actor;
  }
  throw new ForbiddenException({ message: "Không có quyền xem thông tin đánh giá của hồ sơ này." });
}

export async function assertCanReadEvaluation(prisma: PrismaService, actor: SafeUserContext | undefined, proposal: EvaluationProposalRecord) {
  if (!isWorkflowVisibleStatus(proposal.status)) {
    throw new ForbiddenException({ message: "Không có quyền xem thông tin đánh giá của hồ sơ này." });
  }

  return assertEvaluationReadScope(prisma, actor, proposal);
}

type ConflictResolvers = {
  participation: { evaluateConflict(userId: string | undefined | null, proposalId: string): Promise<ProposalConflictDecision> };
  reviewAccess: {
    resolveForProposal(userId: string | undefined, proposalId: string): Promise<{ isAssignedReviewer: boolean }>;
    resolveConflictForProposal?(userId: string | undefined, proposalId: string): Promise<{ isAssignedReviewer: boolean; hasPersistedReview: boolean; unresolved: boolean }>;
  };
};

const REVIEWER_CONFLICT: ProposalConflictDecision = {
  conflicted: true,
  role: "unknown",
  reasonCode: "participation",
  reason: "Người dùng được phân công đánh giá hồ sơ này.",
  viewerMessage: "Bạn được phân công đánh giá hồ sơ này nên không thể tự quyết định hoặc tổng hợp kết quả."
};

const UNRESOLVED_CONFLICT: ProposalConflictDecision = {
  conflicted: true,
  role: "unknown",
  reasonCode: "unresolved",
  reason: "Không xác định được lịch sử phản biện của người dùng với hồ sơ này.",
  viewerMessage: "Không xác định được lịch sử phản biện của bạn nên thao tác bị chặn để bảo đảm an toàn."
};

export async function resolveActorConflict(
  resolvers: ConflictResolvers,
  actorId: string | undefined,
  proposalId: string
): Promise<ProposalConflictDecision> {
  const participationConflict = await resolvers.participation.evaluateConflict(actorId, proposalId);
  if (participationConflict.conflicted) {
    return participationConflict;
  }

  const access = resolvers.reviewAccess.resolveConflictForProposal
    ? await resolvers.reviewAccess.resolveConflictForProposal(actorId, proposalId)
    : { isAssignedReviewer: false, hasPersistedReview: false, unresolved: true };
  if (access.unresolved) return UNRESOLVED_CONFLICT;
  return access.isAssignedReviewer || access.hasPersistedReview ? REVIEWER_CONFLICT : participationConflict;
}

export function isWaivableParticipation(decision: ProposalConflictDecision) {
  return decision.conflicted && decision.reasonCode === "participation" && decision.role !== "unknown";
}

async function waiveParticipationConflict(resolvers: ConflictResolvers, actorId: string | undefined, proposalId: string, waive: boolean) {
  const decision = await resolveActorConflict(resolvers, actorId, proposalId);
  if (!waive || !isWaivableParticipation(decision)) return { decision, waived: false };
  const access = resolvers.reviewAccess.resolveConflictForProposal
    ? await resolvers.reviewAccess.resolveConflictForProposal(actorId, proposalId)
    : { isAssignedReviewer: false, hasPersistedReview: false, unresolved: true };
  if (access.unresolved) return { decision: UNRESOLVED_CONFLICT, waived: false };
  if (access.isAssignedReviewer || access.hasPersistedReview) return { decision: REVIEWER_CONFLICT, waived: false };
  return { decision: { conflicted: false, role: decision.role, reasonCode: "no-conflict", reason: "", viewerMessage: "" } as ProposalConflictDecision, waived: true };
}

export async function resolveReadConflict(
  resolvers: ConflictResolvers,
  actorId: string | undefined,
  proposalId: string,
  participantView: boolean
): Promise<ProposalConflictDecision> {
  return (await waiveParticipationConflict(resolvers, actorId, proposalId, participantView)).decision;
}

export type ParticipantWaiverActor = { id: string; username?: string | null; systemRole?: string | null };

export async function recordParticipantWaiver(
  prisma: Pick<PrismaService, "auditLog">,
  actor: ParticipantWaiverActor,
  target: { entity: "research-proposal" | "approved-project"; id: string },
  operation: string
) {
  await new AuditLogService(prisma as PrismaService).record({
    action: "participant-waiver-used",
    result: "success",
    actorId: actor.id,
    username: actor.username ?? undefined,
    targetEntity: target.entity,
    targetEntityId: target.id,
    afterFacts: { operation, systemRole: actor.systemRole ?? null }
  });
}

export async function resolveManagerConflict(
  prisma: Pick<PrismaService, "systemParameter" | "auditLog">,
  resolvers: ConflictResolvers,
  actor: ParticipantWaiverActor | undefined,
  proposalId: string,
  operation?: string
): Promise<ProposalConflictDecision> {
  const { manage } = participantPolicyFor(actor, await readParticipantPolicy(prisma));
  const { decision, waived } = await waiveParticipationConflict(resolvers, actor?.id, proposalId, manage);
  if (waived && operation && actor) await recordParticipantWaiver(prisma, actor, { entity: "research-proposal", id: proposalId }, operation);
  return decision;
}

export function assertApprovalAuthority(actor: SafeUserContext | undefined) {
  if (!actor || !isLeadership(actor)) {
    throw new ForbiddenException({ message: "Chỉ lãnh đạo có thẩm quyền mới được quyết định phê duyệt hồ sơ." });
  }

  return actor;
}

type StatusUpdateClient = {
  researchProposal: { updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }> };
};

export async function updateProposalStatusGuarded(
  tx: StatusUpdateClient,
  proposalId: string,
  fromStatus: string,
  toStatus: string
) {
  const result = await tx.researchProposal.updateMany({
    where: { id: proposalId, status: fromStatus },
    data: { status: toStatus }
  });

  if (result.count === 0) {
    throw new BadRequestException({ message: "Trạng thái hồ sơ vừa thay đổi. Tải lại hồ sơ và thử lại." });
  }
}

export function assertProposalStatus(proposal: EvaluationProposalRecord, allowed: readonly string[], message: string) {
  if (!allowed.includes(proposal.status)) {
    throw new BadRequestException({
      message,
      currentStatus: proposal.status,
      currentStatusLabel: PROPOSAL_STATUS_LABELS[proposal.status] ?? proposal.status
    });
  }
}

export function isCouncilEstablished(roster: Array<Pick<ReviewAssignmentRecord, "councilEstablishedAt">>) {
  return roster.length > 0 && roster.every((row) => row.councilEstablishedAt !== null);
}

export function councilRosterBlockers(roster: ReviewAssignmentRecord[], memberCount: number) {
  const required = EVALUATION_COUNCIL_STRUCTURE(memberCount);
  const blockers: string[] = [];
  for (const position of Object.keys(required) as ReviewAssignmentRole[]) {
    const current = roster.filter((row) => (normalizeAssignmentRole(row.assignmentRole) ?? "reviewer") === position).length;
    if (current !== required[position]) blockers.push(`Cần ${required[position]} ${REVIEW_ASSIGNMENT_ROLE_LABELS[position]} (hiện ${current}).`);
  }
  const invited = roster.filter((row) => (row.invitationStatus ?? "accepted") === "invited").length;
  const declined = roster.filter((row) => row.invitationStatus === "declined").length;
  if (invited) blockers.push(`${invited} thành viên chưa chấp nhận lời mời.`);
  if (declined) blockers.push(`${declined} thành viên đã từ chối: thu hồi và mời người khác.`);
  return blockers;
}

// Người được mời nhưng chưa nhận lời (hoặc đã từ chối) chưa có phiếu.
export function hasAcceptedInvitation(assignment: { invitationStatus?: string }) {
  return (assignment.invitationStatus ?? "accepted") === "accepted";
}

// Sự kiện trong vòng đánh giá giấu người thực hiện để không lộ người chấm hay thư ký. Chốt tổng hợp chỉ cán bộ quản lý làm được nên hiện tên.
export function hidesHistoryActor(event: { fromStatus: string; toStatus: string; snapshot?: unknown }) {
  const kind = (event.snapshot as { kind?: string } | null | undefined)?.kind;
  if (kind === "evaluation_summary_finalized") return false;
  return kind === "review_submitted" || (event.fromStatus === "under_review" && event.toStatus === "under_review");
}

export function summarizeReviewProgress(assignments: ReviewAssignmentRecord[], reviews: ProposalReviewRecord[]) {
  const active = assignments.filter((assignment) => assignment.status === REVIEW_ASSIGNMENT_STATUS.assigned || assignment.status === REVIEW_ASSIGNMENT_STATUS.completed);
  const invitedToScore = active.filter((assignment) => isScoringRole(assignment.assignmentRole));
  // Chỉ người đã nhận lời mới có phiếu; người chưa trả lời hoặc từ chối vẫn chặn việc chốt ở bên dưới.
  const scoring = invitedToScore.filter(hasAcceptedInvitation);
  const unacceptedCount = invitedToScore.length - scoring.length;
  const countRole = (role: string) => new Set(active.filter((assignment) => assignment.assignmentRole === role).map((assignment) => assignment.reviewerUserId)).size;
  const reviewerCount = countRole("reviewer");
  const committeeMemberCount = countRole("committee_member");
  const established = isCouncilEstablished(active);
  const assignmentRequirementsMet = established && scoring.length > 0 && unacceptedCount === 0 && new Set(active.map((assignment) => assignment.reviewerUserId)).size === active.length;
  const scoringIds = new Set(scoring.map((assignment) => assignment.id));
  const submitted = reviews.filter((review) => review.status === REVIEW_STATUS.submitted && scoringIds.has(review.assignmentId));
  const submittedAssignmentIds = new Set(submitted.map((review) => review.assignmentId));
  const pending = scoring.filter((assignment) => !submittedAssignmentIds.has(assignment.id));
  const scored = submitted.map((review) => review.totalScore).filter((score): score is number => typeof score === "number");

  return {
    activeAssignmentCount: active.length,
    councilEstablished: established,
    scoringMemberCount: scoring.length,
    unacceptedCount,
    declinedCount: active.filter((assignment) => assignment.invitationStatus === "declined").length,
    secretaryAssigned: active.some((assignment) => !isScoringRole(assignment.assignmentRole)),
    reviewerCount,
    committeeMemberCount,
    assignmentRequirementsMet,
    submittedCount: submitted.length,
    pendingCount: pending.length,
    overdueCount: pending.filter((assignment) => assignment.dueDate && assignment.dueDate < new Date()).length,
    readinessReasons: [
      ...(!established ? ["Hội đồng chưa được thành lập."] : []),
      ...(unacceptedCount ? [`${unacceptedCount} người chấm chưa nhận lời hoặc đã từ chối.`] : []),
      ...(pending.length ? [`Còn ${pending.length} phiếu chưa gửi.`] : [])
    ],
    pendingReviewers: pending.map((assignment) => ({
      assignmentId: assignment.id,
      reviewerUserId: assignment.reviewerUserId,
      reviewerDisplayName: assignment.reviewer?.displayName ?? ""
    })),
    allReviewsSubmitted: assignmentRequirementsMet && pending.length === 0,
    averageTotalScore: scored.length ? Math.round((scored.reduce((sum, score) => sum + score, 0) / scored.length) * 10) / 10 : null,
    maxTotalScore: REVIEW_MAX_TOTAL_SCORE
  };
}

export async function resolveCouncilFormationPermission(prisma: PrismaService, actor: SafeUserContext | undefined, proposal: EvaluationProposalRecord) {
  const config = await readCouncilFormationConfig(prisma, "EVALUATION");
  const now = new Date();
  const isActiveOfficer = Boolean(actor && isResearchManagementStaff(actor) && await prisma.proposalManagementOfficer.findFirst({
    where: { proposalId: proposal.id, officerUserId: actor.id, status: "ACTIVE", effectiveFrom: { lte: now }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
    select: { id: true }
  }));
  return { config, decision: canFormCouncil(actor, config, proposal, isActiveOfficer) };
}

export async function assertCanFormCouncil(prisma: PrismaService, actor: SafeUserContext | undefined, proposal: EvaluationProposalRecord): Promise<CouncilFormationConfig> {
  const { config, decision } = await resolveCouncilFormationPermission(prisma, actor, proposal);
  if (!decision.allowed) throw new ForbiddenException({ code: decision.code, message: decision.reason });
  return config;
}
