import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { AuditLogService } from "../auth/audit-log.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { notifyUsers } from "../notifications/notification-events.js";
import { readTransactionClockV1 } from "../permissions/authorization-v1.service.js";
import { recordParticipantWaiver } from "../proposal-evaluations/proposal-evaluation-support.js";
import {
  APPROVAL_STAGE_LABELS,
  APPROVAL_STATUS_LABELS,
  assertReadyForLeadership,
  canViewApproval,
  closeApprovalSubmission,
  openApprovalSubmission,
  readApprovalNote,
  type ApprovalKey
} from "../proposals-shared/approval-routing.js";
import { canFormCouncil, IRB_COUNCIL_STRUCTURE, readCouncilFormationConfig } from "../proposals-shared/council-formation.js";
import { formatAcademicTitleFromProfile, resolveDecisionNumber, vietnamYear } from "../proposals-shared/document-number.js";
import { isRelationshipActiveAt } from "../proposals-shared/proposal-participation.js";
import { ApprovedProjectsService, SKIP_CONTEXT } from "./approved-projects.service.js";
import { ethicsCapabilityError as capabilityError } from "./ethics-dossiers.service.js";
import { projectContextVersion } from "./project-capability-v1.js";

type IrbResearcherProfileSummary = {
  fullName?: string | null;
  militaryRank?: string | null;
  position?: string | null;
  profileType?: string | null;
  externalAffiliation?: string | null;
  academicRankCatalogItem?: { code?: string | null; name?: string | null } | null;
  academicDegreeCatalogItem?: { code?: string | null; name?: string | null } | null;
};

type IrbMemberRow = {
  id: string;
  userId: string;
  councilRole: string;
  invitationStatus: string;
  declineReason?: string | null;
  revokeReason?: string | null;
  invitedById: string;
  invitedAt: Date;
  respondedAt?: Date | null;
  revokedAt?: Date | null;
  councilEstablishedAt?: Date | null;
  user?: {
    displayName?: string | null;
    username?: string | null;
    unit?: string | null;
    status?: string | null;
    researcherProfile?: IrbResearcherProfileSummary | null;
  } | null;
  invitedBy?: { displayName?: string | null } | null;
};

type IrbCouncilRecord = {
  id: string;
  roundNumber: number;
  status: string;
  plannedMeetingDate?: Date | null;
  establishedAt?: Date | null;
  establishmentDecisionNumber?: string | null;
  members?: IrbMemberRow[];
};

type IrbProjectMemberRow = {
  userId?: string | null;
  name?: string | null;
  participationRole?: string | null;
  status?: string | null;
  effectiveFrom?: Date | null;
  effectiveUntil?: Date | null;
  user?: { displayName?: string | null } | null;
};

type IrbProjectRecord = {
  id: string;
  proposalId: string;
  title: string;
  code?: string | null;
  status: string;
  startDate?: Date | null;
  endDate?: Date | null;
  hostOrganizationUnitId: string;
  hostOrganizationUnit?: { name?: string | null } | null;
  proposal?: { code?: string | null } | null;
  ethicsDossier?: { status?: string | null; version?: number | null } | null;
  members?: IrbProjectMemberRow[];
  irbCouncils?: IrbCouncilRecord[];
  aggregateVersion?: number;
  relationshipVersion?: number;
  authorizationContextUpdatedAt?: Date | null;
};

export const IRB_COUNCIL_ROLES = ["council_chair", "council_secretary", "reviewer", "committee_member"] as const;
export type IrbCouncilRole = (typeof IRB_COUNCIL_ROLES)[number];

export const IRB_ROLE_LABELS: Record<IrbCouncilRole, string> = {
  council_chair: "Chủ tịch",
  council_secretary: "Thư ký",
  reviewer: "Phản biện",
  committee_member: "Ủy viên"
};

/** Ghế còn hiệu lực (đang mời hoặc đã nhận lời); hàng đã từ chối chỉ chờ thu hồi. */
export const IRB_SEAT_STATUSES = ["invited", "accepted"];
const councilKey = (projectId: string, councilId: string): ApprovalKey => ({
  kind: "IRB_COUNCIL",
  subjectType: "project",
  subjectId: projectId,
  subjectRef: councilId
});

export function currentIrbCouncil(project: IrbProjectRecord): IrbCouncilRecord | null {
  const list = [...(project.irbCouncils ?? [])].filter((item) => item.status !== "superseded");
  list.sort((a, b) => (b.roundNumber ?? 0) - (a.roundNumber ?? 0));
  return list[0] ?? null;
}

