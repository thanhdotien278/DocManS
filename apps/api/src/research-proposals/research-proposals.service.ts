import { filterCurrentRoundAssignments, isWaivableParticipation, recordParticipantWaiver, summarizeReviewProgress } from "../proposal-evaluations/proposal-evaluation-support.js";
import { allocateProposalCode } from "../proposals-shared/document-number.js";
import { pendingApprovalStages } from "../proposals-shared/approval-routing.js";
import { toPublishedReviewSummaryV1 } from "../proposal-evaluations/proposal-decisions.service.js";
import { proposalContextVersion, runProposalMutation } from "../proposals-shared/proposal-mutation.js";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
// @ts-ignore The runtime package is JavaScript; its TypeScript source entry supplies this contract.
import { isContextVersionTokenV1, type ContextVersionTokenV1 } from "@rtms/permissions";
import { readTransactionClockV1 } from "../permissions/authorization-v1.service.js";
import { AuditLogService } from "../auth/audit-log.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import {
  assertCanEditProposalDraft,
  assertCanReadProposal,
  assertCanCreateProposalDraft,
  canReadProposal,
  isLeadership,
  isInternalResearcherEligible,
  isResearchBoardHead,
  isResearchManagementHead,
  isResearchManagementStaff,
  isScienceDeputyDirector,
  intakeAppliesToUser,
  isIntakeOpenForSubmission,
  isSystemAdmin
} from "../proposals-shared/proposal-access.js";
import {
  evaluateProposalConflict,
  getParticipationRoleLabel,
  isRelationshipActiveAt,
  normalizeParticipationRole,
  type ProposalParticipation
} from "../proposals-shared/proposal-participation.js";
import { getAssignmentRoleLabel, type ProposalReviewAccess } from "../proposals-shared/proposal-review-access.js";
import { ProposalReviewAccessService } from "../proposals-shared/proposal-review-access.service.js";
import { MANAGEMENT_OFFICER_STATUS, ProposalManagementOfficerService, replaceProposalManagementOfficer, type ProposalManagementOfficer, type ProposalManagementOfficerResolution } from "../proposals-shared/proposal-management-officer.service.js";
import { resolvePortfolioOfficerForProposal } from "../management-portfolios/management-portfolio-resolver.js";
import { isWorkflowVisibleStatus, PROPOSAL_STATUS_LABELS } from "../proposals-shared/proposal-workflow.js";
import type { ProposalMemberPersistInput, ProposalMissingItem } from "../proposals-shared/proposal-types.js";
import { ProposalParticipationService } from "./proposal-participation.service.js";
import { EVALUATION_FILE_PURPOSES } from "../modules/files/files.dto.js";
import { notifyUsers } from "../notifications/notification-events.js";
import { normalizeResearcherKey } from "../researcher-profiles/researcher-profiles.dto.js";
import { projectProposalViewerAuthorizationV1 } from "../permissions/proposal-capability-v1.js";
import { readCouncilFormationConfig, type CouncilFormationConfig } from "../proposals-shared/council-formation.js";
import { PARTICIPANT_POLICY_ROLE_LABELS, participantPolicyFor, readParticipantPolicy, type ParticipantPolicy } from "../proposals-shared/participant-policy.js";
import {
  assertDateRange,
  normalizeRequiredPackage,
  readBudgetMetadata,
  readDate,
  readMembers,
  readOptionalCode,
  readOptionalDate,
  readOptionalText,
  readText
} from "../proposals-shared/proposal-validation.js";

type IntakePeriodRecord = {
  id: string;
  code: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  applicableOrganizationUnitId: string | null;
  requiredPackage: unknown;
  applicableOrganizationUnitIds: string[];
  responsibleOfficerUserId?: string | null;
  responsibleOfficerAssignedById?: string | null;
};

type ResearchProposalRecord = {
  id: string;
  code: string | null;
  intakePeriodId: string;
  ownerId: string;
  hostOrganizationUnitId: string;
  researchFieldCode: string | null;
  proposalTypeCode: string | null;
  proposalNatureCode: string | null;
  title: string;
  objectives: string | null;
  summary: string | null;
  startDate: Date | null;
  endDate: Date | null;
  budgetMetadata: unknown;
  status: string;
  submittedAt: Date | null;
  submittedById: string | null;
  authorizationRelationshipVersion: number;
  authorizationConflictVersion: number;
  authorizationDelegationVersion: number;
  authorizationContextUpdatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  owner?: { displayName: string; researcherProfile?: { fullName: string } | null } | null;
  intakePeriod?: { title: string } | null;
  hostOrganizationUnit?: { name: string; code?: string } | null;
};

type ProposalMemberRecord = {
  id: string;
  proposalId: string;
  name: string;
  role: string;
  organization: string;
  userId: string | null;
  researcherProfileId?: string | null;
  participationRole: string | null;
  status: string;
  effectiveFrom: Date;
  effectiveUntil: Date | null;
  createdAt: Date;
};

type ProposalAttachmentRecord = {
  id: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  proposalId?: string;
  filePurpose?: string;
  requirementCode?: string;
  documentType?: string;
  version?: number;
  originalFileName?: string;
  fileName?: string;
  description?: string | null;
  mimeType: string;
  sizeBytes: number;
  uploadedById: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  uploadedBy?: {
    displayName: string;
    researcherProfile?: { fullName: string } | null;
  } | null;
};

type ProposalSubmissionEventRecord = {
  id: string;
  proposalId: string;
  actorId: string;
  fromStatus: string;
  toStatus: string;
  submittedAt: Date;
  note: string | null;
  snapshot?: unknown;
  actor?: {
    displayName: string;
  } | null;
};

type ProposalSupplementRequestRecord = {
  id: string;
  proposalId: string;
  actorId: string;
  reason: string;
  dueDate: Date;
  requestedAt: Date;
  resolvedAt: Date | null;
  status: string;
  actor?: {
    displayName: string;
  } | null;
};

/** Ẩn dữ liệu như với phản biện: phản biện hiện hành hoặc đã/đang phản biện ở vòng bất kỳ (Story 5.4). */
function redactsAsReviewer(reviewAccess?: ProposalReviewAccess, participation?: ProposalParticipation) {
  return Boolean(reviewAccess?.isAssignedReviewer || reviewAccess?.hasReviewConflict) && !participation?.isParticipant;
}

/** Phản biện hiện hành hoặc từng phản biện/còn phiếu (fail closed) không thấy nhật ký thao tác. */
function hidesActionLog(reviewAccess: ProposalReviewAccess, participation: ProposalParticipation) {
  return (reviewAccess.isAssignedReviewer || Boolean(reviewAccess.hasReviewConflict) || Boolean(reviewAccess.conflictUnresolved)) && !participation.isParticipant;
}