const liveRows = (council: IrbCouncilRecord | null): IrbMemberRow[] => (council?.members ?? []).filter((row) => row.invitationStatus !== "revoked");
const projectMember = (project: IrbProjectRecord, userId: string) => (project.members ?? []).some((member) => member.userId === userId && isRelationshipActiveAt(member, new Date()));

function memberDisplayName(row: IrbMemberRow) {
  return row.user?.researcherProfile?.fullName || row.user?.displayName || row.userId;
}

/** Danh sách điều kiện còn thiếu so với cơ cấu D-IRB-1 và tình trạng nhận lời. */
export function irbCouncilBlockers(rows: IrbMemberRow[], memberCount: number) {
  const structure = IRB_COUNCIL_STRUCTURE(memberCount);
  const blockers: string[] = [];
  for (const role of IRB_COUNCIL_ROLES) {
    const count = rows.filter((row) => row.councilRole === role).length;
    if (count !== structure[role]) blockers.push(`Cần ${structure[role]} ${IRB_ROLE_LABELS[role]} (hiện ${count}).`);
  }
  const invited = rows.filter((row) => row.invitationStatus === "invited");
  const declined = rows.filter((row) => row.invitationStatus === "declined");
  if (invited.length) blockers.push(`${invited.length} thành viên chưa chấp nhận lời mời (${invited.map(memberDisplayName).join(", ")}).`);
  if (declined.length) blockers.push(`${declined.length} thành viên đã từ chối (${declined.map(memberDisplayName).join(", ")}): thu hồi và mời người khác.`);
  return blockers;
}

/**
 * Story 22.2: Lập thành phần hội đồng IRB (bản nháp kèm ngày họp dự kiến), tìm ứng viên,
 * mời/thu hồi theo 4 vai trò và phản hồi lời mời có che dữ liệu hồ sơ y đức trước thành lập.
 */
@Injectable()
export class IrbCouncilService {
  constructor(private readonly prisma: PrismaService, private readonly projects: ApprovedProjectsService) {}

  async getCouncil(actor: SafeUserContext, projectId: string) {
    return this.view(this.prisma, actor, projectId);
  }

  private mutateProject<T>(
    actor: SafeUserContext,
    projectId: string,
    expected: unknown | typeof SKIP_CONTEXT,
    work: (tx: Prisma.TransactionClient, current: SafeUserContext, project: IrbProjectRecord) => Promise<T>
  ): Promise<T> {
    return this.projects.mutate(actor, projectId, expected, (tx, current, project) =>
      work(tx, current, project as IrbProjectRecord)
    );
  }

  /** Lưu bản nháp ngày họp dự kiến (cho phép lưu kể cả khi chưa mời ai hoặc chưa đủ người). */
  async saveDraft(actor: SafeUserContext, projectId: string, input: { plannedMeetingDate: Date | null; contextVersion?: unknown }) {
    return this.mutateProject(actor, projectId, input.contextVersion, async (tx, current, project) => {
      await this.assertFormation(tx, current, project, "irb-council.invite", "save-irb-council-draft");
      const existing = currentIrbCouncil(project);
      const council = await this.ensureDraftCouncil(tx, current, project);
      const now = await readTransactionClockV1(tx);
      await tx.irbCouncil.update({ where: { id: council.id }, data: { plannedMeetingDate: input.plannedMeetingDate ?? null } });
      await this.record(tx, current, project, now, {
        action: "irb-council.draft",
        fromStatus: existing?.status ?? undefined,
        toStatus: "draft",
        facts: {
          councilId: council.id,
          roundNumber: council.roundNumber,
          plannedMeetingDate: input.plannedMeetingDate ? input.plannedMeetingDate.toISOString().slice(0, 10) : null
        },
        audit: "save-irb-council-draft",
        targetId: council.id
      });
      return this.view(tx, current, project.id);
    });
  }

  /** Ứng viên: tài khoản active, có ResearcherProfile, không phải QT/SV, không thuộc đề tài, chưa giữ ghế vòng hiện tại, không tự mời mình. */
  async candidates(actor: SafeUserContext, projectId: string, query = "") {
    const { project, capability } = await this.projects.loadAuthorized(this.prisma, actor, projectId);
    const denial = capabilityError(capability, "irb-council.invite");
    if (denial) throw denial;
    const council = currentIrbCouncil(project);
    const taken: string[] = [
      ...(project.members ?? []).flatMap((member: IrbProjectMemberRow) => (member.userId && isRelationshipActiveAt(member, new Date()) ? [member.userId] : [])),
      ...liveRows(council).map((row) => row.userId),
      actor.id
    ];
    const q = query.trim().slice(0, 100);
    return this.prisma.user.findMany({
      where: {
        status: "active",
        systemRole: { notIn: ["SYSTEM_ADMIN", "STUDENT_USER"] },
        researcherProfile: { isNot: null },
        id: { notIn: taken },
        ...(q ? { OR: [{ displayName: { contains: q, mode: "insensitive" } }, { username: { contains: q, mode: "insensitive" } }] } : {})
      },
      select: { id: true, displayName: true, username: true, unit: true, systemRole: true },
      orderBy: { displayName: "asc" },
      take: 50
    });
  }

  async invite(actor: SafeUserContext, projectId: string, input: { userId: string; councilRole: IrbCouncilRole | string; contextVersion?: unknown }) {
    return this.mutateProject(actor, projectId, input.contextVersion, async (tx, current, project) => {
      const config = await this.assertFormation(tx, current, project, "irb-council.invite", "invite-irb-council-member");
      const role = input.councilRole as IrbCouncilRole;
      if (!IRB_COUNCIL_ROLES.includes(role)) throw new BadRequestException({ message: "Chọn vị trí trong hội đồng IRB." });
      const ineligible = (message: string) => new BadRequestException({ code: "COUNCIL_MEMBER_INELIGIBLE", message });
      if (input.userId === current.id) throw ineligible("Người lập hội đồng không tự mời chính mình.");
      const candidate = await tx.user.findUnique({
        where: { id: input.userId },
        select: { id: true, displayName: true, status: true, systemRole: true, researcherProfile: { select: { id: true } } }
      });
      if (!candidate || candidate.status !== "active" || candidate.systemRole === "SYSTEM_ADMIN" || candidate.systemRole === "STUDENT_USER" || !candidate.researcherProfile) {
        throw ineligible("Chỉ mời được tài khoản đang hoạt động có lý lịch khoa học (không gồm Quản trị hệ thống).");
      }
      if (projectMember(project, candidate.id)) {
        throw ineligible(`${candidate.displayName} đang tham gia đề tài nên không thể tham gia hội đồng IRB.`);
      }
      const council = await this.ensureDraftCouncil(tx, current, project);
      const rows = liveRows(council);
      if (rows.some((row) => row.userId === candidate.id)) {
        throw ineligible(`${candidate.displayName} đã giữ một vai trò trong hội đồng IRB.`);
      }
      if (rows.filter((row) => row.councilRole === role).length >= IRB_COUNCIL_STRUCTURE(config.memberCount)[role]) {
        throw new BadRequestException({ code: "COUNCIL_POSITION_FULL", message: `Vị trí ${IRB_ROLE_LABELS[role]} đã đủ người theo cơ cấu hội đồng IRB.` });
      }
      const now = await readTransactionClockV1(tx);
      const member = await tx.irbCouncilMember.create({
        data: {
          councilId: council.id,
          projectId: project.id,
          userId: candidate.id,
          councilRole: role,
          invitationStatus: "invited",
          invitedById: current.id,
          invitedAt: now
        }
      });
      const facts = { councilId: council.id, memberId: member.id, userId: candidate.id, councilRole: role };
      await this.record(tx, current, project, now, {
        action: "irb-council.invite",
        toStatus: "invited",
        facts,
        audit: "invite-irb-council-member",
        targetId: member.id,
        relationship: true
      });
      await notifyUsers(tx, {
        userIds: [candidate.id],
        exclude: [current.id],
        type: "irb-council.invited",
        title: "Lời mời tham gia hội đồng đạo đức (IRB)",
        body: `${project.title} — ${IRB_ROLE_LABELS[role]}`,
        link: `/projects/${project.id}/irb-council`,
        sourceType: "irb_council",
        sourceId: project.id,
        idempotencyKey: `irb-council-invite:${member.id}`
      });
      return this.view(tx, current, project.id);
    });
  }