@Injectable()
export class ResearchProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly participation: ProposalParticipationService,
    private readonly reviewAccess: ProposalReviewAccessService,
    private readonly managementOfficers: ProposalManagementOfficerService
  ) {}

  private transactional = false;

  private mutate<T>(actor: SafeUserContext, id: string | null, context: unknown, work: (service: ResearchProposalsService, currentActor: SafeUserContext) => Promise<T>): Promise<T> {
    return runProposalMutation(this.prisma, actor, id, context, async (tx, currentActor) => {
      const service = new ResearchProposalsService(tx, new AuditLogService(tx), new ProposalParticipationService(tx), new ProposalReviewAccessService(tx), new ProposalManagementOfficerService(tx));
      service.transactional = true;
      return work(service, currentActor);
    });
  }

  async listProposals(actor: SafeUserContext) {
    // Chỉ thu hẹp số dòng tải về cho vai trò đọc theo quan hệ; `canReadProposal` bên dưới vẫn quyết định quyền.
    const byRelationship = ["RESEARCHER_INTERNAL_USER", "EXTERNAL_RESEARCHER_USER", "STUDENT_USER", "RESEARCH_MANAGEMENT_STAFF", "SYSTEM_ADMIN"].includes(actor.systemRole);
    const records = (await this.prisma.researchProposal.findMany({
      where: byRelationship ? { OR: [{ ownerId: actor.id }, { members: { some: { userId: actor.id } } }, { reviewAssignments: { some: { reviewerUserId: actor.id } } }, { managementOfficers: { some: { officerUserId: actor.id } } }] } : {},
      orderBy: { createdAt: "desc" },
      include: { owner: { select: { displayName: true, researcherProfile: { select: { fullName: true } } } }, intakePeriod: { select: { title: true } }, hostOrganizationUnit: { select: { name: true, code: true } } }
    })) as ResearchProposalRecord[];
    return this.projectProposalList(actor, records);
  }

  async listDecisionQueue(actor: SafeUserContext) {
    if (!isLeadership(actor)) {
      throw new ForbiddenException({ message: "Chỉ lãnh đạo có thẩm quyền phê duyệt được xem hàng đợi quyết định." });
    }
    const records = (await this.prisma.researchProposal.findMany({
      where: {
        status: { in: ["ready_for_approval", "approved", "rejected"] }
      },
      orderBy: { createdAt: "desc" },
      include: { owner: { select: { displayName: true, researcherProfile: { select: { fullName: true } } } }, intakePeriod: { select: { title: true } }, hostOrganizationUnit: { select: { name: true, code: true } } }
    })) as ResearchProposalRecord[];
    // Hồ sơ chờ phê duyệt chỉ vào hàng đợi của GĐ khi tờ trình đã qua TB và TP (5.7).
    const stages = await pendingApprovalStages(this.prisma as never, "proposal", records.filter((r) => r.status === "ready_for_approval").map((r) => r.id));
    return this.projectProposalList(actor, records.filter((r) => r.status !== "ready_for_approval" || stages.get(r.id)?.DECISION_PACKAGE?.stage === "LEADERSHIP"));
  }

  private async projectProposalList(actor: SafeUserContext, records: ResearchProposalRecord[]) {
    const asOf = new Date();

    const [participationByProposal, reviewAccessByProposal, managementOfficerByProposal] = await Promise.all([
      this.participation.resolveForProposals(actor?.id, records, asOf),
      this.reviewAccess.resolveForProposals(
        actor?.id,
        records.map((proposal) => proposal.id),
        asOf
      ),
      this.managementOfficers.resolveForProposals(records.map((proposal) => proposal.id), asOf)
    ]);
    const councilFormationConfig = await this.readCouncilFormationConfigForView();
    const participantPolicy = await readParticipantPolicy(this.prisma);
    // ponytail: per-visible-record evidence reads; batch these if proposal queues grow large.
    return Promise.all(records
      .filter((proposal) => canReadProposal(actor, proposal, participationByProposal.get(proposal.id), reviewAccessByProposal.get(proposal.id), managementOfficerByProposal.get(proposal.id)))
      .map(async (proposal) => {
        const [checked, summaryStatus, reviewReadiness, approvalStage] = await Promise.all([
          this.hasCurrentCompletenessCheck(proposal), this.findEvaluationSummaryStatus(proposal.id), this.findReviewReadiness(proposal), this.findDecisionApprovalStage(proposal.id)
        ]);
        return this.toProposalResponse(proposal, actor, participationByProposal.get(proposal.id), reviewAccessByProposal.get(proposal.id), checked, managementOfficerByProposal.get(proposal.id), summaryStatus, reviewReadiness, approvalStage, councilFormationConfig, participantPolicy);
      }));
  }

  async getProposal(actor: SafeUserContext, proposalId: string) {
    const asOf = new Date();
    const proposal = await this.findProposal(proposalId);
    const [participation, reviewAccess, managementOfficer] = await Promise.all([
      this.participation.resolveForProposal(actor?.id, proposal, undefined, asOf),
      this.reviewAccess.resolveForProposal(actor?.id, proposalId, asOf),
      this.managementOfficers.resolveForProposal(proposalId, asOf)
    ]);
    assertCanReadProposal(actor, proposal, participation, reviewAccess, managementOfficer);
    const evaluationSummaryStatus = await this.findEvaluationSummaryStatus(proposalId);
    return this.toProposalDetailResponse(proposal, actor, participation, reviewAccess, managementOfficer, evaluationSummaryStatus);
  }

  async createDraft(actor: SafeUserContext, input: Record<string, unknown>): Promise<any> {
    if (!this.transactional) return this.mutate(actor, null, undefined, (service, a) => service.createDraft(a, input));
    const pi = assertCanCreateProposalDraft(actor);
    // D-041: tắt "Được làm PI/thành viên" chỉ chặn tạo nháp mới; nháp đang có vẫn sửa/nộp được.
    if (!participantPolicyFor(pi, await readParticipantPolicy(this.prisma)).pi) {
      throw new ForbiddenException({ code: "ACTION_NOT_GRANTED", message: "Vai trò của bạn hiện không được cấu hình làm chủ nhiệm hoặc thành viên đề tài." });
    }
    if (!pi.researcherProfileId) {
      throw new ForbiddenException({ message: "Tài khoản chưa liên kết hồ sơ nhà khoa học đang hoạt động nên chưa thể làm chủ nhiệm đề xuất." });
    }
    await this.validateCatalogs(input);
    const intakePeriodId = readText(input.intakePeriodId, "intakePeriodId", 80);
    const hostOrganizationUnitId = readText(input.hostOrganizationUnitId, "hostOrganizationUnitId", 80);
    await this.assertHostUnitSelectable(hostOrganizationUnitId);

    const intake = await this.findIntakePeriod(intakePeriodId);
    this.assertIntakeEligibleForProposal(pi, intake);
    this.assertIntakeUnit(intake, hostOrganizationUnitId);

    const startDate = readOptionalDate(input.startDate, "startDate");
    const endDate = readOptionalDate(input.endDate, "endDate");
    if (startDate && endDate) {
      assertDateRange(startDate, endDate);
    }

    const members = readMembers(input.members);
    // Account resolution runs before the write so an unknown account rejects the whole create
    // rather than leaving a committed draft behind with no audit entry.
    const resolvedMembers = members?.length ? await this.participation.resolveMemberAccounts(members) : undefined;
    let proposal = (await this.prisma.researchProposal.create({
      data: {
        intakePeriodId,
        ownerId: pi.id,
        hostOrganizationUnitId,
        title: readText(input.title, "title", 260),
        researchFieldCode: readOptionalCode(input.researchFieldCode, "researchFieldCode"),
        proposalTypeCode: readOptionalCode(input.proposalTypeCode, "proposalTypeCode"),
        proposalNatureCode: readOptionalCode(input.proposalNatureCode, "proposalNatureCode"),
        objectives: readOptionalText(input.objectives, "objectives", 3000),
        summary: readOptionalText(input.summary, "summary", 3000),
        startDate,
        endDate,
        budgetMetadata: readBudgetMetadata(input.budgetMetadata),
        status: "draft"
      } as never
    })) as ResearchProposalRecord;

    if (resolvedMembers?.length) {
      await this.replaceMembers(proposal.id, resolvedMembers, pi);
      proposal = await this.findProposal(proposal.id);
    }

    await this.auditLog.record({
      action: "create-proposal-draft",
      result: "success",
      actorId: pi.id,
      targetEntity: "research-proposal",
      targetEntityId: proposal.id,
      username: pi.username || undefined
    });

    return this.toProposalDetailResponse(proposal, pi);
  }

  async updateDraft(actor: SafeUserContext, proposalId: string, input: Record<string, unknown>): Promise<any> {
    if (!this.transactional) {
      try {
        return await this.mutate(actor, proposalId, input.contextVersion, (service, a) => service.updateDraft(a, proposalId, input));
      } catch (error) {
        // Giao dịch đã rollback nên audit từ chối phải ghi ngoài giao dịch.
        if (error instanceof ForbiddenException) {
          await this.auditLog.record({ action: "update-proposal-draft", result: "failure", actorId: actor.id, targetEntity: "research-proposal", targetEntityId: proposalId, username: actor.username, reason: "ACTION_NOT_GRANTED" }).catch(() => undefined);
        }
        throw error;
      }
    }
    const proposal = await this.findProposal(proposalId);
    const participation = await this.participation.resolveForProposal(actor.id, proposal);
    this.assertCanMutateProposalContent(actor, proposal, participation);
    // Thư ký chỉ sửa tóm tắt: field khác thì từ chối toàn bộ trước khi ghi gì.
    if (proposal.ownerId !== actor.id && Object.keys(input).some((key) => key !== "summary" && key !== "contextVersion" && input[key] !== undefined)) {
      throw new ForbiddenException({ message: "Thư ký chỉ được sửa phần tóm tắt của hồ sơ." });
    }
    await this.validateCatalogs(input);

    const data: Record<string, unknown> = {};
    if (input.title !== undefined) {
      data.title = readText(input.title, "title", 260);
    }
    if (input.hostOrganizationUnitId !== undefined) {
      const hostOrganizationUnitId = readText(input.hostOrganizationUnitId, "hostOrganizationUnitId", 80);
      await this.assertHostUnitSelectable(hostOrganizationUnitId);
      this.assertIntakeUnit(await this.findIntakePeriod(proposal.intakePeriodId), hostOrganizationUnitId);
      data.hostOrganizationUnitId = hostOrganizationUnitId;
    }
    if (input.researchFieldCode !== undefined) {
      data.researchFieldCode = readOptionalCode(input.researchFieldCode, "researchFieldCode") ?? null;
    }
    if (input.proposalTypeCode !== undefined) {
      data.proposalTypeCode = readOptionalCode(input.proposalTypeCode, "proposalTypeCode") ?? null;
    }
    if (input.proposalNatureCode !== undefined) {
      data.proposalNatureCode = readOptionalCode(input.proposalNatureCode, "proposalNatureCode") ?? null;
    }
    if (input.objectives !== undefined) {
      data.objectives = readOptionalText(input.objectives, "objectives", 3000) ?? null;
    }
    if (input.summary !== undefined) {
      data.summary = readOptionalText(input.summary, "summary", 3000) ?? null;
    }
    if (input.startDate !== undefined) {
      data.startDate = readOptionalDate(input.startDate, "startDate") ?? null;
    }
    if (input.endDate !== undefined) {
      data.endDate = readOptionalDate(input.endDate, "endDate") ?? null;
    }
    if (input.budgetMetadata !== undefined) {
      data.budgetMetadata = readBudgetMetadata(input.budgetMetadata) ?? null;
    }

    const startDate = data.startDate instanceof Date || data.startDate === null ? data.startDate : proposal.startDate;
    const endDate = data.endDate instanceof Date || data.endDate === null ? data.endDate : proposal.endDate;
    if (startDate && endDate) {
      assertDateRange(startDate, endDate);
    }

    const members = readMembers(input.members);
    // Account resolution runs before the write so an unknown account rejects the whole update.
    const resolvedMembers = members ? await this.participation.resolveMemberAccounts(members) : undefined;
    const expectedContextVersion = resolvedMembers ? this.readProposalContextVersion(input.contextVersion, proposalId) : undefined;
    if (resolvedMembers) {
      await this.replaceMembers(proposalId, resolvedMembers, actor, expectedContextVersion);
    }
    const updated = (await this.prisma.researchProposal.update({
      where: { id: proposalId },
      data: data as never
    })) as ResearchProposalRecord;

    await this.auditLog.record({
      action: proposal.status === "supplement_requested" ? "update-proposal-during-supplement" : "update-proposal-draft",
      result: "success",
      actorId: actor.id,
      targetEntity: "research-proposal",
      targetEntityId: proposalId,
      username: actor.username
    });

    return this.toProposalDetailResponse(updated, actor);
  }

  async listAttachments(actor: SafeUserContext, proposalId: string) {
    return (await this.getProposal(actor, proposalId)).attachments;
  }

  async getReadiness(actor: SafeUserContext, proposalId: string) {
    const proposal = await this.findProposal(proposalId);
    await this.assertReadableProposal(actor, proposal);
    // External researcher không có section được giao nên không nhận chi tiết thiếu sót (Story 4.5).
    if (actor.systemRole === "EXTERNAL_RESEARCHER_USER") {
      return { ready: false, missingFields: [], missingFiles: [], blockers: [], canSubmit: false, submitBlockedReason: "Chỉ chủ nhiệm đề xuất được nộp hồ sơ." };
    }
    const readiness = await this.computeReadiness(proposal);
    // Đợt tính lại mỗi lần gọi, không cache; chỉ áp cho hồ sơ nháp (nộp lại không bị chặn bởi đợt).
    const blockers: ProposalMissingItem[] = [];
    if (proposal.status === "draft" && !isIntakeOpenForSubmission(await this.findIntakePeriod(proposal.intakePeriodId))) {
      blockers.push({ code: "intake-period", label: "Đợt tiếp nhận không còn mở" });
    }
    let submitBlockedReason: string | null = null;
    try {
      this.assertCanMutateProposalDraft(actor, proposal);
    } catch (error) {
      submitBlockedReason = (error as { response?: { message?: string } }).response?.message ?? "Bạn không thể nộp hồ sơ này.";
    }
    return { ...readiness, ready: readiness.ready && blockers.length === 0, blockers, canSubmit: submitBlockedReason === null && readiness.ready && blockers.length === 0, submitBlockedReason };
  }

  async submitProposal(actor: SafeUserContext, proposalId: string, input: { contextVersion?: unknown } = {}): Promise<any> {
    if (!this.transactional) return this.mutate(actor, proposalId, input.contextVersion, (service, a) => service.submitProposal(a, proposalId, input));
    const proposal = await this.findProposal(proposalId);
    this.assertEditableDraft(proposal);
    const pi = this.assertCanMutateProposalDraft(actor, proposal);

    const intake = await this.findIntakePeriod(proposal.intakePeriodId);
    this.assertIntakeEligibleForProposal(pi, intake);

    const readiness = await this.computeReadiness(proposal);
    if (!readiness.ready) {
      throw new BadRequestException({
        message: "Hồ sơ chưa đủ điều kiện nộp chính thức.",
        missingFields: readiness.missingFields,
        missingFiles: readiness.missingFiles
      });
    }

    const submittedAt = new Date();
    const submitted = (await this.prisma.$transaction(async (tx) => {
      let generatedCode = proposal.code;
      if (!generatedCode) {
        const unit = proposal.hostOrganizationUnit?.code
          ? { code: proposal.hostOrganizationUnit.code }
          : typeof (tx as { organizationUnit?: { findFirst?: (args: unknown) => Promise<{ code?: string } | null> } }).organizationUnit?.findFirst === "function"
            ? await (tx as { organizationUnit: { findFirst: (args: unknown) => Promise<{ code?: string } | null> } }).organizationUnit.findFirst({ where: { id: proposal.hostOrganizationUnitId }, select: { code: true } })
            : null;
        if (unit?.code) {
          generatedCode = await allocateProposalCode(tx as never, unit.code, submittedAt);
        }
      }

      let updated = (await tx.researchProposal.update({
        where: { id: proposalId },
        data: {
          status: "submitted",
          submittedAt,
          submittedById: actor.id,
          ...(generatedCode && !proposal.code ? { code: generatedCode } : {})
        } as never
      })) as ResearchProposalRecord;

      const submissionEvent = await tx.proposalSubmissionEvent.create({
        data: {
          proposalId,
          actorId: actor.id,
          fromStatus: proposal.status,
          toStatus: "submitted",
          submittedAt,
          snapshot: await this.submissionSnapshot(proposal),
          note: "PI nộp hồ sơ chính thức"
        } as never
      });

      // D-038: hồ sơ nhận CV của đợt khi nộp lần đầu; bỏ qua kiểm tra xung đột. Đợt chưa có CV hoặc CV không còn hoạt động thì fallback sang ManagementPortfolio.
      const intakeOfficerActive = intake.responsibleOfficerUserId
        ? await tx.user.findFirst({ where: { id: intake.responsibleOfficerUserId, status: "active", systemRole: "RESEARCH_MANAGEMENT_STAFF" }, select: { id: true } })
        : null;
      const now = await readTransactionClockV1(tx);
      const hasIntakeOfficer = Boolean(intake.responsibleOfficerUserId && intakeOfficerActive);
      const supportsPortfolio = typeof (tx as { managementPortfolio?: { findMany?: unknown } }).managementPortfolio?.findMany === "function";

      if (hasIntakeOfficer || supportsPortfolio) {
        const currentOfficer = await new ProposalManagementOfficerService(tx as unknown as PrismaService).resolveForProposal(proposalId, now);
        if (!currentOfficer.resolved) throw new ConflictException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được cán bộ quản lý hiện tại." });
        if (!currentOfficer.officer) {
          let autoAssignment: { officerUserId: string; assignedById: string; reason: string; auditPayload: Record<string, unknown> } | null = null;
          if (hasIntakeOfficer && intake.responsibleOfficerUserId) {
            autoAssignment = {
              officerUserId: intake.responsibleOfficerUserId,
              assignedById: intake.responsibleOfficerAssignedById ?? intake.responsibleOfficerUserId,
              reason: "Chuyên viên phụ trách đợt tiếp nhận",
              auditPayload: { proposalId, officerUserId: intake.responsibleOfficerUserId, trigger: "submit-proposal", intakePeriodId: intake.id, submittedByUserId: actor.id }
            };
          } else if (supportsPortfolio) {
            const matched = await resolvePortfolioOfficerForProposal(tx as unknown as PrismaService, proposal, { now });
            if (matched) {
              autoAssignment = {
                officerUserId: matched.officerUserId,
                assignedById: matched.assignedById,
                reason: "Tự động phân công theo mảng phụ trách",
                auditPayload: { proposalId, officerUserId: matched.officerUserId, trigger: "submit-proposal-portfolio", specificity: matched.specificity, submittedByUserId: actor.id }
              };
            }
          }

          if (autoAssignment) {
            const assignedOfficer = await replaceProposalManagementOfficer(tx as unknown as PrismaService, {
              proposalId,
              officerUserId: autoAssignment.officerUserId,
              assignedById: autoAssignment.assignedById,
              reason: autoAssignment.reason,
              now
            });
            // Version quyền vừa tăng: trả bản ghi mới để context token của client không lệch.
            updated = (await tx.researchProposal.findUnique({ where: { id: proposalId } })) as unknown as ResearchProposalRecord;
            await tx.auditLog.create({
              data: {
                action: "assign-proposal-management-officer",
                result: "success",
                actorId: null,
                targetEntity: "proposal-management-officer",
                targetEntityId: assignedOfficer.id,
                reason: JSON.stringify(autoAssignment.auditPayload)
              }
            });
          }
        }
      }

      // Story 11.1: CV phụ trách hiện hành (có thể vừa gán từ đợt hoặc mảng) nhận thông báo; không có CV thì không gửi.
      const officer = await new ProposalManagementOfficerService(tx as unknown as PrismaService).resolveForProposal(proposalId, now);
      await notifyUsers(tx, { userIds: [officer.officer?.officerUserId], exclude: [actor.id], type: "proposal.submitted", title: "Hồ sơ mới được nộp", body: proposal.title, link: `/proposals/${proposalId}`, sourceType: "proposal", sourceId: proposalId, idempotencyKey: `proposal-submit:${submissionEvent.id}` });

      await tx.auditLog.create({
        data: {
          action: "submit-proposal",
          result: "success",
          actorId: actor.id,
          targetEntity: "research-proposal",
          targetEntityId: proposalId,
          username: actor.username,
          reason: JSON.stringify({
            fromStatus: proposal.status,
            toStatus: "submitted",
            readinessReady: readiness.ready,
            missingFields: readiness.missingFields.length,
            missingFiles: readiness.missingFiles.length
          })
        }
      });

      return updated;
    })) as unknown as ResearchProposalRecord;

    return this.toProposalDetailResponse(submitted, actor);
  }


  async requestSupplement(actor: SafeUserContext, proposalId: string, input: Record<string, unknown>): Promise<any> {
    if (!this.transactional) return this.mutate(actor, proposalId, input.contextVersion, (service, a) => service.requestSupplement(a, proposalId, input));
    const proposal = await this.findProposal(proposalId);
    await this.assertCanRequestSupplement(actor, proposal);
    if (!["submitted", "resubmitted"].includes(proposal.status)) {
      throw new BadRequestException({ message: "Chỉ hồ sơ đã nộp hoặc nộp lại mới được yêu cầu bổ sung ở bước này." });
    }

    const reason = readText(input.reason, "reason", 2000);
    const dueDate = readDate(input.dueDate, "dueDate");
    const requestedAt = new Date();
    if (dueDate <= requestedAt) throw new BadRequestException({ message: "Hạn bổ sung phải ở tương lai." });
    const updated = (await this.prisma.$transaction(async (tx) => {
      const record = (await tx.researchProposal.update({
        where: { id: proposalId },
        data: { status: "supplement_requested" } as never
      })) as ResearchProposalRecord;

      const supplementRequest = await tx.proposalSupplementRequest.create({
        data: {
          proposalId,
          actorId: actor.id,
          reason,
          dueDate,
          requestedAt,
          status: "open"
        } as never
      });
      // Không chép lý do vào thông báo: PI mở hồ sơ để xem.
      await notifyUsers(tx, { userIds: [proposal.ownerId], exclude: [actor.id], type: "proposal.supplement-requested", title: "Hồ sơ cần bổ sung", body: `${proposal.title} — hạn bổ sung ${dueDate.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`, link: `/proposals/${proposalId}`, sourceType: "proposal", sourceId: proposalId, idempotencyKey: `supplement:${supplementRequest.id}` });

      await tx.proposalSubmissionEvent.create({
        data: {
          proposalId,
          actorId: actor.id,
          fromStatus: proposal.status,
          toStatus: "supplement_requested",
          submittedAt: requestedAt,
          snapshot: await this.submissionSnapshot(proposal),
          note: "Staff yêu cầu bổ sung hồ sơ"
        } as never
      });

      await tx.auditLog.create({
        data: {
          action: "request-supplement",
          result: "success",
          actorId: actor.id,
          targetEntity: "research-proposal",
          targetEntityId: proposalId,
          username: actor.username,
          reason: JSON.stringify({
            fromStatus: proposal.status,
            toStatus: "supplement_requested",
            dueDate: dueDate.toISOString(),
            reason
          })
        }
      });

      return record;
    })) as unknown as ResearchProposalRecord;

    return this.toProposalDetailResponse(updated, actor);
  }

  async resubmitProposal(actor: SafeUserContext, proposalId: string, input: { contextVersion?: unknown } = {}): Promise<any> {
    if (!this.transactional) return this.mutate(actor, proposalId, input.contextVersion, (service, a) => service.resubmitProposal(a, proposalId, input));
    const proposal = await this.findProposal(proposalId);
    if (proposal.status !== "supplement_requested") throw new BadRequestException({ message: "Hồ sơ không đang chờ bổ sung." });
    const pi = this.assertCanResubmitSupplement(actor, proposal);
    const openRequest = await this.findOpenSupplementRequest(proposalId);
    if (!openRequest) {
      throw new BadRequestException({ message: "Không tìm thấy yêu cầu bổ sung đang mở." });
    }

    const readiness = await this.computeReadiness(proposal);
    if (!readiness.ready) {
      throw new BadRequestException({
        message: "Hồ sơ chưa đủ điều kiện nộp lại.",
        missingFields: readiness.missingFields,
        missingFiles: readiness.missingFiles
      });
    }

    const submittedAt = new Date();
    const updated = (await this.prisma.$transaction(async (tx) => {
      const record = (await tx.researchProposal.update({
        where: { id: proposalId },
        data: {
          status: "resubmitted",
          submittedAt,
          submittedById: pi.id
        } as never
      })) as ResearchProposalRecord;

      await tx.proposalSupplementRequest.update({
        where: { id: openRequest.id },
        data: {
          status: "resolved",
          resolvedAt: submittedAt
        } as never
      });

      const submissionEvent = await tx.proposalSubmissionEvent.create({
        data: {
          proposalId,
          actorId: pi.id,
          fromStatus: proposal.status,
          toStatus: "resubmitted",
          submittedAt,
          snapshot: await this.submissionSnapshot(proposal),
          note: "Nộp lại hồ sơ sau yêu cầu bổ sung"
        } as never
      });
      const officer = await this.managementOfficers.resolveForProposal(proposalId, await readTransactionClockV1(tx));
      await notifyUsers(tx, { userIds: [officer.officer?.officerUserId], exclude: [pi.id], type: "proposal.resubmitted", title: "Hồ sơ được nộp lại sau bổ sung", body: proposal.title, link: `/proposals/${proposalId}`, sourceType: "proposal", sourceId: proposalId, idempotencyKey: `proposal-submit:${submissionEvent.id}` });

      await tx.auditLog.create({
        data: {
          action: "resubmit-proposal",
          result: "success",
          actorId: pi.id,
          targetEntity: "research-proposal",
          targetEntityId: proposalId,
          username: pi.username || undefined,
          reason: JSON.stringify({
            fromStatus: proposal.status,
            toStatus: "resubmitted",
            supplementRequestId: openRequest.id,
            readinessReady: readiness.ready,
            missingFields: readiness.missingFields.length,
            missingFiles: readiness.missingFiles.length
          })
        }
      });

      return record;
    })) as unknown as ResearchProposalRecord;

    return this.toProposalDetailResponse(updated, pi);
  }

  async listHistory(actor: SafeUserContext, proposalId: string) {
    const proposal = await this.findProposal(proposalId);
    const participation = await this.assertReadableProposal(actor, proposal);
    const reviewAccess = await this.reviewAccess.resolveForProposal(actor.id, proposalId);
    // Story 5.4 (matrix §9.9): người phản biện, kể cả vòng cũ, không xem nhật ký thao tác.
    if (hidesActionLog(reviewAccess, participation)) throw new ForbiddenException({ code: "ACTION_NOT_GRANTED", message: "Người đánh giá không xem nhật ký thao tác của hồ sơ." });
    return this.listHistoryForProposal(proposalId);
  }

  async listManagementOfficerCandidates(actor: SafeUserContext, proposalId: string) {
    const proposal = await this.findProposal(proposalId);
    this.assertManagementOfficerAuthority(actor, proposal);
    await this.assertNoProposalReviewConflict(actor, proposalId, "Người tham gia hoặc người đã phản biện không được phân công cán bộ quản lý cho hồ sơ.");
    const officerMayParticipate = await this.officerMayParticipate();

    const accounts = await this.prisma.user.findMany({
      where: {
        status: "active",
        systemRole: "RESEARCH_MANAGEMENT_STAFF"
      },
      select: { id: true, username: true, displayName: true, unit: true },
      orderBy: [{ displayName: "asc" }, { id: "asc" }]
    });

    const users = [];
    for (const account of accounts) {
      const conflict = await this.participation.evaluateConflict(account.id, proposalId);
      const reviewerAssignment = await this.prisma.proposalReviewAssignment.findFirst({
        where: { proposalId, reviewerUserId: account.id, status: { in: ["assigned", "completed"] }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: new Date() } }] },
        select: { id: true }
      });
      const persistedReview = await this.prisma.proposalReview.findFirst({
        where: { proposalId, reviewerUserId: account.id, status: { in: ["draft", "submitted"] } },
        select: { id: true }
      });
      if ((!conflict.conflicted || (officerMayParticipate && isWaivableParticipation(conflict))) && !reviewerAssignment && !persistedReview) users.push(account);
    }

    return users;
  }

  async assignManagementOfficer(actor: SafeUserContext, proposalId: string, input: Record<string, unknown>): Promise<any> {
    if (!this.transactional) return this.mutate(actor, proposalId, input.contextVersion, (service, currentActor) => service.assignManagementOfficer(currentActor, proposalId, input));

    const proposal = await this.findProposal(proposalId);
    this.assertManagementOfficerAuthority(actor, proposal);
    // Phân công mở quyền đọc cho chuyên viên: bản nháp chưa nộp chưa thuộc quy trình nên chưa phân công.
    if (!isWorkflowVisibleStatus(proposal.status)) throw new BadRequestException({ code: "WORKFLOW_STATE_DENIED", message: "Chỉ phân công chuyên viên cho hồ sơ đã nộp." });
    await this.assertNoProposalReviewConflict(actor, proposalId, "Người tham gia hoặc người đã phản biện không được phân công cán bộ quản lý cho hồ sơ.", "assign-proposal-management-officer");

    const officerUserId = readText(input.officerUserId, "officerUserId", 120);
    const reason = readText(input.reason, "reason", 2000);
    const now = await readTransactionClockV1(this.prisma);
    const effectiveFrom = now;
    const effectiveUntil: Date | null = null;
    if (officerUserId === actor.id) throw new BadRequestException({ message: "Không thể tự phân công chính mình làm cán bộ quản lý hồ sơ." });

    const candidate = await this.prisma.user.findUnique({ where: { id: officerUserId } });
    if (!candidate || candidate.status !== "active" || candidate.systemRole !== "RESEARCH_MANAGEMENT_STAFF") {
      throw new BadRequestException({ message: "Cán bộ được chọn phải là tài khoản chuyên viên quản lý khoa học đang hoạt động." });
    }

    const candidateConflict = await this.participation.evaluateConflict(candidate.id, proposalId);
    const candidateWaived = candidateConflict.conflicted && isWaivableParticipation(candidateConflict) && participantPolicyFor(candidate, await readParticipantPolicy(this.prisma)).manage;
    if (candidateConflict.conflicted && !candidateWaived) throw new BadRequestException({ code: "CONFLICT_DENIED", message: candidateConflict.reason });
    if (candidateWaived) await recordParticipantWaiver(this.prisma, actor, { entity: "research-proposal", id: proposalId }, "assign-participant-as-management-officer");
    const candidateReviewer = await this.prisma.proposalReviewAssignment.findFirst({
      where: { proposalId, reviewerUserId: candidate.id, status: { in: ["assigned", "completed"] }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
      select: { id: true }
    });
    const candidateReview = await this.prisma.proposalReview.findFirst({
      where: { proposalId, reviewerUserId: candidate.id, status: { in: ["draft", "submitted"] } },
      select: { id: true }
    });
    if (candidateReviewer || candidateReview) {
      throw new BadRequestException({ code: "CONFLICT_DENIED", message: "Không thể phân công người đã hoặc đang phản biện hồ sơ này." });
    }

    const current = await this.managementOfficers.resolveForProposal(proposalId, now);
    if (!current.resolved) throw new ConflictException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được cán bộ quản lý hiện tại." });
    if (current.officer?.officerUserId === officerUserId) throw new BadRequestException({ message: "Cán bộ này đã là người phụ trách hồ sơ." });

    const activeRows = await this.prisma.proposalManagementOfficer.findMany({
      where: { proposalId, status: MANAGEMENT_OFFICER_STATUS.active },
      select: { id: true, effectiveUntil: true }
    });
    for (const row of activeRows) {
      await this.prisma.proposalManagementOfficer.update({
        where: { id: row.id },
        data: {
          status: MANAGEMENT_OFFICER_STATUS.ended,
          effectiveUntil: row.effectiveUntil && row.effectiveUntil <= now ? row.effectiveUntil : now
        }
      });
    }
    const record = await this.prisma.proposalManagementOfficer.create({
      data: {
        proposalId,
        officerUserId,
        assignedById: actor.id,
        status: MANAGEMENT_OFFICER_STATUS.active,
        effectiveFrom,
        effectiveUntil,
        reason,
        assignmentContextVersion: input.contextVersion ?? null
      } as never,
      include: { officer: { select: { id: true, username: true, displayName: true, status: true, systemRole: true, unit: true } }, assignedBy: { select: { displayName: true } } }
    });
    await this.prisma.researchProposal.update({
      where: { id: proposalId },
      data: {
        authorizationRelationshipVersion: { increment: 1 },
        authorizationConflictVersion: { increment: 1 },
        authorizationDelegationVersion: { increment: 1 },
        authorizationContextUpdatedAt: now
      } as never
    });
    // `this.prisma` là transaction của `mutate` ở nhánh này.
    await notifyUsers(this.prisma, { userIds: [officerUserId], exclude: [actor.id], type: "proposal.officer-assigned", title: "Bạn được giao phụ trách hồ sơ", body: proposal.title, link: `/proposals/${proposalId}`, sourceType: "proposal", sourceId: proposalId, idempotencyKey: `officer:${record.id}` });
    await this.auditLog.record({
      action: "assign-proposal-management-officer",
      result: "success",
      actorId: actor.id,
      targetEntity: "proposal-management-officer",
      targetEntityId: record.id,
      username: actor.username,
      reason: JSON.stringify({ proposalId, officerUserId, replacedOfficerUserId: current.officer?.officerUserId ?? null, effectiveFrom: effectiveFrom.toISOString(), effectiveUntil: null, reason, contextVersion: input.contextVersion })
    });

    return this.toManagementOfficerResponse({ resolved: true, officer: record as unknown as ProposalManagementOfficer });
  }

  async revokeManagementOfficer(actor: SafeUserContext, proposalId: string, input: Record<string, unknown>): Promise<any> {
    if (!this.transactional) return this.mutate(actor, proposalId, input.contextVersion, (service, currentActor) => service.revokeManagementOfficer(currentActor, proposalId, input));

    const proposal = await this.findProposal(proposalId);
    this.assertManagementOfficerAuthority(actor, proposal);
    await this.assertNoProposalReviewConflict(actor, proposalId, "Người tham gia hoặc người đã phản biện không được thu hồi cán bộ quản lý cho hồ sơ.", "revoke-proposal-management-officer");
    const reason = readText(input.reason, "reason", 2000);
    const now = await readTransactionClockV1(this.prisma);
    const current = await this.managementOfficers.resolveForProposal(proposalId, now);
    if (!current.resolved) throw new ConflictException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được cán bộ quản lý hiện tại." });
    if (!current.officer) throw new BadRequestException({ message: "Hồ sơ hiện chưa có cán bộ quản lý đang hoạt động." });

    const updated = await this.prisma.proposalManagementOfficer.update({
      where: { id: current.officer.id },
      data: { status: MANAGEMENT_OFFICER_STATUS.revoked, effectiveUntil: now, reason: `${current.officer.reason ?? ""}${current.officer.reason ? " | " : ""}${reason}` },
      include: { officer: { select: { id: true, username: true, displayName: true, status: true, systemRole: true, unit: true } }, assignedBy: { select: { displayName: true } } }
    });
    await this.prisma.researchProposal.update({
      where: { id: proposalId },
      data: {
        authorizationRelationshipVersion: { increment: 1 },
        authorizationConflictVersion: { increment: 1 },
        authorizationDelegationVersion: { increment: 1 },
        authorizationContextUpdatedAt: now
      } as never
    });
    await this.auditLog.record({
      action: "revoke-proposal-management-officer",
      result: "success",
      actorId: actor.id,
      targetEntity: "proposal-management-officer",
      targetEntityId: updated.id,
      username: actor.username,
      reason: JSON.stringify({ proposalId, officerUserId: current.officer.officerUserId, reason, contextVersion: input.contextVersion })
    });

    return this.toManagementOfficerResponse({ resolved: true, officer: null });
  }

  /**
   * Narrow member lookup for the proposal form (permission-matrix exception to "no directory"):
   * name match only, ACTIVE profiles of every unit, and no contact fields in the projection.
   */
  async listMemberCandidates(actor: SafeUserContext, keyword: string | undefined) {
    assertCanCreateProposalDraft(actor);
    const key = normalizeResearcherKey(keyword ?? "");
    if (key.length < 2 || key.length > 160) return [];
    const profiles = await this.prisma.researcherProfile.findMany({
      where: { status: "ACTIVE", fullNameKey: { contains: key } },
      select: {
        id: true,
        fullName: true,
        profileType: true,
        externalAffiliation: true,
        linkedUserId: true,
        managementOrganizationUnit: { select: { name: true } },
        academicRankCatalogItem: { select: { name: true } },
        academicDegreeCatalogItem: { select: { name: true } }
      },
      orderBy: [{ fullNameKey: "asc" }, { id: "asc" }],
      take: 20
    });
    return profiles.map((profile) => ({
      id: profile.id,
      fullName: profile.fullName,
      academicRank: profile.academicRankCatalogItem?.name ?? "",
      academicDegree: profile.academicDegreeCatalogItem?.name ?? "",
      organization: (profile.profileType === "EXTERNAL" && profile.externalAffiliation) || profile.managementOrganizationUnit?.name || "",
      hasAccount: Boolean(profile.linkedUserId)
    }));
  }

  async listCatalogs() {
    return this.prisma.catalogItem.findMany({ where: { status: "active", deletedAt: null, type: { in: ["research-field", "proposal-type", "proposal-nature"] } }, select: { id: true, type: true, code: true, name: true, status: true }, orderBy: [{ type: "asc" }, { name: "asc" }] });
  }

  private async validateCatalogs(input: Record<string, unknown>) {
    for (const [field, type] of [["researchFieldCode", "research-field"], ["proposalTypeCode", "proposal-type"], ["proposalNatureCode", "proposal-nature"]]) {
      const code = input[field!];
      if (typeof code === "string" && code.trim() && !await this.prisma.catalogItem.findFirst({ where: { type, code: code.trim(), status: "active", deletedAt: null } })) throw new BadRequestException({ message: field === "proposalNatureCode" ? "Tính chất đề tài không còn hợp lệ." : "Lĩnh vực hoặc loại đề tài không còn hợp lệ.", field });
    }
  }

  private async assertHostUnitSelectable(unitId: string) {
    const unit = await this.prisma.organizationUnit.findFirst({ where: { id: unitId, status: "active", code: { not: "EXT" } }, select: { id: true } });
    if (!unit) throw new BadRequestException({ message: "Đơn vị chủ trì không tồn tại hoặc không còn hoạt động." });
  }

  private assertIntakeUnit(intake: IntakePeriodRecord, unitId: string) {
    const ids = intake.applicableOrganizationUnitIds?.length ? intake.applicableOrganizationUnitIds : intake.applicableOrganizationUnitId ? [intake.applicableOrganizationUnitId] : [];
    if (ids.length && !ids.includes(unitId)) throw new BadRequestException({ message: "Đơn vị chủ trì không thuộc phạm vi đợt tiếp nhận." });
  }

  private async submissionSnapshot(proposal: ResearchProposalRecord) {
    const { ownerId, id, title, researchFieldCode, proposalTypeCode, proposalNatureCode, objectives, summary, startDate, endDate, budgetMetadata, hostOrganizationUnitId } = proposal;
    return JSON.parse(JSON.stringify({ id, ownerId, title, researchFieldCode, proposalTypeCode, proposalNatureCode, objectives, summary, startDate, endDate, budgetMetadata, hostOrganizationUnitId,
      members: (await this.findMembers(proposal.id)).filter((m) => isRelationshipActiveAt(m, new Date())).map((m) => this.toMemberResponse(m)),
      attachments: await this.findAttachments(proposal.id, { canMutate: false, hidePurposes: EVALUATION_FILE_PURPOSES }), requiredPackage: await this.getRequiredPackageForProposal(proposal),
      authorizationContext: proposalContextVersion(proposal) }));
  }

  async completeCheck(actor: SafeUserContext, proposalId: string, input: Record<string, unknown>): Promise<any> {
    if (!this.transactional) return this.mutate(actor, proposalId, input.contextVersion, (service, a) => service.completeCheck(a, proposalId, input));
    const proposal = await this.findProposal(proposalId);
    await this.assertCanRequestSupplement(actor, proposal);
    if (!["submitted", "resubmitted"].includes(proposal.status)) throw new BadRequestException({ message: "Hồ sơ không ở bước kiểm tra đầy đủ." });
    if (!proposal.submittedAt) throw new BadRequestException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được lần nộp hiện tại." });
    if (await this.hasCurrentCompletenessCheck(proposal)) throw new BadRequestException({ code: "WORKFLOW_STATE_DENIED", message: "Phiên bản nộp hiện tại đã được xác nhận đầy đủ." });
    const readiness = await this.computeReadiness(proposal);
    if (!readiness.ready) throw new BadRequestException({ message: "Hồ sơ chưa đầy đủ.", ...readiness });
    const currentSubmission = await this.findCurrentSubmissionEvent(proposal);
    if (!currentSubmission?.id) throw new BadRequestException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được bằng chứng lần nộp hiện tại." });
    await this.prisma.proposalSubmissionEvent.create({ data: { proposalId, actorId: actor.id, fromStatus: proposal.status, toStatus: proposal.status, note: "Đã kiểm tra hồ sơ đầy đủ", snapshot: { kind: "completeness_check", submissionEventId: currentSubmission.id, readiness, note: readOptionalText(input.note, "note", 2000) ?? "" } } });
    await this.prisma.researchProposal.update({ where: { id: proposalId }, data: { authorizationContextUpdatedAt: new Date() } });
    await this.auditLog.record({ action: "check-proposal-completeness", result: "success", actorId: actor.id, targetEntity: "research-proposal", targetEntityId: proposalId });
    return this.getProposal(actor, proposalId);
  }

  private async findProposal(proposalId: string) {
    const proposal = (await this.prisma.researchProposal.findUnique({
      where: { id: proposalId },
      include: { owner: { select: { displayName: true, researcherProfile: { select: { fullName: true } } } }, intakePeriod: { select: { title: true } }, hostOrganizationUnit: { select: { name: true, code: true } } }
    })) as ResearchProposalRecord | null;

    if (!proposal) {
      throw new NotFoundException({ message: "Không tìm thấy hồ sơ đề xuất." });
    }

    return proposal;
  }

  private async hasCurrentCompletenessCheck(proposal: ResearchProposalRecord) {
    const currentSubmission = await this.findCurrentSubmissionEvent(proposal);
    if (!currentSubmission || !proposal.submittedAt) return false;
    const checks = await this.prisma.proposalSubmissionEvent.findMany({
      where: {
        proposalId: proposal.id,
        submittedAt: { gte: proposal.submittedAt },
        snapshot: { path: ["kind"], equals: "completeness_check" }
      },
      select: { snapshot: true }
    });
    return checks.some((event) => {
      const snapshot = event.snapshot as { submissionEventId?: unknown; readiness?: { ready?: unknown } } | null;
      return snapshot?.submissionEventId === currentSubmission.id && snapshot?.readiness?.ready === true;
    });
  }

  private async findCurrentSubmissionEvent(proposal: ResearchProposalRecord) {
    if (!proposal.submittedAt) return null;
    const events = await this.prisma.proposalSubmissionEvent.findMany({
      where: { proposalId: proposal.id, submittedAt: { gte: proposal.submittedAt }, toStatus: { in: ["submitted", "resubmitted"] } },
      orderBy: { submittedAt: "desc" },
      select: { id: true, snapshot: true }
    });
    return events.find((event) => {
      const snapshot = event.snapshot as { kind?: unknown; members?: unknown; attachments?: unknown; requiredPackage?: unknown } | null;
      return snapshot !== null && snapshot.kind === undefined && Array.isArray(snapshot.members) && Array.isArray(snapshot.attachments) && Array.isArray(snapshot.requiredPackage);
    }) ?? null;
  }

  private async findIntakePeriod(intakePeriodId: string) {
    const intake = (await this.prisma.proposalIntakePeriod.findUnique({
      where: { id: intakePeriodId }
    })) as IntakePeriodRecord | null;

    if (!intake) {
      throw new BadRequestException({ message: "Đợt tiếp nhận không hợp lệ." });
    }

    return intake;
  }

  private assertIntakeEligibleForProposal(actor: SafeUserContext, intake: IntakePeriodRecord) {
    if (!isIntakeOpenForSubmission(intake) || !intakeAppliesToUser(intake, actor)) {
      throw new BadRequestException({ message: "Đợt tiếp nhận không còn mở hoặc không áp dụng cho người dùng hiện hành." });
    }
  }

  private assertEditableDraft(proposal: ResearchProposalRecord) {
    if (proposal.status !== "draft") {
      throw new BadRequestException({ message: "Hồ sơ đã nộp không còn được sửa trong bước này." });
    }
  }

  private assertCanMutateProposalDraft(actor: SafeUserContext, proposal: ResearchProposalRecord) {
    assertCanCreateProposalDraft(actor);
    const pi = assertCanEditProposalDraft(actor, proposal);
    this.assertEditableDraft(proposal);
    return pi;
  }

  private assertCanMutateProposalContent(actor: SafeUserContext, proposal: ResearchProposalRecord, participation?: ProposalParticipation) {
    assertCanCreateProposalDraft(actor);
    const pi = assertCanEditProposalDraft(actor, proposal, participation);
    if (proposal.status !== "draft" && proposal.status !== "supplement_requested") {
      throw new BadRequestException({ message: "Hồ sơ không ở trạng thái cho phép chỉnh sửa." });
    }
    return pi;
  }

  /** Kiểm tra đầy đủ và yêu cầu bổ sung: TB hoặc CV phụ trách hiện hành. D-038: là PI/thành viên vẫn được làm; chỉ xung đột phản biện chặn. */
  private async assertCanRequestSupplement(actor: SafeUserContext, proposal: ResearchProposalRecord) {
    if (!isResearchBoardHead(actor)) {
      if (!isResearchManagementStaff(actor)) {
        throw new ForbiddenException({ message: "Chỉ Trưởng ban hoặc chuyên viên phụ trách hồ sơ được kiểm tra đầy đủ và yêu cầu bổ sung." });
      }
      if (!await this.managementOfficers.isCurrentOfficer(proposal.id, actor.id)) {
        throw new ForbiddenException({ message: "Bạn không còn là chuyên viên phụ trách hồ sơ này." });
      }
    }
    const reviewConflict = await this.reviewAccess.resolveConflictForProposal(actor.id, proposal.id);
    if (reviewConflict.unresolved) throw new ConflictException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được lịch sử phản biện của người dùng." });
    if (reviewConflict.isAssignedReviewer || reviewConflict.hasPersistedReview) throw new ForbiddenException({ code: "CONFLICT_DENIED", message: "Người đánh giá hồ sơ không được thực hiện nghiệp vụ quản lý hồ sơ." });
  }

  private assertManagementOfficerAuthority(actor: SafeUserContext, proposal: ResearchProposalRecord) {
    if (!isResearchManagementHead(actor)) {
      throw new ForbiddenException({ message: "Chỉ Trưởng phòng quản lý khoa học được phân công hoặc thu hồi cán bộ phụ trách hồ sơ." });
    }
  }

  /** D-041 phần 2: "Phụ trách" của vai trò người thao tác bỏ qua xung đột do tham gia; `operation` (chỉ mutation) ghi audit khi dùng. */
  private async assertNoProposalReviewConflict(actor: SafeUserContext, proposalId: string, message: string, operation?: string) {
    const participationConflict = await this.participation.evaluateConflict(actor.id, proposalId);
    const waived = participationConflict.conflicted && isWaivableParticipation(participationConflict) && participantPolicyFor(actor, await readParticipantPolicy(this.prisma)).manage;
    if (participationConflict.conflicted && !waived) throw new ForbiddenException({ code: "CONFLICT_DENIED", message });
    const reviewConflict = await this.reviewAccess.resolveConflictForProposal(actor.id, proposalId);
    if (reviewConflict.unresolved) throw new ConflictException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được lịch sử phản biện của người dùng." });
    if (reviewConflict.isAssignedReviewer || reviewConflict.hasPersistedReview) throw new ForbiddenException({ code: "CONFLICT_DENIED", message });
    if (waived && operation) await recordParticipantWaiver(this.prisma, actor, { entity: "research-proposal", id: proposalId }, operation);
  }

  /** D-041 phần 2: CV phụ trách (ứng viên hoặc hiện hành) là người tham gia được phép khi vai trò CV bật "Phụ trách". */
  private async officerMayParticipate() {
    return participantPolicyFor({ systemRole: "RESEARCH_MANAGEMENT_STAFF" }, await readParticipantPolicy(this.prisma)).manage;
  }

  private assertCanResubmitSupplement(actor: SafeUserContext, proposal: ResearchProposalRecord) {
    assertCanCreateProposalDraft(actor);
    const pi = assertCanEditProposalDraft(actor, proposal);
    if (proposal.status !== "supplement_requested") {
      throw new BadRequestException({ message: "Chỉ hồ sơ đang chờ bổ sung mới được nộp lại." });
    }
    return pi;
  }

  /** D-041: tài khoản mới vào nhóm (chưa là thành viên đang hiệu lực) phải thuộc vai trò được làm PI/thành viên. */
  private async assertNewMembersMayParticipate(proposalId: string, userIds: Set<string>) {
    const policy = await readParticipantPolicy(this.prisma);
    if (!userIds.size || Object.values(policy).every((entry) => entry.pi)) return;
    const now = new Date();
    const current = await this.prisma.proposalMember.findMany({
      where: { proposalId, status: "ACTIVE", userId: { in: [...userIds] }, effectiveFrom: { lte: now }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
      select: { userId: true }
    });
    const existing = new Set(current.map((member) => member.userId));
    const added = [...userIds].filter((userId) => !existing.has(userId));
    if (!added.length) return;
    const users = await this.prisma.user.findMany({ where: { id: { in: added } }, select: { systemRole: true } });
    const denied = users.find((user) => !participantPolicyFor(user, policy).pi);
    if (denied) {
      throw new BadRequestException({ code: "PARTICIPANT_ROLE_DENIED", message: `Vai trò ${(PARTICIPANT_POLICY_ROLE_LABELS as Record<string, string>)[denied.systemRole ?? ""] ?? denied.systemRole} hiện không được cấu hình làm thành viên đề xuất.` });
    }
  }

  /**
   * Synchronises the current participation set without deleting history. Rows removed from the
   * draft end at one UTC instant; re-adding the same actor+role creates a successor row.
   */
  private async replaceMembers(
    proposalId: string,
    members: ProposalMemberPersistInput[],
    actor: SafeUserContext,
    expectedContextVersion?: ContextVersionTokenV1
  ) {
    const proposal = await this.findProposal(proposalId);
    if (members.some((member) => member.userId === proposal.ownerId)) {
      throw new BadRequestException({ message: "Chủ nhiệm được lấy từ ownerId và không được lưu trong danh sách team." });
    }
    const currentManagementOfficer = await this.managementOfficers.resolveForProposal(proposalId);
    if (!currentManagementOfficer.resolved) throw new ConflictException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được cán bộ phụ trách hồ sơ." });
    if (currentManagementOfficer.officer && members.some((member) => member.userId === currentManagementOfficer.officer?.officerUserId)) {
      if (!(await this.officerMayParticipate())) throw new BadRequestException({ code: "CONFLICT_DENIED", message: "Không thể đưa cán bộ đang phụ trách hồ sơ vào nhóm tham gia hồ sơ." });
      await recordParticipantWaiver(this.prisma, actor, { entity: "research-proposal", id: proposalId }, "add-officer-as-proposal-member");
    }
    if (members.filter((member) => member.participationRole === "TOPIC_SECRETARY").length > 1) {
      throw new BadRequestException({ message: "Mỗi hồ sơ chỉ được có tối đa một TOPIC_SECRETARY." });
    }
    let previous: ProposalMemberRecord[] = [];
    const nextUserIds = new Set(members.map((member) => member.userId).filter((value): value is string => Boolean(value)));
    for (const userId of nextUserIds) {
      const reviewConflict = await this.reviewAccess.resolveConflictForProposal(userId, proposalId);
      if (reviewConflict.unresolved) throw new ConflictException({ code: "CONTEXT_UNRESOLVED", message: "Không xác định được lịch sử phản biện của thành viên." });
      if (reviewConflict.isAssignedReviewer || reviewConflict.hasPersistedReview) throw new BadRequestException({ code: "CONFLICT_DENIED", message: "Không thể thêm người đang hoặc đã đánh giá hồ sơ vào nhóm tham gia." });
    }
    await this.assertNewMembersMayParticipate(proposalId, nextUserIds);
    const key = (member: { userId?: string | null; researcherProfileId?: string | null; participationRole?: string | null; name: string; role: string; organization: string }) =>
      `${member.userId ?? (member.researcherProfileId ? `profile:${member.researcherProfileId}` : `external:${member.name}:${member.organization}`)}:${normalizeParticipationRole(member.participationRole ?? member.role)}`;
    const desiredKeys = members.map((member) => key(member));
    if (new Set(desiredKeys).size !== desiredKeys.length) {
      throw new BadRequestException({ message: "Không thể lưu quan hệ trùng loại trên cùng hồ sơ." });
    }
    const desired = new Map(members.map((member, index) => [desiredKeys[index]!, member]));
    let active: ProposalMemberRecord[] = [];

    try {
      await this.prisma.$transaction(async (tx) => {
        const changedAt = await readTransactionClockV1(tx);
        previous = (await tx.proposalMember.findMany({ where: { proposalId } })) as ProposalMemberRecord[];
        const isCurrentlyActive = (member: ProposalMemberRecord) =>
          member.status === "ACTIVE" &&
          member.effectiveFrom <= changedAt &&
          (!member.effectiveUntil || member.effectiveUntil > changedAt);
        active = previous.filter(isCurrentlyActive);
        const activeByKey = new Map(active.map((member) => [key(member), member]));
        const sameMember = (current: ProposalMemberRecord, next: ProposalMemberPersistInput) =>
          current.name === next.name && current.role === next.role && current.organization === next.organization && current.userId === next.userId && (current.researcherProfileId ?? null) === next.researcherProfileId && current.participationRole === next.participationRole;
        const ending = previous.filter((member) => {
          if (member.status !== "ACTIVE" || !isCurrentlyActive(member)) return member.status === "ACTIVE";
          const next = desired.get(key(member));
          return !next || !sameMember(member, next);
        });
        const creating = [...desired]
          .filter(([memberKey, member]) => {
            const current = activeByKey.get(memberKey);
            return !current || !sameMember(current, member);
          })
          .map(([, member]) => member);
        for (const member of ending) {
          await tx.proposalMember.updateMany({
            where: { id: member.id, status: "ACTIVE" },
            data: {
              status: "ENDED",
              effectiveUntil: member.effectiveUntil && member.effectiveUntil <= changedAt
                ? member.effectiveUntil
                : member.effectiveFrom > changedAt
                  ? member.effectiveFrom
                  : changedAt
            }
          } as never);
        }
        if (creating.length) {
          await tx.proposalMember.createMany({
            data: creating.map((member) => ({ proposalId, ...member, status: "ACTIVE", effectiveFrom: changedAt, effectiveUntil: null }))
          } as never);
        }
        // A submitted membership payload is an authorization-context refresh even when its
        // canonical set is unchanged; invalidate a capability obtained before this mutation.
        const contextUpdate = await tx.researchProposal.updateMany({
          where: {
            id: proposalId,
            ...(expectedContextVersion
              ? {
                  authorizationRelationshipVersion: expectedContextVersion.relationshipVersion,
                  authorizationConflictVersion: expectedContextVersion.conflictVersion
                }
              : {})
          },
          data: {
            authorizationRelationshipVersion: { increment: 1 },
            authorizationDelegationVersion: { increment: 1 },
            authorizationConflictVersion: { increment: 1 },
            authorizationContextUpdatedAt: changedAt
          } as never
        });
        if (expectedContextVersion && contextUpdate.count !== 1) {
          throw new ConflictException({
            message: "Dữ liệu phân quyền đã thay đổi. Vui lòng tải lại trước khi thử lại.",
            code: "CONTEXT_VERSION_MISMATCH"
          });
        }
      });
    } catch (error) {
      if ((error as { code?: string })?.code === "P2002" || (error as { meta?: { code?: string } })?.meta?.code === "23P01") {
        throw new BadRequestException({ message: "Không thể lưu quan hệ trùng hoặc chồng lấn trên cùng hồ sơ." });
      }
      throw error;
    }

    const previousUserIds = new Set(previous.map((member) => member.userId).filter((value): value is string => Boolean(value)));

    for (const member of members) {
      if (member.userId && !previousUserIds.has(member.userId)) {
        await this.auditLog.record({
          action: "link-proposal-participant",
          result: "success",
          actorId: actor.id,
          targetEntity: "proposal-participation",
          targetEntityId: proposalId,
          username: actor.username,
          reason: JSON.stringify({
            proposalId,
            linkedUserId: member.userId,
            participationRole: member.participationRole,
            name: member.name
          })
        });
      }
    }

    await this.auditLog.record({
      action: "update-proposal-participation",
      result: "success",
      actorId: actor.id,
      targetEntity: "proposal-participation",
      targetEntityId: proposalId,
      username: actor.username,
      reason: JSON.stringify({
        proposalId,
        previousCount: active.length,
        nextCount: members.length,
        linkedUserIds: [...nextUserIds].filter((userId) => !previousUserIds.has(userId)),
        unlinkedUserIds: [...previousUserIds].filter((userId) => !nextUserIds.has(userId))
      })
    });
  }

  private readProposalContextVersion(value: unknown, proposalId: string): ContextVersionTokenV1 {
    if (!isContextVersionTokenV1(value)) {
      throw new BadRequestException({ message: "Thiếu hoặc không hợp lệ contextVersion của hồ sơ." });
    }
    const contextVersion = value as ContextVersionTokenV1;
    if (contextVersion.domain !== "proposal" || contextVersion.recordId !== proposalId || contextVersion.policyVersion !== "v1") {
      throw new BadRequestException({ message: "Thiếu hoặc không hợp lệ contextVersion của hồ sơ." });
    }
    return contextVersion;
  }

  private async findMembers(proposalId: string) {
    return (await this.prisma.proposalMember.findMany({
      where: { proposalId },
      orderBy: { createdAt: "asc" }
    })) as ProposalMemberRecord[];
  }

  private async findAttachments(proposalId: string, options: { canMutate: boolean; hidePurposes?: string[] } = { canMutate: false }) {
    const records = (await this.prisma.fileRecord.findMany({
      where: { relatedEntityType: "research_proposal", relatedEntityId: proposalId, status: "active", deletedAt: null },
      orderBy: { createdAt: "asc" },
      include: {
        uploadedBy: {
          select: { displayName: true, researcherProfile: { select: { fullName: true } } }
        }
      }
    })) as ProposalAttachmentRecord[];
    const evidence = await this.prisma.proposalSubmissionEvent.findMany({ where: { proposalId }, select: { snapshot: true } });
    const locked = new Set(evidence.flatMap((e) => ((e.snapshot as { attachments?: Array<{ id: string }> } | null)?.attachments ?? []).map((file) => file.id)));
    return records.filter((attachment) => !options.hidePurposes?.includes(attachment.filePurpose ?? ""))
      .map((attachment) => this.toAttachmentResponse(attachment, { canMutate: options.canMutate && !locked.has(attachment.id) && !EVALUATION_FILE_PURPOSES.includes(attachment.filePurpose ?? "") }));
  }

  private async getRequiredPackageForProposal(proposal: ResearchProposalRecord) {
    if (proposal.status !== "draft") {
      const events = await this.prisma.proposalSubmissionEvent.findMany({ where: { proposalId: proposal.id }, orderBy: { submittedAt: "asc" }, select: { snapshot: true } });
      const locked = events.map((e) => (e.snapshot as { requiredPackage?: unknown } | null)?.requiredPackage).find(Boolean);
      if (locked) return normalizeRequiredPackage(locked);
    }
    const intake = await this.findIntakePeriod(proposal.intakePeriodId);
    return normalizeRequiredPackage(intake.requiredPackage);
  }

  private async computeReadiness(proposal: ResearchProposalRecord) {
    const requiredPackage = await this.getRequiredPackageForProposal(proposal);
    const attachments = (await this.findAttachments(proposal.id)).map((attachment) => ({
      ...attachment,
      canEdit: false,
      canDelete: false
    }));
    const members = (await this.findMembers(proposal.id)).filter((member) => isRelationshipActiveAt(member, new Date()));
    const missingFields = this.getMissingFields(proposal, members);
    const missingFiles = requiredPackage
      .filter((item) => !attachments.some((attachment) => attachment.requirementCode === item.code && item.allowedMimeTypes.includes(attachment.mimeType) && (item.maxSizeMb === null || attachment.sizeBytes <= item.maxSizeMb * 1024 * 1024)))
      .map((item) => ({ code: item.code, label: item.label, section: "files" }));

    return {
      ready: missingFields.length === 0 && missingFiles.length === 0,
      missingFields,
      missingFiles
    };
  }

  private getMissingFields(proposal: ResearchProposalRecord, members: ProposalMemberRecord[]): ProposalMissingItem[] {
    const missing: ProposalMissingItem[] = [];
    const budget = proposal.budgetMetadata as { amount?: unknown } | null | undefined;

    if (!proposal.title) {
      missing.push({ code: "title", label: "Tên đề tài" });
    }
    if (!proposal.hostOrganizationUnitId) {
      missing.push({ code: "host-organization-unit", label: "Đơn vị chủ trì" });
    }
    if (!proposal.researchFieldCode) {
      missing.push({ code: "research-field", label: "Lĩnh vực nghiên cứu" });
    }
    if (!proposal.proposalTypeCode) {
      missing.push({ code: "proposal-type", label: "Loại đề tài" });
    }
    if (!proposal.proposalNatureCode) {
      missing.push({ code: "proposal-nature", label: "Tính chất đề tài" });
    }
    if (!proposal.startDate || !proposal.endDate || proposal.endDate.getTime() <= proposal.startDate.getTime()) {
      missing.push({ code: "timeline", label: "Thời gian thực hiện hợp lệ" });
    }
    if (!proposal.objectives) {
      missing.push({ code: "objectives", label: "Mục tiêu nghiên cứu" });
    }
    if (!proposal.summary) {
      missing.push({ code: "summary", label: "Tóm tắt đề tài" });
    }
    if (!budget || typeof budget.amount !== "number" || budget.amount < 0) {
      missing.push({ code: "budget", label: "Kinh phí dự kiến" });
    }
    return missing.map((item) => ({ ...item, section: item.code === "budget" ? "budget" : item.code === "timeline" ? "timeline" : "general" }));
  }

  private async toProposalDetailResponse(
    proposal: ResearchProposalRecord,
    actor?: SafeUserContext,
    resolvedParticipation?: ProposalParticipation,
    resolvedReviewAccess?: ProposalReviewAccess,
    resolvedManagementOfficer?: ProposalManagementOfficerResolution,
    evaluationSummaryStatus?: string | null
  ) {
    // Các luồng ghi (lưu nháp, nộp...) trả bản ghi không kèm chủ hồ sơ nên nạp lại để có tên hiển thị.
    if (proposal.owner === undefined) {
      proposal = { ...proposal, owner: await this.prisma.user.findUnique({ where: { id: proposal.ownerId }, select: { displayName: true, researcherProfile: { select: { fullName: true } } } }) };
    }
    if (proposal.hostOrganizationUnit === undefined && typeof (this.prisma as { organizationUnit?: { findFirst?: unknown } }).organizationUnit?.findFirst === "function") {
      proposal = { ...proposal, hostOrganizationUnit: await this.prisma.organizationUnit.findFirst({ where: { id: proposal.hostOrganizationUnitId }, select: { name: true, code: true } }) };
    }
    const members = await this.findMembers(proposal.id);
    const participation = resolvedParticipation ?? (await this.participation.resolveForProposal(actor?.id, proposal, members));
    const reviewAccess = resolvedReviewAccess ?? (await this.reviewAccess.resolveForProposal(actor?.id, proposal.id));
    const managementOfficer = resolvedManagementOfficer ?? (await this.managementOfficers.resolveForProposal(proposal.id));
    // Story 5.6: biên bản (có thể nêu danh tính người chấm) chỉ mở cho TP, TB, CV phụ trách, GĐ và thư ký hội đồng; luôn ẩn với người tham gia.
    const canReadMinutes = !participation.isParticipant && (isResearchManagementHead(actor) || isResearchBoardHead(actor) || isLeadership(actor)
      || reviewAccess.assignmentRole === "council_secretary"
      || (isResearchManagementStaff(actor) && managementOfficer.officer?.officerUserId === actor?.id));
    const attachments = await this.findAttachments(proposal.id, { canMutate: this.canMutateProposalFiles(actor, proposal, participation), hidePurposes: canReadMinutes ? [] : ["COUNCIL_MINUTES"] });
    const history = hidesActionLog(reviewAccess, participation) ? null : await this.listHistoryForProposal(proposal.id);
    const supplementRequests = await this.listSupplementRequestsForProposal(proposal.id);
    const requiredPackage = await this.getRequiredPackageForProposal(proposal);
    const completenessCheckCompleted = await this.hasCurrentCompletenessCheck(proposal);
    const managementOfficerHistory = await this.managementOfficers.listHistory(proposal.id);
    // Story 5.8: chỉ quyết định khớp trạng thái hiện tại mới được công bố, qua projection chung.
    const latestDecision = ["approved", "rejected"].includes(proposal.status)
      ? await this.prisma.proposalDecision.findFirst({
          where: { proposalId: proposal.id, toStatus: proposal.status },
          orderBy: { decidedAt: "desc" },
          include: { decidedBy: { select: { displayName: true } } }
        })
      : null;
    const canSeeDecisionSigner = isLeadership(actor) || isScienceDeputyDirector(actor) || isResearchManagementHead(actor) || isResearchBoardHead(actor) || (isResearchManagementStaff(actor) && managementOfficer.officer?.officerUserId === actor?.id);
    const typedDecision = latestDecision as (typeof latestDecision & { decisionNumber?: string | null; decidedBy?: { displayName: string } | null }) | null;

    const response = this.toProposalResponse(proposal, actor, participation, reviewAccess, completenessCheckCompleted, managementOfficer, evaluationSummaryStatus ?? await this.findEvaluationSummaryStatus(proposal.id), await this.findReviewReadiness(proposal), await this.findDecisionApprovalStage(proposal.id), await this.readCouncilFormationConfigForView(), await readParticipantPolicy(this.prisma));
    const versions = await this.prisma.proposalSubmissionEvent.findMany({ where: { proposalId: proposal.id, toStatus: { in: ["submitted", "resubmitted"] } }, orderBy: { submittedAt: "asc" }, select: { id: true, submittedAt: true, snapshot: true } });
    return {
      ...response,
      versions: redactsAsReviewer(reviewAccess, participation) ? [] : versions.filter((v) => v.snapshot && !(v.snapshot as { kind?: string }).kind).map((v, index) => ({ id: v.id, version: index + 1, submittedAt: v.submittedAt.toISOString(), content: v.snapshot })),
      members: members.map((member) => redactsAsReviewer(reviewAccess, participation)
        ? { id: member.id, name: member.name, role: normalizeParticipationRole(member.participationRole ?? member.role), organization: member.organization }
        : this.toMemberResponse(member)),
      attachments: redactsAsReviewer(reviewAccess, participation) ? attachments.map(({ uploadedById, uploaderDisplayName, ...file }) => file) : attachments,
      ...(history ? { history } : {}),
      supplementRequests: redactsAsReviewer(reviewAccess, participation) ? [] : supplementRequests,
      managementOfficer: this.toManagementOfficerResponse(managementOfficer, managementOfficerHistory),
      requiredPackage,
      publishedDecision: latestDecision ? toPublishedReviewSummaryV1(latestDecision as never) : null,
      approvalDecision: typedDecision && typedDecision.decision === "approved" && !redactsAsReviewer(reviewAccess, participation)
        ? {
            decisionNumber: typedDecision.decisionNumber ?? "",
            decidedAt: typedDecision.decidedAt.toISOString(),
            decidedByDisplayName: canSeeDecisionSigner ? (typedDecision.decidedBy?.displayName ?? "") : ""
          }
        : null
    };
  }

  private toMemberResponse(member: ProposalMemberRecord) {
    const participationRole = normalizeParticipationRole(member.participationRole ?? member.role);

    return {
      id: member.id,
      name: member.name,
      role: participationRole === "unknown" ? member.role : participationRole,
      organization: member.organization,
      userId: member.userId ?? "",
      researcherProfileId: member.researcherProfileId ?? "",
      isAccountLinked: Boolean(member.userId),
      participationRole,
      participationRoleLabel: getParticipationRoleLabel(participationRole),
      status: member.status,
      effectiveFrom: member.effectiveFrom.toISOString(),
      effectiveUntil: member.effectiveUntil?.toISOString() ?? ""
    };
  }

  /**
   * The viewer's role on this specific record plus the conflict statement behind it, so the UI can
   * state the record role (UX-DR26) and explain a blocked control instead of hiding it (UX-DR27).
   */
  private toViewerParticipation(participation?: ProposalParticipation) {
    const conflict = evaluateProposalConflict(participation);

    return {
      role: participation?.role ?? "unknown",
      label: participation?.label ?? getParticipationRoleLabel("unknown"),
      roles: participation?.roles ?? [],
      labels: participation?.labels ?? [],
      isOwner: participation?.isOwner ?? false,
      isParticipant: participation?.isParticipant ?? false,
      conflict: {
        conflicted: conflict.conflicted,
        reasonCode: conflict.reasonCode,
        reason: conflict.reason,
        message: conflict.viewerMessage
      }
    };
  }

  private async assertReadableProposal(actor: SafeUserContext, proposal: ResearchProposalRecord) {
    const [participation, reviewAccess, managementOfficer] = await Promise.all([
      this.participation.resolveForProposal(actor?.id, proposal),
      this.reviewAccess.resolveForProposal(actor?.id, proposal.id),
      this.managementOfficers.resolveForProposal(proposal.id)
    ]);
    assertCanReadProposal(actor, proposal, participation, reviewAccess, managementOfficer);
    return participation;
  }

  private canMutateProposalFiles(actor: SafeUserContext | undefined, proposal: ResearchProposalRecord, participation?: ProposalParticipation) {
    if (
      !actor || !isInternalResearcherEligible(actor) ||
      (proposal.status !== "draft" && proposal.status !== "supplement_requested")
    ) {
      return false;
    }

    const isSecretary = participation?.roles.includes("TOPIC_SECRETARY") ?? false;
    return proposal.ownerId === actor.id || isSecretary;
  }

  /** Chỉ để hiển thị capability; backend vẫn kiểm lại khi mời. Cấu hình hỏng → mặc định (hiển thị), không chặn danh sách. */
  private async readCouncilFormationConfigForView(): Promise<CouncilFormationConfig | undefined> {
    try {
      return await readCouncilFormationConfig(this.prisma, "EVALUATION");
    } catch {
      return undefined;
    }
  }

  private toProposalResponse(
    proposal: ResearchProposalRecord,
    actor?: SafeUserContext,
    participation?: ProposalParticipation,
    reviewAccess?: ProposalReviewAccess,
    completenessCheckCompleted = false,
    managementOfficer?: ProposalManagementOfficerResolution,
    evaluationSummaryStatus?: string | null,
    reviewReadiness?: ReturnType<typeof summarizeReviewProgress> | null,
    decisionApprovalStage?: string | null,
    councilFormationConfig?: CouncilFormationConfig,
    participantPolicy?: ParticipantPolicy
  ) {
    const canEditDraft = this.canEditProposalDraft(actor, proposal);
    // D-041: "Xem" bật thì người tham gia thấy dữ liệu quản lý như khi không tham gia (vẫn theo quyền đọc gốc của vai trò).
    const { view: participantView, manage: participantManage } = participantPolicyFor(actor, participantPolicy);
    // CV chỉ được nới khi là CV phụ trách hiện hành (quyền đọc gốc); TP/TB không đổi.
    const liftsParticipantHide = participantView && (!isResearchManagementStaff(actor) || managementOfficer?.officer?.officerUserId === actor?.id);
    const hidesAsParticipant = Boolean(participation?.isParticipant) && !liftsParticipantHide;
    const canRead = canReadProposal(actor, proposal, participation, reviewAccess, managementOfficer);
    const canExposeEvaluationSummaryStatus = isResearchManagementHead(actor) || isResearchManagementStaff(actor) || isLeadership(actor);
    const viewerAuthorization = actor
      ? projectProposalViewerAuthorizationV1({
          actor,
          proposal,
          participation,
          reviewAccess,
          managementOfficer,
          canRead,
          canEdit: canEditDraft || this.canSecretaryEditSummary(actor, proposal, participation),
          canManageFiles: this.canMutateProposalFiles(actor, proposal, participation),
          completenessCheckCompleted,
          evaluationSummaryStatus: evaluationSummaryStatus ?? undefined,
          allReviewsSubmitted: reviewReadiness?.allReviewsSubmitted ?? false,
          decisionApprovalStage: decisionApprovalStage ?? undefined,
          councilFormationConfig,
          participantView,
          participantManage
        })
      : undefined;

    return {
      viewerAuthorization,
      viewerParticipation: this.toViewerParticipation(participation),
      // EP-03 UI hints. The backend stays authoritative — every evaluation endpoint re-checks
      // authority, workflow state and conflict for itself.
      viewerReviewAssignment: {
        isAssignedReviewer: reviewAccess?.isAssignedReviewer ?? false,
        assignmentId: reviewAccess?.assignmentId ?? "",
        assignmentRole: reviewAccess?.assignmentRole ?? "none",
        assignmentRoleLabel: reviewAccess?.isAssignedReviewer ? getAssignmentRoleLabel(reviewAccess.assignmentRole) : ""
      },
      statusLabel: PROPOSAL_STATUS_LABELS[proposal.status] ?? proposal.status,
      id: proposal.id,
      code: proposal.code ?? "",
      intakePeriodId: proposal.intakePeriodId,
      intakePeriodTitle: proposal.intakePeriod?.title ?? "",
      ...(redactsAsReviewer(reviewAccess, participation) ? {} : { ownerId: proposal.ownerId, ownerDisplayName: proposal.owner?.researcherProfile?.fullName || proposal.owner?.displayName || "" }),
      hostOrganizationUnitId: proposal.hostOrganizationUnitId,
      hostOrganizationUnitName: proposal.hostOrganizationUnit?.name ?? "",
      researchFieldCode: proposal.researchFieldCode ?? "",
      proposalTypeCode: proposal.proposalTypeCode ?? "",
      proposalNatureCode: proposal.proposalNatureCode ?? "",
      title: proposal.title,
      objectives: proposal.objectives ?? "",
      summary: proposal.summary ?? "",
      startDate: proposal.startDate?.toISOString() ?? "",
      endDate: proposal.endDate?.toISOString() ?? "",
      budgetMetadata: proposal.budgetMetadata ?? {},
      status: proposal.status,
      submittedAt: proposal.submittedAt?.toISOString() ?? "",
      ...(redactsAsReviewer(reviewAccess, participation) ? {} : { submittedById: proposal.submittedById ?? "" }),
      createdAt: proposal.createdAt.toISOString(),
      updatedAt: proposal.updatedAt.toISOString(),
      canEdit: canEditDraft,
      canSubmit: canEditDraft,
      managementOfficer: this.toManagementOfficerResponse(managementOfficer),
      ...((isResearchManagementHead(actor) || isResearchManagementStaff(actor)) && !hidesAsParticipant && !reviewAccess?.hasReviewConflict && !reviewAccess?.isAssignedReviewer ? { reviewWorkflow: {
        completenessChecked: completenessCheckCompleted,
        submittedCount: reviewReadiness?.submittedCount ?? 0,
        assignmentCount: reviewReadiness?.activeAssignmentCount ?? 0,
        pendingCount: reviewReadiness?.pendingCount ?? 0,
        overdueCount: reviewReadiness?.overdueCount ?? 0,
        readyForSynthesis: reviewReadiness?.allReviewsSubmitted ?? false
      } } : {}),
      ...(canExposeEvaluationSummaryStatus && !hidesAsParticipant && !reviewAccess?.hasReviewConflict && !reviewAccess?.isAssignedReviewer ? { evaluationSummaryStatus: evaluationSummaryStatus ?? "" } : {})
    };
  }

  /** Bước hiện tại của tờ trình DECISION_PACKAGE đang mở (undefined nếu không có). */
  private async findDecisionApprovalStage(proposalId: string) {
    const stages = await pendingApprovalStages(this.prisma as never, "proposal", [proposalId]);
    return stages.get(proposalId)?.DECISION_PACKAGE?.stage ?? null;
  }

  private async findEvaluationSummaryStatus(proposalId: string) {
    const summary = await this.prisma.proposalEvaluationSummary.findFirst({ where: { proposalId }, select: { status: true } });
    return summary?.status ?? null;
  }

  private async findReviewReadiness(proposal: ResearchProposalRecord) {
    if (!["under_review", "ready_for_approval", "approved", "rejected"].includes(proposal.status)) return null;
    const submission = await this.findCurrentSubmissionEvent(proposal);
    if (!submission) return null;
    const [assignments, reviews] = await Promise.all([
      this.prisma.proposalReviewAssignment.findMany({ where: { proposalId: proposal.id }, include: { reviewer: true } }),
      this.prisma.proposalReview.findMany({ where: { proposalId: proposal.id, submissionEventId: submission.id } })
    ]);
    return summarizeReviewProgress(filterCurrentRoundAssignments(assignments, submission.id), reviews);
  }

  private canSecretaryEditSummary(actor: SafeUserContext | undefined, proposal: ResearchProposalRecord, participation?: ProposalParticipation) {
    return proposal.ownerId !== actor?.id && (participation?.roles.includes("TOPIC_SECRETARY") ?? false) && this.canMutateProposalFiles(actor, proposal, participation);
  }

  private canEditProposalDraft(actor: SafeUserContext | undefined, proposal: ResearchProposalRecord) {
    if (
      !actor || !isInternalResearcherEligible(actor) ||
      (proposal.status !== "draft" && proposal.status !== "supplement_requested") ||
      proposal.ownerId !== actor.id
    ) {
      return false;
    }

    // Đơn vị chủ trì do PI tự chọn từ danh mục nên không đòi PI thuộc đơn vị đó.
    return true;
  }

  private toManagementOfficerResponse(resolution?: ProposalManagementOfficerResolution, history: ProposalManagementOfficer[] = []) {
    if (!resolution) return { resolved: false, current: null, history: [] };
    const officer = resolution.officer;
    return {
      resolved: resolution.resolved,
      current: officer ? {
        id: officer.id,
        officerUserId: officer.officerUserId,
        officerDisplayName: officer.officer?.displayName ?? "",
        officerUsername: officer.officer?.username ?? "",
        status: officer.status,
        effectiveFrom: officer.effectiveFrom.toISOString(),
        effectiveUntil: officer.effectiveUntil?.toISOString() ?? "",
        reason: officer.reason ?? "",
        assignedById: officer.assignedById
      } : null,
      history: history.map((row) => ({
        id: row.id,
        officerUserId: row.officerUserId,
        officerDisplayName: row.officer?.displayName ?? "",
        officerUsername: row.officer?.username ?? "",
        status: row.status,
        effectiveFrom: row.effectiveFrom.toISOString(),
        effectiveUntil: row.effectiveUntil?.toISOString() ?? "",
        reason: row.reason ?? "",
        assignedById: row.assignedById,
        assignedByDisplayName: row.assignedBy?.displayName ?? ""
      }))
    };
  }

  private toAttachmentResponse(attachment: ProposalAttachmentRecord, options: { canMutate: boolean }) {
    return {
      id: attachment.id,
      proposalId: attachment.proposalId ?? attachment.relatedEntityId ?? "",
      relatedEntityType: attachment.relatedEntityType ?? "research_proposal",
      relatedEntityId: attachment.relatedEntityId ?? attachment.proposalId ?? "",
      filePurpose: attachment.filePurpose ?? attachment.requirementCode ?? "",
      requirementCode: attachment.requirementCode ?? attachment.filePurpose ?? "",
      documentType: attachment.documentType ?? attachment.filePurpose ?? "",
      version: attachment.version ?? 1,
      fileName: attachment.fileName ?? attachment.originalFileName ?? "",
      description: attachment.description ?? null,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      uploadedById: attachment.uploadedById,
      uploaderDisplayName: attachment.uploadedBy?.researcherProfile?.fullName || attachment.uploadedBy?.displayName || "",
      status: attachment.status,
      createdAt: attachment.createdAt.toISOString(),
      updatedAt: attachment.updatedAt.toISOString(),
      canEdit: options.canMutate,
      canDelete: options.canMutate
    };
  }

  private async listHistoryForProposal(proposalId: string) {
    const records = (await this.prisma.proposalSubmissionEvent.findMany({
      where: { proposalId },
      orderBy: { submittedAt: "asc" },
      include: {
        actor: {
          select: { displayName: true }
        }
      }
    })) as ProposalSubmissionEventRecord[];

    let submissionVersion = 0;
    return records.map((record) => {
      const snapshot = record.snapshot as { kind?: string } | null | undefined;
      const isSubmission = ["submitted", "resubmitted"].includes(record.toStatus) && !snapshot?.kind;
      return this.toHistoryResponse(record, isSubmission ? ++submissionVersion : undefined);
    });
  }

  private async findOpenSupplementRequest(proposalId: string) {
    return (await this.prisma.proposalSupplementRequest.findFirst({
      where: { proposalId, status: "open" },
      orderBy: { requestedAt: "desc" }
    })) as ProposalSupplementRequestRecord | null;
  }

  private async listSupplementRequestsForProposal(proposalId: string) {
    const records = (await this.prisma.proposalSupplementRequest.findMany({
      where: { proposalId },
      orderBy: { requestedAt: "asc" },
      include: {
        actor: {
          select: { displayName: true }
        }
      }
    })) as ProposalSupplementRequestRecord[];

    return records.map((record) => this.toSupplementRequestResponse(record));
  }

  private toSupplementRequestResponse(record: ProposalSupplementRequestRecord) {
    return {
      id: record.id,
      proposalId: record.proposalId,
      actorId: record.actorId,
      actorDisplayName: record.actor?.displayName ?? "",
      reason: record.reason,
      dueDate: record.dueDate.toISOString(),
      requestedAt: record.requestedAt.toISOString(),
      resolvedAt: record.resolvedAt?.toISOString() ?? "",
      status: record.status
    };
  }

  private toHistoryResponse(record: ProposalSubmissionEventRecord, submissionVersion?: number) {
    const reviewSubmission = (record.snapshot as { kind?: string } | null | undefined)?.kind === "review_submitted";
    return {
      id: record.id,
      proposalId: record.proposalId,
      actorId: reviewSubmission || (record.fromStatus === "under_review" && record.toStatus === "under_review") ? undefined : record.actorId,
      actorDisplayName: reviewSubmission || (record.fromStatus === "under_review" && record.toStatus === "under_review") ? "" : record.actor?.displayName ?? "",
      fromStatus: record.fromStatus,
      toStatus: record.toStatus,
      submittedAt: record.submittedAt.toISOString(),
      note: record.note ?? "",
      submissionVersion
    };
  }
}