  /** Thu hồi bắt buộc lý do; giữ lại bản ghi (`revoked`) làm lịch sử và giải phóng ghế. */
  async revoke(actor: SafeUserContext, projectId: string, memberId: string, input: { reason?: string | null; contextVersion?: unknown }) {
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (!reason) throw new BadRequestException({ code: "REVOKE_REASON_REQUIRED", message: "Nhập lý do thu hồi lời mời." });
    return this.mutateProject(actor, projectId, input.contextVersion, async (tx, current, project) => {
      await this.assertFormation(tx, current, project, "irb-council.revoke", "revoke-irb-council-member");
      const council = currentIrbCouncil(project);
      const row = liveRows(council).find((item) => item.id === memberId);
      if (!row) throw new NotFoundException({ message: "Không tìm thấy thành viên hội đồng IRB." });
      const now = await readTransactionClockV1(tx);
      await tx.irbCouncilMember.update({
        where: { id: row.id },
        data: { invitationStatus: "revoked", revokeReason: reason, revokedAt: now }
      });
      await this.record(tx, current, project, now, {
        action: "irb-council.revoke",
        fromStatus: row.invitationStatus,
        toStatus: "revoked",
        reason,
        facts: { councilId: council!.id, memberId: row.id, userId: row.userId, councilRole: row.councilRole },
        audit: "revoke-irb-council-member",
        targetId: row.id,
        relationship: true
      });
      return this.view(tx, current, project.id);
    });
  }

  /** Người được mời trả lời accept/decline (từ chối bắt buộc lý do); mỗi lời mời chỉ trả lời một lần. */
  async respond(actor: SafeUserContext, projectId: string, memberId: string, input: { decision: "accept" | "decline" | string; reason?: string | null }) {
    const accepting = input.decision === "accept";
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (!accepting && !reason) throw new BadRequestException({ code: "DECLINE_REASON_REQUIRED", message: "Nhập lý do từ chối lời mời." });
    return this.mutateProject(actor, projectId, SKIP_CONTEXT, async (tx, current, project) => {
      const council = currentIrbCouncil(project);
      const row = liveRows(council).find((item) => item.id === memberId && item.userId === current.id);
      if (!row) throw new NotFoundException({ message: "Không tìm thấy lời mời." });
      if (projectMember(project, current.id)) {
        throw new ForbiddenException({ code: "CONFLICT_DENIED", message: "Thành viên đề tài không thể nhận lời mời hội đồng IRB." });
      }
      if (row.invitationStatus !== "invited") {
        throw new BadRequestException({ code: "INVITATION_NOT_PENDING", message: "Lời mời đã được trả lời hoặc không còn hiệu lực." });
      }
      await this.authorize(tx, current, project.id, "irb-council.respond");
      const now = await readTransactionClockV1(tx);
      const invitationStatus = accepting ? "accepted" : "declined";
      const moved = await tx.irbCouncilMember.updateMany({
        where: { id: row.id, invitationStatus: "invited" },
        data: { invitationStatus, respondedAt: now, declineReason: accepting ? null : reason }
      });
      if (moved.count !== 1) {
        throw new BadRequestException({ code: "INVITATION_NOT_PENDING", message: "Lời mời đã được trả lời hoặc không còn hiệu lực." });
      }
      await this.record(tx, current, project, now, {
        action: `irb-council.${accepting ? "accept" : "decline"}`,
        fromStatus: "invited",
        toStatus: invitationStatus,
        reason: accepting ? null : reason,
        facts: { councilId: council!.id, memberId: row.id, councilRole: row.councilRole },
        audit: accepting ? "accept-irb-council-invitation" : "decline-irb-council-invitation",
        targetId: row.id
      });
      await notifyUsers(tx, {
        userIds: [row.invitedById],
        exclude: [current.id],
        type: `irb-council.${invitationStatus}`,
        title: accepting ? "Thành viên đã nhận lời hội đồng IRB" : "Thành viên từ chối lời mời hội đồng IRB",
        body: `${project.title} — ${IRB_ROLE_LABELS[row.councilRole as IrbCouncilRole] ?? row.councilRole}`,
        link: `/projects/${project.id}/irb-council`,
        sourceType: "irb_council",
        sourceId: project.id,
        idempotencyKey: `irb-council-${invitationStatus}:${row.id}`
      });
      return accepting ? this.view(tx, current, project.id) : { memberId: row.id, invitationStatus };
    });
  }

  /** Story 22.3: Lập tờ trình IRB_COUNCIL (4 bước) khi đủ cơ cấu và 100% thành viên còn hiệu lực đã nhận lời. */
  async submit(actor: SafeUserContext, projectId: string, input: { note?: string | null; contextVersion?: unknown }) {
    return this.mutateProject(actor, projectId, input.contextVersion, async (tx, current, project) => {
      await this.authorize(tx, current, project.id, "irb-council.submit");
      const council = currentIrbCouncil(project);
      const rows = liveRows(council);
      if (rows.some((row) => row.userId === current.id && IRB_SEAT_STATUSES.includes(row.invitationStatus))) {
        throw new ForbiddenException({
          code: "APPROVAL_CONFLICT",
          message: "Thành viên hội đồng không trình tờ trình của chính hội đồng mình."
        });
      }
      if (projectMember(project, current.id)) {
        await recordParticipantWaiver(tx, current, { entity: "approved-project", id: project.id }, "submit-irb-council");
      }
      if (council && council.status !== "draft") {
        throw new BadRequestException({
          code: "WORKFLOW_STATE_DENIED",
          message: "Hội đồng IRB không còn ở trạng thái bản nháp để trình thành lập."
        });
      }
      const config = await readCouncilFormationConfig(tx, "IRB");
      const blockers = irbCouncilBlockers(rows, config.memberCount);
      if (blockers.length || !council) {
        const notAcceptedRows = rows.filter((row) => row.invitationStatus !== "accepted");
        throw new BadRequestException({
          code: "COUNCIL_NOT_READY",
          message: `Chưa thể lập tờ trình hội đồng IRB: ${blockers.join(" ")}`,
          blockers,
          notAccepted: notAcceptedRows.map((row) => row.id),
          pendingMemberNames: notAcceptedRows.map(memberDisplayName)
        });
      }
      await tx.irbCouncil.update({ where: { id: council.id }, data: { status: "in_approval" } });
      const submission = await openApprovalSubmission(tx, current, councilKey(project.id, council.id), {
        title: `Hội đồng đạo đức (IRB): ${project.title}`,
        hostOrganizationUnitId: project.hostOrganizationUnitId,
        note: input.note
      });
      await this.record(tx, current, project, await readTransactionClockV1(tx), {
        action: "irb-council.submit",
        fromStatus: "draft",
        toStatus: "in_approval",
        facts: { councilId: council.id, approvalSubmissionId: submission.id, memberIds: rows.map((row) => row.id) },
        audit: "submit-irb-council",
        targetId: submission.id
      });
      return this.view(tx, current, project.id);
    });
  }

  /**
   * Story 22.3: GĐ hoặc PGĐ-KH ký thành lập hoặc trả lại/từ chối tờ trình IRB_COUNCIL ở bước LEADERSHIP.
   * Ký kiểm tra lại cơ cấu & tư cách thành viên trong transaction; trả lại/từ chối bắt buộc lý do và đưa hội đồng về draft giữ nguyên danh sách.
   */
  async decide(
    actor: SafeUserContext,
    projectId: string,
    decision: "approve" | "return" | "reject",
    input: { reason?: string | null; note?: string | null; decisionNumber?: string | null; contextVersion?: unknown }
  ) {
    return this.mutateProject(actor, projectId, input.contextVersion, async (tx, current, project) => {
      if (project.ethicsDossier?.status !== "submitted") {
        throw new BadRequestException({ code: "WORKFLOW_STATE_DENIED", message: "Hồ sơ y đức không ở trạng thái đã nộp." });
      }
      const council = currentIrbCouncil(project);
      const key = councilKey(project.id, council?.id ?? "");
      const pending = await assertReadyForLeadership(tx, current, key);
      if (!council || council.status !== "in_approval") {
        throw new BadRequestException({ code: "WORKFLOW_STATE_DENIED", message: "Hội đồng IRB không ở trạng thái chờ phê duyệt." });
      }
      if (projectMember(project, current.id)) {
        throw new ForbiddenException({ code: "CONFLICT_DENIED", message: "Người ký tham gia đề tài." });
      }
      await this.projects.assertNoEvaluationConflict(tx, current.id, project.proposalId);
      const rows = liveRows(council);
      if (rows.some((row) => row.userId === current.id)) {
        throw new ForbiddenException({ code: "APPROVAL_CONFLICT", message: "Người ký là thành viên hội đồng IRB." });
      }
      if (decision === "return" || decision === "reject") {
        const reason = readApprovalNote(input.reason ?? input.note, true)!;
        const now = await readTransactionClockV1(tx);
        await tx.irbCouncil.update({ where: { id: council.id }, data: { status: "draft" } });
        await closeApprovalSubmission(tx, current, key, decision === "return" ? "RETURNED" : "REJECTED", reason);
        await this.record(tx, current, project, now, {
          action: decision === "return" ? "irb-council.return" : "irb-council.reject",
          fromStatus: "in_approval",
          toStatus: "draft",
          reason,
          facts: { councilId: council.id, approvalSubmissionId: pending.id },
          audit: decision === "return" ? "return-irb-council" : "reject-irb-council",
          targetId: pending.id
        });
        const officer = await this.projects.currentOfficer(tx, project.id);
        await notifyUsers(tx, {
          userIds: [pending.submittedById, officer?.officerUserId],
          exclude: [current.id],
          type: decision === "return" ? "irb-council.returned" : "irb-council.rejected",
          title: decision === "return" ? "Tờ trình thành lập hội đồng IRB bị trả lại" : "Tờ trình thành lập hội đồng IRB không được phê duyệt",
          body: project.title,
          link: `/projects/${project.id}/irb-council`,
          sourceType: "irb_council",
          sourceId: project.id,
          idempotencyKey: `irb-council-${decision}:${pending.id}`
        });
        return this.view(tx, current, project.id);
      }

      const config = await readCouncilFormationConfig(tx, "IRB");
      const blockers = irbCouncilBlockers(rows, config.memberCount);
      if (blockers.length) {
        const notAcceptedRows = rows.filter((row) => row.invitationStatus !== "accepted");
        throw new BadRequestException({
          code: "COUNCIL_NOT_READY",
          message: `Không thể ký: ${blockers.join(" ")}`,
          blockers,
          notAccepted: notAcceptedRows.map((row) => row.id),
          pendingMemberNames: notAcceptedRows.map(memberDisplayName)
        });
      }
      const ineligible = rows.filter((row) => projectMember(project, row.userId) || row.user?.status !== "active");
      if (ineligible.length) {
        throw new BadRequestException({
          code: "COUNCIL_MEMBER_INELIGIBLE",
          message: "Có thành viên hội đồng không còn hợp lệ (thuộc đề tài hoặc tài khoản không hoạt động): trả lại để thu hồi và mời người khác.",
          memberIds: ineligible.map((row) => row.id)
        });
      }

      const now = await readTransactionClockV1(tx);
      const decisionNumber = await resolveDecisionNumber(tx, { requested: input.decisionNumber, year: vietnamYear(now) });
      await closeApprovalSubmission(tx, current, key, "APPROVED", input.note ?? input.reason);
      try {
        await tx.approvalSubmission.updateMany({ where: { id: pending.id }, data: { decisionNumber } });
      } catch (error) {
        if ((error as { code?: string })?.code === "P2002") {
          throw new ConflictException({ code: "DECISION_NUMBER_TAKEN", message: "Số quyết định đã được sử dụng cho văn bản khác." });
        }
        throw error;
      }
      await tx.irbCouncil.update({
        where: { id: council.id },
        data: { status: "established", establishedAt: now, establishmentDecisionNumber: decisionNumber }
      });
      await tx.irbCouncilMember.updateMany({
        where: { id: { in: rows.map((row) => row.id) }, councilEstablishedAt: null },
        data: { councilEstablishedAt: now }
      });
      await this.record(tx, current, project, now, {
        action: "irb-council.establish",
        fromStatus: "in_approval",
        toStatus: "established",
        facts: {
          councilId: council.id,
          approvalSubmissionId: pending.id,
          decisionNumber,
          memberIds: rows.map((row) => row.id),
          establishedAt: now.toISOString()
        },
        audit: "establish-irb-council",
        targetId: council.id,
        relationship: true
      });
      await notifyUsers(tx, {
        userIds: rows.map((row) => row.userId),
        exclude: [current.id],
        type: "irb-council.established",
        title: "Hội đồng đạo đức (IRB) đã được thành lập",
        body: project.title,
        link: `/projects/${project.id}/irb-council`,
        sourceType: "irb_council",
        sourceId: project.id,
        idempotencyKey: `irb-council-established:${pending.id}`
      });
      return this.view(tx, current, project.id);
    });
  }

  private async ensureDraftCouncil(tx: Prisma.TransactionClient, actor: SafeUserContext, project: IrbProjectRecord) {
    const existing = currentIrbCouncil(project);
    if (existing) {
      if (existing.status !== "draft") {
        throw new BadRequestException({ code: "WORKFLOW_STATE_DENIED", message: "Hội đồng IRB không còn ở trạng thái bản nháp." });
      }
      return existing;
    }
    const max = await tx.irbCouncil.aggregate({ where: { projectId: project.id }, _max: { roundNumber: true } });
    const roundNumber = (max?._max?.roundNumber ?? 0) + 1;
    return tx.irbCouncil.create({
      data: {
        projectId: project.id,
        roundNumber,
        dossierVersion: project.ethicsDossier?.version ?? 1,
        status: "draft",
        createdById: actor.id
      },
      include: { members: true }
    });
  }

  private async assertFormation(tx: Prisma.TransactionClient, actor: SafeUserContext, project: IrbProjectRecord, action: string, operation: string) {
    const config = await readCouncilFormationConfig(tx, "IRB");
    const officer = await this.projects.currentOfficer(tx, project.id);
    const decision = canFormCouncil(actor, config, project, officer?.officerUserId === actor.id);
    if (!decision.allowed) throw new ForbiddenException({ code: decision.code, message: decision.reason });
    await this.authorize(tx, actor, project.id, action);
    if (projectMember(project, actor.id)) await recordParticipantWaiver(tx, actor, { entity: "approved-project", id: project.id }, operation);
    return config;
  }

  private async authorize(tx: Prisma.TransactionClient, actor: SafeUserContext, projectId: string, action: string) {
    const { capability } = await this.projects.loadAuthorized(tx, actor, projectId, { irbCouncilSeat: true });
    const denial = capabilityError(capability, action);
    if (denial) throw denial;
  }

  private async record(
    tx: Prisma.TransactionClient,
    actor: SafeUserContext,
    project: IrbProjectRecord,
    now: Date,
    step: { action: string; fromStatus?: string; toStatus: string; reason?: string | null; facts: Prisma.InputJsonObject; audit: string; targetId: string; relationship?: boolean }
  ) {
    await tx.approvedProject.update({
      where: { id: project.id },
      data: {
        aggregateVersion: { increment: 1 },
        ...(step.relationship ? { relationshipVersion: { increment: 1 } } : {}),
        authorizationContextUpdatedAt: now
      }
    });
    await tx.projectHistory.create({
      data: {
        projectId: project.id,
        actorId: actor.id,
        action: step.action,
        fromStatus: step.fromStatus ?? null,
        toStatus: step.toStatus,
        reason: step.reason ?? null,
        afterFacts: step.facts
      }
    });
    await new AuditLogService(this.prisma).record({
      action: step.audit,
      result: "success",
      actorId: actor.id,
      targetEntity: "irb-council",
      targetEntityId: step.targetId,
      username: actor.username,
      reason: step.reason ?? undefined,
      afterFacts: { projectId: project.id, ...step.facts }
    }, tx);
  }

  /**
   * Người có `project.read` thấy đầy đủ thành phần/cơ cấu/blockers.
   * Người chỉ có ghế IRB (khi chưa ký thành lập) chỉ thấy tên đề tài, mã, `plannedMeetingDate` và ghế của chính mình.
   */
  private async view(tx: Prisma.TransactionClient, actor: SafeUserContext, projectId: string) {
    const { project, capability } = await this.projects.loadAuthorized(tx, actor, projectId, { irbCouncilSeat: true });
    const readsProject = capability.allowedActions.includes("project.read");
    const own = <T extends string | { action: string }>(list: readonly T[]): T[] => list.filter((item) => (typeof item === "string" ? item : item.action).startsWith("irb-council."));
    const config = await readCouncilFormationConfig(tx, "IRB");
    const council = currentIrbCouncil(project);
    const rows: IrbMemberRow[] = council?.members ?? [];
    const live = liveRows(council);
    const piMember = (project.members ?? []).find((member: IrbProjectMemberRow) => member.participationRole === "TOPIC_PI" && isRelationshipActiveAt(member, new Date()));
    const visibleMembers = readsProject
      ? rows
      : rows.filter((row) => row.userId === actor.id && IRB_SEAT_STATUSES.includes(row.invitationStatus));
    const acceptedEstablished =
      council?.status === "established" &&
      rows.some((row) => row.userId === actor.id && row.invitationStatus === "accepted");
    const latest = readsProject && council
      ? await tx.approvalSubmission.findFirst({
          where: { kind: "IRB_COUNCIL", subjectType: "project", subjectId: projectId, subjectRef: council.id, status: { not: "CANCELLED" } },
          orderBy: { createdAt: "desc" },
          include: {
            steps: {
              where: { action: "APPROVE", stage: "LEADERSHIP" },
              include: { actor: { select: { displayName: true, systemRole: true } } },
              orderBy: { createdAt: "desc" },
              take: 1
            }
          }
        })
      : null;
    const approvedMeta = readsProject && latest?.status === "APPROVED";

    return {
      contextVersion: projectContextVersion(project),
      projectId: project.id,
      projectTitle: project.title,
      projectCode: project.code ?? project.proposal?.code ?? null,
      projectStatus: readsProject ? project.status : null,
      startDate: readsProject ? (project.startDate?.toISOString?.() ?? null) : null,
      endDate: readsProject ? (project.endDate?.toISOString?.() ?? null) : null,
      piName: readsProject ? (piMember?.user?.displayName || piMember?.name || null) : null,
      hostOrganizationUnitName: readsProject ? (project.hostOrganizationUnit?.name ?? "") : null,
      ethicsDossierStatus: readsProject ? (project.ethicsDossier?.status ?? null) : null,
      ethicsDossierVersion: readsProject ? (project.ethicsDossier?.version ?? null) : null,
      readsProject,
      readsApproval: !!latest && canViewApproval(actor, latest),
      councilId: council?.id ?? null,
      roundNumber: council?.roundNumber ?? 1,
      status: council?.status ?? null,
      plannedMeetingDate: council?.plannedMeetingDate?.toISOString?.() ?? null,
      establishedAt: council?.establishedAt?.toISOString?.() ?? null,
      establishmentDecisionNumber: readsProject || acceptedEstablished ? (council?.establishmentDecisionNumber ?? null) : null,
      decidedAt: approvedMeta ? (latest.closedAt?.toISOString?.() ?? council?.establishedAt?.toISOString?.() ?? null) : null,
      decidedByName: approvedMeta ? (latest.steps?.[0]?.actor?.displayName ?? null) : null,
      decidedByRole: approvedMeta ? (latest.steps?.[0]?.actor?.systemRole ?? null) : null,
      approval: latest
        ? {
            id: latest.id,
            stage: latest.stage,
            stageLabel: APPROVAL_STAGE_LABELS[latest.stage as keyof typeof APPROVAL_STAGE_LABELS] ?? latest.stage,
            status: latest.status,
            statusLabel: APPROVAL_STATUS_LABELS[latest.status as keyof typeof APPROVAL_STATUS_LABELS] ?? latest.status,
            lastNote: latest.lastNote ?? null
          }
        : null,
      config: readsProject ? { memberCount: config.memberCount, structure: IRB_COUNCIL_STRUCTURE(config.memberCount) } : null,
      blockers: readsProject ? irbCouncilBlockers(live, config.memberCount) : [],
      members: visibleMembers.map((row) => {
        const profile = row.user?.researcherProfile;
        return {
          id: row.id,
          userId: row.userId,
          displayName: profile?.fullName || row.user?.displayName || "",
          username: row.user?.username ?? "",
          unit: profile?.profileType === "EXTERNAL" && profile.externalAffiliation ? profile.externalAffiliation : (row.user?.unit ?? ""),
          militaryRank: profile?.militaryRank ?? "",
          academicTitle: formatAcademicTitleFromProfile(profile),
          position: profile?.position ?? "",
          profileType: profile?.profileType ?? "INTERNAL",
          externalAffiliation: profile?.externalAffiliation ?? "",
          councilRole: row.councilRole,
          councilRoleLabel: IRB_ROLE_LABELS[row.councilRole as IrbCouncilRole] ?? row.councilRole,
          invitationStatus: row.invitationStatus,
          declineReason: row.declineReason ?? null,
          revokeReason: row.revokeReason ?? null,
          invitedById: row.invitedById,
          invitedByName: row.invitedBy?.displayName ?? "",
          invitedAt: row.invitedAt.toISOString(),
          respondedAt: row.respondedAt?.toISOString() ?? null,
          revokedAt: row.revokedAt?.toISOString() ?? null,
          councilEstablishedAt: row.councilEstablishedAt?.toISOString() ?? null
        };
      }),
      allowedActions: own(capability.allowedActions),
      blockedActions: own(capability.blockedActions)
    };
  }
}
