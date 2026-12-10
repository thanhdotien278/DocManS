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
import { allocateIrbCertificateNumber, formatAcademicTitleFromProfile, resolveDecisionNumber, vietnamYear } from "../proposals-shared/document-number.js";
import { isRelationshipActiveAt } from "../proposals-shared/proposal-participation.js";
import { ApprovedProjectsService, SKIP_CONTEXT } from "./approved-projects.service.js";
import { ETHICS_DOSSIER_SUBMITTED, ETHICS_DOSSIER_SUPPLEMENT, ethicsCapabilityError as capabilityError, isSupplementDeadlineInFuture, vietnamIsoDate } from "./ethics-dossiers.service.js";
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
    systemRole?: string | null;
    researcherProfile?: IrbResearcherProfileSummary | null;
  } | null;
  invitedBy?: { displayName?: string | null } | null;
};

type IrbReviewRow = {
  id: string;
  councilId: string;
  memberId: string;
  projectId: string;
  reviewerUserId: string;
  dossierVersion: number;
  recommendation?: string | null;
  comment: string;
  status: string;
  submittedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  reviewer?: { id: string; displayName?: string | null; username?: string | null } | null;
};

type IrbConclusionRow = {
  id: string;
  councilId: string;
  projectId: string;
  revision: number;
  dossierVersion: number;
  decision: string;
  riskLevel: string;
  researchSubjects: string;
  meetingDate: Date;
  summaryComment: string;
  conditionsOrRequirements?: string | null;
  supplementDeadline?: Date | null;
  returnReason?: string | null;
  status: string;
  createdById: string;
  finalizedById?: string | null;
  finalizedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  createdBy?: { id: string; displayName?: string | null } | null;
  finalizedBy?: { id: string; displayName?: string | null } | null;
};

type IrbCertificateRow = {
  id: string;
  certificateNumber: string;
  projectId: string;
  councilId: string;
  conclusionId: string;
  approvalSubmissionId?: string | null;
  dossierVersion: number;
  issuedById: string;
  issuedBy?: { id: string; displayName?: string | null; systemRole?: string | null } | null;
  signerTitle: string;
  issuedAt: Date;
  validFrom: Date;
  validUntil: Date;
  snapshot: Prisma.JsonValue;
};

type IrbCouncilRecord = {
  id: string;
  roundNumber: number;
  dossierVersion?: number;
  status: string;
  plannedMeetingDate?: Date | null;
  establishedAt?: Date | null;
  establishmentDecisionNumber?: string | null;
  createdById?: string;
  members?: IrbMemberRow[];
  reviews?: IrbReviewRow[];
  conclusions?: IrbConclusionRow[];
  certificates?: IrbCertificateRow[];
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
  proposalId: string | null;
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

export const IRB_REVIEW_ROLES = ["council_chair", "reviewer", "committee_member"] as const;
export type IrbReviewRole = (typeof IRB_REVIEW_ROLES)[number];

export const IRB_RECOMMENDATIONS = ["approved", "approved_with_conditions", "rejected"] as const;
export type IrbRecommendation = (typeof IRB_RECOMMENDATIONS)[number];

export const IRB_RECOMMENDATION_LABELS: Record<IrbRecommendation, string> = {
  approved: "Đồng ý thông qua",
  approved_with_conditions: "Thông qua với điều kiện chỉnh sửa",
  rejected: "Không thông qua"
};

export const IRB_RISK_LEVELS = ["minimal", "low", "moderate", "high"] as const;
export type IrbRiskLevel = (typeof IRB_RISK_LEVELS)[number];

export const IRB_RISK_LEVEL_LABELS: Record<IrbRiskLevel, string> = {
  minimal: "Tối thiểu",
  low: "Thấp",
  moderate: "Trung bình",
  high: "Cao"
};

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
const certificateKey = (projectId: string, conclusionId: string): ApprovalKey => ({
  kind: "IRB_CERTIFICATE",
  subjectType: "project",
  subjectId: projectId,
  subjectRef: conclusionId
});

export function currentIrbCouncil(project: IrbProjectRecord): IrbCouncilRecord | null {
  const list = [...(project.irbCouncils ?? [])].filter((item) => item.status !== "superseded");
  list.sort((a, b) => (b.roundNumber ?? 0) - (a.roundNumber ?? 0));
  return list[0] ?? null;
}

const liveRows = (council: IrbCouncilRecord | null): IrbMemberRow[] => (council?.members ?? []).filter((row) => row.invitationStatus !== "revoked");
const projectMember = (project: IrbProjectRecord, userId: string) => (project.members ?? []).some((member) => member.userId === userId && isRelationshipActiveAt(member, new Date()));
const isIneligibleMember = (project: IrbProjectRecord, row: IrbMemberRow) =>
  projectMember(project, row.userId) ||
  row.user?.status !== "active" ||
  row.user?.systemRole === "SYSTEM_ADMIN" ||
  row.user?.systemRole === "STUDENT_USER" ||
  !row.user?.researcherProfile;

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

/** Danh sách Phản biện đã nhận lời nhưng chưa gửi nhận xét (`status !== "submitted"`). */
export function missingIrbReviewers(council: IrbCouncilRecord | null, reviewsOverride?: Array<{ memberId: string; status: string }>) {
  if (!council) return [];
  const reviews = reviewsOverride ?? council.reviews ?? [];
  const submittedIds = new Set(reviews.filter((row) => row.status === "submitted").map((row) => row.memberId));
  return (council.members ?? []).filter(
    (row) => row.councilRole === "reviewer" && row.invitationStatus === "accepted" && !submittedIds.has(row.id)
  );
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

  /** Story 22.7: Ghế hội đồng IRB còn hiệu lực (đang mời hoặc đã nhận lời) thuộc vòng hiện hành của chính người xem. */
  async mySeats(actor: SafeUserContext) {
    const now = new Date();
    const rows = await this.prisma.irbCouncilMember.findMany({
      where: {
        userId: actor.id,
        invitationStatus: { in: IRB_SEAT_STATUSES },
        council: {
          status: { not: "superseded" },
          project: {
            members: {
              none: {
                userId: actor.id,
                status: "ACTIVE",
                effectiveFrom: { lte: now },
                OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }]
              }
            }
          }
        }
      },
      include: {
        council: {
          select: {
            id: true,
            roundNumber: true,
            status: true,
            plannedMeetingDate: true,
            establishedAt: true,
            project: {
              select: {
                id: true,
                code: true,
                title: true,
                status: true,
                ethicsDossier: { select: { status: true } }
              }
            },
            reviews: { where: { reviewerUserId: actor.id }, select: { status: true } },
            conclusions: { orderBy: { revision: "desc" }, select: { status: true, decision: true } },
            certificates: { take: 1, select: { id: true, certificateNumber: true } }
          }
        }
      },
      orderBy: { invitedAt: "desc" }
    });
    return rows.map((row) => {
      const conclusions = row.council.conclusions ?? [];
      const establishedAccepted = row.council.status === "established" && row.invitationStatus === "accepted";
      const reviewsLocked = establishedAccepted && conclusions.some((item) => item.status === "finalized");
      return {
        memberId: row.id,
        councilId: row.councilId,
        roundNumber: row.council.roundNumber,
        councilStatus: row.council.status,
        projectId: row.projectId,
        projectCode: row.council.project.code ?? null,
        projectTitle: row.council.project.title,
        projectStatus: establishedAccepted ? row.council.project.status : null,
        councilRole: row.councilRole,
        councilRoleLabel: IRB_ROLE_LABELS[row.councilRole as IrbCouncilRole] ?? row.councilRole,
        invitationStatus: row.invitationStatus,
        canRespond: row.invitationStatus === "invited" && row.council.status === "draft" && row.council.project.ethicsDossier?.status === "submitted",
        invitedAt: row.invitedAt.toISOString(),
        plannedMeetingDate: row.council.plannedMeetingDate?.toISOString() ?? null,
        establishedAt: (row.council.establishedAt ?? row.councilEstablishedAt)?.toISOString() ?? null,
        myReviewStatus: establishedAccepted ? (row.councilRole === "council_secretary" ? null : (row.council.reviews?.[0]?.status ?? "pending")) : null,
        latestConclusionStatus: establishedAccepted ? (conclusions[0]?.status ?? null) : null,
        reviewsLocked,
        hasCertificate: establishedAccepted && (row.council.certificates?.length ?? 0) > 0
      };
    });
  }

  private mutateProject<T>(
    actor: SafeUserContext,
    projectId: string,
    expected: unknown | typeof SKIP_CONTEXT,
    work: (tx: Prisma.TransactionClient, current: SafeUserContext, project: IrbProjectRecord) => Promise<T>,
    options?: { retrySerialization?: boolean }
  ): Promise<T> {
    return this.projects.mutate(
      actor,
      projectId,
      expected,
      (tx, current, project) => work(tx, current, project as IrbProjectRecord),
      options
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
      await this.projects.assertNoEvaluationConflict(tx, current.id, project.proposalId);
      const council = currentIrbCouncil(project);
      const rows = liveRows(council);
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
      const ineligible = rows.filter((row) => isIneligibleMember(project, row));
      if (ineligible.length) {
        throw new BadRequestException({
          code: "COUNCIL_MEMBER_INELIGIBLE",
          message: "Có thành viên hội đồng không còn hợp lệ (thuộc đề tài, thiếu lý lịch hoặc tài khoản không hoạt động): thu hồi và mời người khác.",
          memberIds: ineligible.map((row) => row.id)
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
      if (rows.some((row) => row.userId === current.id && IRB_SEAT_STATUSES.includes(row.invitationStatus))) {
        throw new ForbiddenException({ code: "APPROVAL_CONFLICT", message: "Người ký là thành viên hội đồng IRB." });
      }
      const officer = await this.projects.currentOfficer(tx, project.id);
      if (decision === "return" || decision === "reject") {
        const rawReason = input.reason?.trim() ? input.reason : input.note;
        const reason = readApprovalNote(rawReason, true)!;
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
        await notifyUsers(tx, {
          userIds: [officer?.officerUserId],
          exclude: [current.id, pending.submittedById],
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
      if (decision !== "approve") {
        throw new BadRequestException({ message: "Quyết định không hợp lệ." });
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
      const ineligible = rows.filter((row) => isIneligibleMember(project, row));
      if (ineligible.length) {
        throw new BadRequestException({
          code: "COUNCIL_MEMBER_INELIGIBLE",
          message: "Có thành viên hội đồng không còn hợp lệ (thuộc đề tài, thiếu lý lịch hoặc tài khoản không hoạt động): trả lại để thu hồi và mời người khác.",
          memberIds: ineligible.map((row) => row.id)
        });
      }

      const now = await readTransactionClockV1(tx);
      const decisionNumber = await resolveDecisionNumber(tx, { requested: input.decisionNumber, year: vietnamYear(now) });
      const rawNote = input.note?.trim() ? input.note : input.reason;
      await closeApprovalSubmission(tx, current, key, "APPROVED", rawNote);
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
        userIds: [...rows.map((row) => row.userId), officer?.officerUserId],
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
    }, { retrySerialization: true });
  }

  /** Story 22.4: Thành viên IRB (Chủ tịch, Phản biện, Ủy viên) lưu nháp nhận xét chuyên môn; Thư ký bị chặn 403. */
  async saveReviewDraft(
    actor: SafeUserContext,
    projectId: string,
    input: { recommendation?: IrbRecommendation | null; comment?: string }
  ) {
    return this.mutateProject(actor, projectId, SKIP_CONTEXT, async (tx, current, project) => {
      const { council, seat, existing } = await this.assertReviewWritable(tx, current, project);
      const comment = input.comment !== undefined ? input.comment : (existing?.comment ?? "");
      const recommendation = input.recommendation !== undefined ? input.recommendation : ((existing?.recommendation as IrbRecommendation | null | undefined) ?? null);
      const dossierVersion = council.dossierVersion ?? project.ethicsDossier?.version ?? 1;
      const saved = existing
        ? await tx.irbReview.update({
            where: { id: existing.id },
            data: { recommendation, comment, status: "draft" }
          })
        : await tx.irbReview.create({
            data: {
              councilId: council.id,
              memberId: seat.id,
              projectId: project.id,
              reviewerUserId: current.id,
              dossierVersion,
              recommendation,
              comment,
              status: "draft"
            }
          });
      const now = await readTransactionClockV1(tx);
      await this.bumpAndAudit(tx, current, project, now, {
        audit: "save-irb-review-draft",
        targetId: saved.id,
        facts: { councilId: council.id, reviewId: saved.id, memberId: seat.id, dossierVersion },
        skipBump: true
      });
      return this.view(tx, current, project.id);
    });
  }

  /** Story 22.4: Gửi nhận xét chuyên môn và khóa bất biến phiếu nhận xét (`submitted`). */
  async submitReview(
    actor: SafeUserContext,
    projectId: string,
    input: { recommendation?: IrbRecommendation | null; comment?: string }
  ) {
    return this.mutateProject(actor, projectId, SKIP_CONTEXT, async (tx, current, project) => {
      const { council, seat, existing } = await this.assertReviewWritable(tx, current, project);
      const comment = (input.comment !== undefined ? input.comment : (existing?.comment ?? "")).trim();
      const recommendation = (input.recommendation !== undefined ? input.recommendation : existing?.recommendation) as IrbRecommendation | null | undefined;
      if (!comment) {
        throw new BadRequestException({ code: "REVIEW_INCOMPLETE", message: "Nhập nội dung nhận xét chuyên môn trước khi gửi." });
      }
      if (!recommendation || !IRB_RECOMMENDATIONS.includes(recommendation)) {
        throw new BadRequestException({ code: "REVIEW_INCOMPLETE", message: "Chọn ý kiến đề nghị trước khi gửi nhận xét." });
      }
      const now = await readTransactionClockV1(tx);
      const dossierVersion = council.dossierVersion ?? project.ethicsDossier?.version ?? 1;
      const saved = existing
        ? await tx.irbReview.update({
            where: { id: existing.id },
            data: { recommendation, comment, status: "submitted", submittedAt: now }
          })
        : await tx.irbReview.create({
            data: {
              councilId: council.id,
              memberId: seat.id,
              projectId: project.id,
              reviewerUserId: current.id,
              dossierVersion,
              recommendation,
              comment,
              status: "submitted",
              submittedAt: now
            }
          });
      await this.record(tx, current, project, now, {
        action: "irb-council.review.submit",
        fromStatus: existing ? "draft" : undefined,
        toStatus: "submitted",
        facts: { councilId: council.id, reviewId: saved.id, memberId: seat.id, councilRole: seat.councilRole, recommendation },
        audit: "submit-irb-review",
        targetId: saved.id
      });
      const secretaries = liveRows(council)
        .filter((row) => row.councilRole === "council_secretary" && row.invitationStatus === "accepted")
        .map((row) => row.userId);
      await notifyUsers(tx, {
        userIds: secretaries,
        exclude: [current.id],
        type: "irb-council.review-submitted",
        title: "Thành viên hội đồng IRB đã gửi nhận xét",
        body: `${project.title} — ${memberDisplayName(seat)} (${IRB_ROLE_LABELS[seat.councilRole as IrbCouncilRole] ?? seat.councilRole})`,
        link: `/projects/${project.id}/irb-council`,
        sourceType: "irb_council",
        sourceId: project.id,
        idempotencyKey: `irb-review-submitted:${saved.id}`
      });
      return this.view(tx, current, project.id);
    });
  }

  /** Story 22.4: Thư ký IRB lưu nháp kết luận hội đồng. */
  async saveConclusionDraft(
    actor: SafeUserContext,
    projectId: string,
    input: {
      decision?: IrbRecommendation;
      riskLevel?: IrbRiskLevel;
      researchSubjects?: string;
      meetingDate?: Date | null;
      summaryComment?: string;
      conditionsOrRequirements?: string | null;
      supplementDeadline?: Date | null;
      contextVersion?: unknown;
    }
  ) {
    return this.mutateProject(actor, projectId, input.contextVersion, async (tx, current, project) => {
      const { council, latest } = await this.assertConclusionWritable(tx, current, project);
      const now = await readTransactionClockV1(tx);
      const decision = (input.decision ?? latest?.decision) as IrbRecommendation | undefined;
      if (!decision || !IRB_RECOMMENDATIONS.includes(decision)) {
        throw new BadRequestException({ code: "CONCLUSION_INCOMPLETE", message: "Chọn quyết định kết luận của hội đồng." });
      }
      const riskLevel = (input.riskLevel ?? latest?.riskLevel) as IrbRiskLevel | undefined;
      if (!riskLevel || !IRB_RISK_LEVELS.includes(riskLevel)) {
        throw new BadRequestException({ code: "CONCLUSION_INCOMPLETE", message: "Chọn mức độ rủi ro nghiên cứu." });
      }
      const meetingDate = input.meetingDate ?? latest?.meetingDate ?? council.plannedMeetingDate ?? null;
      if (!meetingDate) {
        throw new BadRequestException({ code: "CONCLUSION_INCOMPLETE", message: "Chọn ngày họp hội đồng IRB." });
      }
      const researchSubjects = input.researchSubjects !== undefined ? input.researchSubjects : (latest?.researchSubjects ?? "");
      const summaryComment = input.summaryComment !== undefined ? input.summaryComment : (latest?.summaryComment ?? "");
      const conditionsOrRequirements = input.conditionsOrRequirements !== undefined
        ? input.conditionsOrRequirements
        : (latest?.conditionsOrRequirements ?? null);
      const supplementDeadline = decision === "approved"
        ? null
        : (input.supplementDeadline !== undefined ? input.supplementDeadline : (latest?.supplementDeadline ?? null));
      if (supplementDeadline && new Date(supplementDeadline).getTime() <= now.getTime()) {
        throw new BadRequestException({ code: "DEADLINE_INVALID", message: "Hạn bổ sung phải ở tương lai." });
      }
      const dossierVersion = project.ethicsDossier?.version ?? council.dossierVersion ?? 1;
      const data = {
        dossierVersion,
        decision,
        riskLevel,
        researchSubjects,
        meetingDate,
        summaryComment,
        conditionsOrRequirements,
        supplementDeadline
      };
      const saved = latest && latest.status === "draft"
        ? await tx.irbConclusion.update({ where: { id: latest.id }, data })
        : await tx.irbConclusion.create({
            data: {
              councilId: council.id,
              projectId: project.id,
              revision: (latest?.revision ?? 0) + 1,
              ...data,
              status: "draft",
              createdById: current.id
            }
          });
      await this.bumpAndAudit(tx, current, project, now, {
        audit: "save-irb-conclusion-draft",
        targetId: saved.id,
        facts: { councilId: council.id, conclusionId: saved.id, revision: saved.revision, decision, riskLevel }
      });
      return this.view(tx, current, project.id);
    });
  }

  /** Story 22.4: Thư ký IRB chốt kết luận hội đồng (chặn nếu còn Phản biện chưa gửi nhận xét; khoá bất biến sau chốt). */
  async finalizeConclusion(
    actor: SafeUserContext,
    projectId: string,
    input: {
      decision?: IrbRecommendation;
      riskLevel?: IrbRiskLevel;
      researchSubjects?: string;
      meetingDate?: Date | null;
      summaryComment?: string;
      conditionsOrRequirements?: string | null;
      supplementDeadline?: Date | null;
      contextVersion?: unknown;
    }
  ) {
    return this.mutateProject(actor, projectId, input.contextVersion, async (tx, current, project) => {
      const { council, latest } = await this.assertConclusionWritable(tx, current, project);
      const reviews = await tx.irbReview.findMany({ where: { councilId: council.id } });
      const missing = missingIrbReviewers(council, reviews);
      if (missing.length > 0) {
        const missingNames = missing.map(memberDisplayName);
        throw new BadRequestException({
          code: "REVIEWERS_INCOMPLETE",
          message: `Chưa thể chốt kết luận: còn ${missingNames.length} Phản biện chưa gửi nhận xét (${missingNames.join(", ")}).`,
          missingReviewerIds: missing.map((row) => row.id),
          missingReviewerNames: missingNames
        });
      }
      const now = await readTransactionClockV1(tx);
      const decision = (input.decision ?? latest?.decision) as IrbRecommendation | undefined;
      if (!decision || !IRB_RECOMMENDATIONS.includes(decision)) {
        throw new BadRequestException({ code: "CONCLUSION_INCOMPLETE", message: "Chọn quyết định kết luận của hội đồng." });
      }
      const riskLevel = (input.riskLevel ?? latest?.riskLevel) as IrbRiskLevel | undefined;
      if (!riskLevel || !IRB_RISK_LEVELS.includes(riskLevel)) {
        throw new BadRequestException({ code: "CONCLUSION_INCOMPLETE", message: "Chọn mức độ rủi ro nghiên cứu." });
      }
      const meetingDate = input.meetingDate ?? latest?.meetingDate ?? council.plannedMeetingDate ?? null;
      if (!meetingDate) {
        throw new BadRequestException({ code: "CONCLUSION_INCOMPLETE", message: "Chọn ngày họp hội đồng IRB." });
      }
      const researchSubjects = (input.researchSubjects !== undefined ? input.researchSubjects : (latest?.researchSubjects ?? "")).trim();
      if (!researchSubjects) {
        throw new BadRequestException({ code: "CONCLUSION_INCOMPLETE", message: "Nhập thông tin đối tượng nghiên cứu." });
      }
      const summaryComment = (input.summaryComment !== undefined ? input.summaryComment : (latest?.summaryComment ?? "")).trim();
      if (!summaryComment) {
        throw new BadRequestException({ code: "CONCLUSION_INCOMPLETE", message: "Nhập ý kiến kết luận của hội đồng." });
      }
      const rawConditions = input.conditionsOrRequirements !== undefined
        ? input.conditionsOrRequirements
        : (decision === "approved" && latest?.decision !== "approved" ? null : (latest?.conditionsOrRequirements ?? null));
      const conditionsOrRequirements = rawConditions?.trim() || null;
      if (decision === "approved_with_conditions" && !conditionsOrRequirements) {
        throw new BadRequestException({
          code: "CONCLUSION_INCOMPLETE",
          message: "Nhập điều kiện hoặc yêu cầu chỉnh sửa khi kết luận thông qua có điều kiện."
        });
      }
      const supplementDeadline = decision === "approved"
        ? null
        : (input.supplementDeadline !== undefined ? input.supplementDeadline : (latest?.supplementDeadline ?? null));
      if (decision !== "approved" && (!supplementDeadline || !isSupplementDeadlineInFuture(new Date(supplementDeadline), now))) {
        throw new BadRequestException({
          code: "DEADLINE_INVALID",
          message: "Nhập hạn bổ sung ở tương lai cho kết luận cần chỉnh sửa hoặc không thông qua."
        });
      }
      if ((decision === "approved_with_conditions" || decision === "rejected") && !["preparing", "executing", "paused"].includes(project.status)) {
        throw new BadRequestException({
          code: "WORKFLOW_STATE_DENIED",
          message: "Trạng thái đề tài hiện không cho phép mở bổ sung hồ sơ đạo đức."
        });
      }
      const dossierVersion = project.ethicsDossier?.version ?? council.dossierVersion ?? 1;
      const data = {
        dossierVersion,
        decision,
        riskLevel,
        researchSubjects,
        meetingDate,
        summaryComment,
        conditionsOrRequirements,
        supplementDeadline,
        status: "finalized",
        finalizedById: current.id,
        finalizedAt: now
      };
      const finalized = latest && latest.status === "draft"
        ? await tx.irbConclusion.update({ where: { id: latest.id }, data })
        : await tx.irbConclusion.create({
            data: {
              councilId: council.id,
              projectId: project.id,
              revision: (latest?.revision ?? 0) + 1,
              ...data,
              createdById: current.id
            }
          });
      await this.record(tx, current, project, now, {
        action: "irb-council.conclude",
        fromStatus: latest ? "draft" : undefined,
        toStatus: "finalized",
        facts: {
          councilId: council.id,
          conclusionId: finalized.id,
          revision: finalized.revision,
          decision,
          riskLevel,
          meetingDate: new Date(meetingDate).toISOString().slice(0, 10)
        },
        audit: "finalize-irb-conclusion",
        targetId: finalized.id
      });
      if (decision === "approved_with_conditions" || decision === "rejected") {
        await this.openSupplementFromConclusion(tx, current, project, finalized, now, conditionsOrRequirements || summaryComment, supplementDeadline!);
      }
      const officer = await this.projects.currentOfficer(tx, project.id);
      const managers = await tx.user.findMany({
        where: { systemRole: { in: ["RESEARCH_MANAGEMENT_HEAD", "RESEARCH_BOARD_HEAD"] }, status: "active" },
        select: { id: true }
      });
      const acceptedMembers = liveRows(council).filter((row) => row.invitationStatus === "accepted").map((row) => row.userId);
      await notifyUsers(tx, {
        userIds: [officer?.officerUserId, council.createdById, ...managers.map((m) => m.id), ...acceptedMembers],
        exclude: [current.id],
        type: "irb-council.concluded",
        title: "Hội đồng IRB đã chốt kết luận thẩm định đạo đức",
        body: `${project.title} — ${IRB_RECOMMENDATION_LABELS[decision]}`,
        link: `/projects/${project.id}/irb-council`,
        sourceType: "irb_council",
        sourceId: project.id,
        idempotencyKey: `irb-council-concluded:${finalized.id}`
      });
      return this.view(tx, current, project.id);
    });
  }

  /** Story 22.5: TP, TB hoặc CV phụ trách lập tờ trình IRB_CERTIFICATE 4 bước cho kết luận approved đã chốt. */
  async submitCertificate(
    actor: SafeUserContext,
    projectId: string,
    input: { note?: string | null; contextVersion?: unknown }
  ) {
    return this.mutateProject(actor, projectId, input.contextVersion, async (tx, current, project) => {
      await this.authorize(tx, current, project.id, "irb-council.submit-certificate");
      await this.projects.assertNoEvaluationConflict(tx, current.id, project.proposalId);
      const council = currentIrbCouncil(project);
      if (projectMember(project, current.id)) {
        await recordParticipantWaiver(tx, current, { entity: "approved-project", id: project.id }, "submit-irb-certificate");
      }
      const conclusions = [...(council?.conclusions ?? [])].sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0));
      const latestConclusion = conclusions[0] ?? null;
      if (
        !council ||
        council.status !== "established" ||
        !latestConclusion ||
        latestConclusion.status !== "finalized" ||
        latestConclusion.decision !== "approved" ||
        (council.certificates ?? []).length > 0
      ) {
        throw new BadRequestException({
          code: "WORKFLOW_STATE_DENIED",
          message: "Cần có kết luận IRB chấp thuận đã chốt và chưa cấp Giấy chứng nhận để trình ký."
        });
      }
      const now = await readTransactionClockV1(tx);
      if (!project.endDate) {
        throw new BadRequestException({
          code: "CERTIFICATE_VALID_UNTIL_REQUIRED",
          message: "Đề tài chưa có ngày kết thúc; cần xác định hạn hiệu lực trước khi trình cấp Giấy chứng nhận đạo đức."
        });
      }
      if (project.endDate.toISOString().slice(0, 10) < vietnamIsoDate(now)) {
        throw new BadRequestException({
          code: "CERTIFICATE_VALID_UNTIL_INVALID",
          message: "Ngày kết thúc đề tài đã qua; cần gia hạn hoặc cập nhật hạn hiệu lực trước khi trình/ký cấp Giấy chứng nhận đạo đức."
        });
      }
      const submission = await openApprovalSubmission(tx, current, certificateKey(project.id, latestConclusion.id), {
        title: `Giấy chứng nhận đạo đức (IRB): ${project.title}`,
        hostOrganizationUnitId: project.hostOrganizationUnitId,
        note: input.note
      });
      await this.record(tx, current, project, now, {
        action: "irb-certificate.submit",
        fromStatus: "finalized",
        toStatus: "in_approval",
        facts: {
          councilId: council.id,
          conclusionId: latestConclusion.id,
          revision: latestConclusion.revision,
          approvalSubmissionId: submission.id
        },
        audit: "submit-irb-certificate",
        targetId: submission.id
      });
      return this.view(tx, current, project.id);
    });
  }

  /**
   * Story 22.5: GĐ hoặc PGĐ-KH ký cấp Giấy chứng nhận đạo đức IRB (cấp số nguyên tử không trùng)
   * hoặc trả lại kèm lý do bắt buộc (tạo kết luận nháp revision + 1 cho Thư ký sửa).
   */
  async decideCertificate(
    actor: SafeUserContext,
    projectId: string,
    decision: "approve" | "return",
    input: { reason?: string | null; note?: string | null; contextVersion?: unknown }
  ) {
    return this.mutateProject(
      actor,
      projectId,
      input.contextVersion,
      async (tx, current, project) => {
        const council = currentIrbCouncil(project);
        const conclusions = [...(council?.conclusions ?? [])].sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0));
        const latestConclusion = conclusions[0] ?? null;
        const key = certificateKey(project.id, latestConclusion?.id ?? "");
        const pending = await assertReadyForLeadership(tx, current, key);
        if (
          !council ||
          council.status !== "established" ||
          !latestConclusion ||
          latestConclusion.status !== "finalized" ||
          latestConclusion.decision !== "approved" ||
          (council.certificates ?? []).length > 0
        ) {
          throw new BadRequestException({
            code: "WORKFLOW_STATE_DENIED",
            message: "Kết luận IRB không ở trạng thái sẵn sàng cấp Giấy chứng nhận."
          });
        }
        if (projectMember(project, current.id)) {
          throw new ForbiddenException({ code: "CONFLICT_DENIED", message: "Người ký tham gia đề tài." });
        }
        await this.projects.assertNoEvaluationConflict(tx, current.id, project.proposalId);
        const rows = liveRows(council);
        if (rows.some((row) => row.userId === current.id)) {
          throw new ForbiddenException({ code: "APPROVAL_CONFLICT", message: "Người ký là thành viên hội đồng IRB." });
        }
        if (decision === "return") {
          const reason = readApprovalNote(input.reason ?? input.note, true)!;
          await closeApprovalSubmission(tx, current, key, "RETURNED", reason);
          await new AuditLogService(this.prisma).record(
            {
              action: "return-irb-certificate",
              result: "success",
              actorId: current.id,
              targetEntity: "irb-council",
              targetEntityId: pending.id,
              username: current.username,
              reason,
              afterFacts: {
                projectId: project.id,
                councilId: council.id,
                conclusionId: latestConclusion.id,
                approvalSubmissionId: pending.id
              }
            },
            tx
          );
          return this.view(tx, current, project.id);
        }

        const now = await readTransactionClockV1(tx);
        if (!project.endDate) {
          throw new BadRequestException({
            code: "CERTIFICATE_VALID_UNTIL_REQUIRED",
            message: "Đề tài chưa có ngày kết thúc; cần xác định hạn hiệu lực trước khi ký cấp Giấy chứng nhận đạo đức."
          });
        }
        if (project.endDate.toISOString().slice(0, 10) < vietnamIsoDate(now)) {
          throw new BadRequestException({
            code: "CERTIFICATE_VALID_UNTIL_INVALID",
            message: "Ngày kết thúc đề tài đã qua; cần gia hạn hoặc cập nhật hạn hiệu lực trước khi trình/ký cấp Giấy chứng nhận đạo đức."
          });
        }

        const certificateNumber = await allocateIrbCertificateNumber(tx, vietnamYear(now));
        const signerTitle = current.systemRole === "SCIENCE_DEPUTY_DIRECTOR" ? "Phó Giám đốc phụ trách Khoa học" : "Giám đốc";
        await closeApprovalSubmission(tx, current, key, "APPROVED", input.note ?? input.reason);
        try {
          await tx.approvalSubmission.updateMany({ where: { id: pending.id }, data: { decisionNumber: certificateNumber } });
        } catch (error) {
          if ((error as { code?: string })?.code === "P2002") {
            throw new ConflictException({ code: "IRB_CERTIFICATE_NUMBER_TAKEN", message: "Số Giấy chứng nhận đạo đức đã được sử dụng." });
          }
          throw error;
        }

        const piMember = (project.members ?? []).find(
          (member: IrbProjectMemberRow) => member.participationRole === "TOPIC_PI" && isRelationshipActiveAt(member, now)
        );
        const snapshot = {
          certificateNumber,
          projectTitle: project.title,
          projectCode: project.code ?? project.proposal?.code ?? null,
          piName: piMember?.user?.displayName || piMember?.name || null,
          hostOrganizationUnitName: project.hostOrganizationUnit?.name ?? "",
          establishmentDecisionNumber: council.establishmentDecisionNumber ?? null,
          dossierVersion: latestConclusion.dossierVersion,
          conclusionRevision: latestConclusion.revision,
          decision: latestConclusion.decision,
          decisionLabel: IRB_RECOMMENDATION_LABELS[latestConclusion.decision as IrbRecommendation] ?? latestConclusion.decision,
          riskLevel: latestConclusion.riskLevel,
          riskLevelLabel: IRB_RISK_LEVEL_LABELS[latestConclusion.riskLevel as IrbRiskLevel] ?? latestConclusion.riskLevel,
          researchSubjects: latestConclusion.researchSubjects,
          meetingDate: latestConclusion.meetingDate.toISOString().slice(0, 10),
          summaryComment: latestConclusion.summaryComment,
          conditionsOrRequirements: latestConclusion.conditionsOrRequirements ?? null,
          issuedByName: current.displayName,
          issuedByRole: current.systemRole,
          signerTitle,
          issuedAt: now.toISOString(),
          validFrom: now.toISOString(),
          validUntil: project.endDate.toISOString()
        };

        let certificate: { id: string };
        try {
          certificate = await tx.irbCertificate.create({
            data: {
              certificateNumber,
              projectId: project.id,
              councilId: council.id,
              conclusionId: latestConclusion.id,
              approvalSubmissionId: pending.id,
              dossierVersion: latestConclusion.dossierVersion,
              issuedById: current.id,
              signerTitle,
              issuedAt: now,
              validFrom: now,
              validUntil: project.endDate,
              snapshot
            }
          });
        } catch (error) {
          if ((error as { code?: string })?.code === "P2002") {
            throw new ConflictException({ code: "IRB_CERTIFICATE_NUMBER_TAKEN", message: "Số Giấy chứng nhận đạo đức đã được sử dụng." });
          }
          throw error;
        }

        await this.record(tx, current, project, now, {
          action: "irb-certificate.issue",
          fromStatus: "in_approval",
          toStatus: "issued",
          facts: {
            councilId: council.id,
            conclusionId: latestConclusion.id,
            certificateId: certificate.id,
            certificateNumber,
            approvalSubmissionId: pending.id,
            validFrom: now.toISOString(),
            validUntil: project.endDate.toISOString()
          },
          audit: "issue-irb-certificate",
          targetId: certificate.id
        });

        const officer = await this.projects.currentOfficer(tx, project.id);
        const secretaries = rows
          .filter((row) => row.councilRole === "council_secretary" && row.invitationStatus === "accepted")
          .map((row) => row.userId);
        await notifyUsers(tx, {
          userIds: [piMember?.userId, ...secretaries, officer?.officerUserId, pending.submittedById],
          exclude: [current.id],
          type: "irb-certificate.issued",
          title: "Đã cấp Giấy chứng nhận đạo đức (IRB)",
          body: `${project.title} — Số ${certificateNumber}`,
          link: `/projects/${project.id}/irb-council`,
          sourceType: "irb_certificate",
          sourceId: project.id,
          idempotencyKey: `irb-certificate-issued:${certificate.id}`
        });

        return this.view(tx, current, project.id);
      },
      { retrySerialization: true }
    );
  }

  private async assertReviewWritable(tx: Prisma.TransactionClient, current: SafeUserContext, project: IrbProjectRecord) {
    const { capability } = await this.projects.loadAuthorized(tx, current, project.id, { irbCouncilSeat: true });
    const denial = capabilityError(capability, "irb-council.review");
    if (denial instanceof ForbiddenException) throw denial;
    const council = currentIrbCouncil(project);
    const seat = liveRows(council).find((row) => row.userId === current.id && row.invitationStatus === "accepted");
    if (!council || council.status !== "established" || !seat) {
      throw new BadRequestException({ code: "WORKFLOW_STATE_DENIED", message: "Hội đồng IRB chưa được thành lập để gửi nhận xét." });
    }
    const existing = await tx.irbReview.findUnique({ where: { councilId_memberId: { councilId: council.id, memberId: seat.id } } });
    if (existing?.status === "submitted") {
      throw new BadRequestException({ code: "REVIEW_IMMUTABLE", message: "Phiếu nhận xét đã gửi không thể chỉnh sửa." });
    }
    if ((council.conclusions ?? []).some((item) => item.status === "finalized")) {
      throw new BadRequestException({
        code: "WORKFLOW_STATE_DENIED",
        message: "Hội đồng IRB đã chốt kết luận nên không còn cho phép lưu hoặc gửi nhận xét."
      });
    }
    if (denial) throw denial;
    return { council, seat, existing };
  }

  private async assertConclusionWritable(tx: Prisma.TransactionClient, current: SafeUserContext, project: IrbProjectRecord) {
    const { capability } = await this.projects.loadAuthorized(tx, current, project.id, { irbCouncilSeat: true });
    const denial = capabilityError(capability, "irb-council.conclude");
    if (denial instanceof ForbiddenException) throw denial;
    const council = currentIrbCouncil(project);
    if (!council || council.status !== "established") {
      throw new BadRequestException({ code: "WORKFLOW_STATE_DENIED", message: "Hội đồng IRB chưa được thành lập để lập kết luận." });
    }
    const latest = [...(council.conclusions ?? [])].sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0))[0] ?? null;
    if (latest?.status === "finalized") {
      throw new BadRequestException({ code: "CONCLUSION_IMMUTABLE", message: "Kết luận hội đồng IRB đã chốt không thể chỉnh sửa." });
    }
    if (denial) throw denial;
    return { council, latest };
  }

  /** Story 22.6: Tự động mở yêu cầu bổ sung hồ sơ y đức và reset cam kết khi kết luận IRB là có điều kiện hoặc không thông qua. */
  private async openSupplementFromConclusion(
    tx: Prisma.TransactionClient,
    actor: SafeUserContext,
    project: IrbProjectRecord,
    conclusion: { id: string; decision: string; dossierVersion: number },
    now: Date,
    reason: string,
    deadline: Date
  ) {
    const dossier = await tx.ethicsDossier.findUnique({ where: { projectId: project.id } });
    if (!dossier) return;
    const nextSections = { ...(dossier.sections as Record<string, unknown>), commitment: false };
    await tx.ethicsDossierSupplementRequest.create({
      data: {
        dossierId: dossier.id,
        projectId: project.id,
        version: dossier.version,
        source: conclusion.decision === "approved_with_conditions" ? "irb_conditional" : "irb_rejected",
        conclusionId: conclusion.id,
        requestedById: actor.id,
        reason,
        deadline
      }
    });
    await tx.ethicsDossier.update({
      where: { id: dossier.id },
      data: { status: ETHICS_DOSSIER_SUPPLEMENT, supplementDeadline: deadline, sections: nextSections }
    });
    const facts = {
      dossierId: dossier.id,
      status: ETHICS_DOSSIER_SUPPLEMENT,
      version: dossier.version,
      conclusionId: conclusion.id,
      decision: conclusion.decision,
      deadline: deadline.toISOString()
    };
    await tx.projectHistory.create({
      data: {
        projectId: project.id,
        actorId: actor.id,
        action: "ethics-dossier.request-supplement",
        fromStatus: dossier.status === ETHICS_DOSSIER_SUBMITTED ? ETHICS_DOSSIER_SUBMITTED : dossier.status,
        toStatus: ETHICS_DOSSIER_SUPPLEMENT,
        reason,
        afterFacts: facts
      }
    });
    await new AuditLogService(this.prisma).record({
      action: "request-ethics-dossier-supplement",
      result: "success",
      actorId: actor.id,
      targetEntity: "ethics-dossier",
      targetEntityId: dossier.id,
      username: actor.username,
      reason,
      beforeFacts: { status: dossier.status, version: dossier.version },
      afterFacts: facts
    }, tx);
    const activePi = (project.members ?? []).find((member) => member.participationRole === "TOPIC_PI" && member.userId && isRelationshipActiveAt(member, now))?.userId ?? dossier.applicantUserId;
    await notifyUsers(tx, {
      userIds: [activePi],
      exclude: [actor.id],
      type: "ethics-dossier.supplement-requested",
      title: conclusion.decision === "rejected" ? "Hồ sơ đạo đức cần bổ sung lại (IRB Không thông qua)" : "Hồ sơ đạo đức cần chỉnh sửa theo kết luận IRB",
      body: project.title,
      link: `/projects/${project.id}/ethics-dossier`,
      sourceType: "ethics_dossier",
      sourceId: dossier.id,
      idempotencyKey: `ethics-dossier-irb-supplement:${conclusion.id}`
    });
  }

  private async bumpAndAudit(
    tx: Prisma.TransactionClient,
    actor: SafeUserContext,
    project: IrbProjectRecord,
    now: Date,
    step: { audit: string; targetId: string; facts: Prisma.InputJsonObject; skipBump?: boolean }
  ) {
    if (!step.skipBump) {
      await tx.approvedProject.update({
        where: { id: project.id },
        data: { aggregateVersion: { increment: 1 }, authorizationContextUpdatedAt: now }
      });
    }
    await new AuditLogService(this.prisma).record({
      action: step.audit,
      result: "success",
      actorId: actor.id,
      targetEntity: "irb-council",
      targetEntityId: step.targetId,
      username: actor.username,
      afterFacts: { projectId: project.id, ...step.facts }
    }, tx);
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
   * Sau khi thành lập, thành viên `accepted` thấy thành phần chính thức, hồ sơ tóm tắt, tiến độ nhận xét và kết luận đã chốt.
   */
  private async view(tx: Prisma.TransactionClient, actor: SafeUserContext, projectId: string) {
    const { project, capability } = await this.projects.loadAuthorized(tx, actor, projectId, { irbCouncilSeat: true });
    const readsProject = capability.allowedActions.includes("project.read");
    const readsEthicsDossier = capability.allowedActions.includes("ethics-dossier.read");
    const own = <T extends string | { action: string }>(list: readonly T[]): T[] => list.filter((item) => (typeof item === "string" ? item : item.action).startsWith("irb-council."));
    const config = await readCouncilFormationConfig(tx, "IRB");
    const council = currentIrbCouncil(project);
    const rows: IrbMemberRow[] = council?.members ?? [];
    const live = liveRows(council);
    const piMember = (project.members ?? []).find((member: IrbProjectMemberRow) => member.participationRole === "TOPIC_PI" && isRelationshipActiveAt(member, new Date()));
    const acceptedEstablished =
      council?.status === "established" &&
      !projectMember(project, actor.id) &&
      rows.some((row) => row.userId === actor.id && row.invitationStatus === "accepted");
    const readsReviewEvidence = acceptedEstablished || readsEthicsDossier;
    const visibleMembers = readsProject
      ? rows
      : acceptedEstablished
        ? rows.filter((row) => row.invitationStatus === "accepted")
        : rows.filter((row) => row.userId === actor.id && IRB_SEAT_STATUSES.includes(row.invitationStatus));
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
    const councilConclusionIds = (council?.conclusions ?? []).map((item) => item.id);
    const latestCertificateApproval = readsProject && council && councilConclusionIds.length
      ? await tx.approvalSubmission.findFirst({
          where: { kind: "IRB_CERTIFICATE", subjectType: "project", subjectId: projectId, subjectRef: { in: councilConclusionIds }, status: { not: "CANCELLED" } },
          orderBy: { createdAt: "desc" }
        })
      : null;
    const canViewCertificateApproval = Boolean(latestCertificateApproval && canViewApproval(actor, latestCertificateApproval));
    const supersededCouncils = readsProject
      ? await tx.irbCouncil.findMany({
          where: { projectId, status: "superseded" },
          orderBy: { roundNumber: "desc" },
          include: {
            conclusions: { where: { status: "finalized" }, orderBy: { revision: "desc" }, take: 1 }
          }
        })
      : [];
    const previousRounds = supersededCouncils.map((item) => {
      const last = item.conclusions?.[0] ?? null;
      return {
        councilId: item.id,
        roundNumber: item.roundNumber,
        dossierVersion: item.dossierVersion,
        establishmentDecisionNumber: item.establishmentDecisionNumber ?? null,
        establishedAt: item.establishedAt?.toISOString?.() ?? null,
        decision: readsReviewEvidence ? (last?.decision ?? null) : null,
        decisionLabel: readsReviewEvidence && last?.decision ? (IRB_RECOMMENDATION_LABELS[last.decision as IrbRecommendation] ?? last.decision) : null,
        summaryComment: readsReviewEvidence ? (last?.summaryComment ?? null) : null,
        finalizedAt: last?.finalizedAt?.toISOString?.() ?? null
      };
    });
    const approvedMeta = readsProject && latest?.status === "APPROVED";

    const establishedEvidence = council?.status === "established" && readsReviewEvidence;
    const dossierDetail = council?.status === "established" && readsEthicsDossier
      ? await tx.ethicsDossier.findUnique({
          where: { projectId },
          include: { applicant: { select: { displayName: true } } }
        })
      : null;
    const dossierFileCount = dossierDetail
      ? await tx.fileRecord.count({
          where: { relatedEntityType: "ethics_dossier", relatedEntityId: dossierDetail.id, status: "active", deletedAt: null }
        })
      : 0;
    const dossierSections = (dossierDetail?.sections ?? {}) as {
      subjects?: { types?: string[]; sampleSize?: number | null; description?: string };
      consent?: { mode?: string };
    };
    const ethicsDossierSummary = dossierDetail
      ? {
          id: dossierDetail.id,
          version: dossierDetail.version,
          status: dossierDetail.status,
          submittedAt: dossierDetail.submittedAt?.toISOString?.() ?? null,
          applicantName: dossierDetail.applicant?.displayName ?? null,
          subjectTypes: Array.isArray(dossierSections.subjects?.types) ? dossierSections.subjects!.types! : [],
          sampleSize: dossierSections.subjects?.sampleSize ?? null,
          subjectDescription: typeof dossierSections.subjects?.description === "string" ? dossierSections.subjects.description : "",
          consentMode: dossierSections.consent?.mode ?? null,
          fileCount: dossierFileCount
        }
      : null;

    const councilReviews = council?.reviews ?? [];
    const reviewByMember = new Map(councilReviews.map((review) => [review.memberId, review]));
    const reviewProgress = establishedEvidence
      ? live
          .filter((row) => row.invitationStatus === "accepted" && (IRB_REVIEW_ROLES as readonly string[]).includes(row.councilRole))
          .map((row) => {
            const review = reviewByMember.get(row.id);
            const submitted = review?.status === "submitted";
            return {
              memberId: row.id,
              userId: row.userId,
              displayName: memberDisplayName(row),
              councilRole: row.councilRole,
              councilRoleLabel: IRB_ROLE_LABELS[row.councilRole as IrbCouncilRole] ?? row.councilRole,
              status: review?.status ?? "pending",
              recommendation: submitted ? (review.recommendation ?? null) : null,
              recommendationLabel: submitted && review.recommendation ? (IRB_RECOMMENDATION_LABELS[review.recommendation as IrbRecommendation] ?? review.recommendation) : null,
              comment: submitted ? review.comment : null,
              submittedAt: submitted ? (review.submittedAt?.toISOString?.() ?? null) : null
            };
          })
      : [];

    const ownAcceptedSeat = acceptedEstablished ? rows.find((row) => row.userId === actor.id && row.invitationStatus === "accepted") ?? null : null;
    const ownReviewRow = ownAcceptedSeat ? reviewByMember.get(ownAcceptedSeat.id) ?? null : null;
    const myReview = ownAcceptedSeat && (IRB_REVIEW_ROLES as readonly string[]).includes(ownAcceptedSeat.councilRole)
      ? {
          memberId: ownAcceptedSeat.id,
          councilRole: ownAcceptedSeat.councilRole,
          status: ownReviewRow?.status ?? "pending",
          recommendation: ownReviewRow?.recommendation ?? null,
          comment: ownReviewRow?.comment ?? "",
          submittedAt: ownReviewRow?.submittedAt?.toISOString?.() ?? null
        }
      : null;

    const conclusions = [...(council?.conclusions ?? [])].sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0));
    const concluded = conclusions.length > 0 && conclusions[0].status === "finalized";
    const conclusionInRevision = conclusions.length > 1 && conclusions[0].status === "draft" && Boolean(conclusions[0].returnReason) && conclusions.some((item) => item.status === "finalized");
    const isSecretary = ownAcceptedSeat?.councilRole === "council_secretary";
    const visibleConclusion = establishedEvidence
      ? (isSecretary ? conclusions[0] ?? null : conclusions.find((item) => item.status === "finalized") ?? null)
      : null;
    const certRow = (readsProject || acceptedEstablished) ? (council?.certificates?.[0] ?? null) : null;
    const certificate = certRow
      ? {
          id: certRow.id,
          certificateNumber: certRow.certificateNumber,
          conclusionId: certRow.conclusionId,
          dossierVersion: certRow.dossierVersion,
          issuedById: certRow.issuedById,
          issuedByName: certRow.issuedBy?.displayName ?? "",
          issuedByRole: certRow.issuedBy?.systemRole ?? null,
          signerTitle: certRow.signerTitle,
          issuedAt: certRow.issuedAt.toISOString(),
          validFrom: certRow.validFrom.toISOString(),
          validUntil: certRow.validUntil.toISOString(),
          snapshot: certRow.snapshot
        }
      : null;
    const latestConclusion = visibleConclusion
      ? {
          id: visibleConclusion.id,
          revision: visibleConclusion.revision,
          dossierVersion: visibleConclusion.dossierVersion,
          decision: visibleConclusion.decision,
          decisionLabel: IRB_RECOMMENDATION_LABELS[visibleConclusion.decision as IrbRecommendation] ?? visibleConclusion.decision,
          riskLevel: visibleConclusion.riskLevel,
          riskLevelLabel: IRB_RISK_LEVEL_LABELS[visibleConclusion.riskLevel as IrbRiskLevel] ?? visibleConclusion.riskLevel,
          researchSubjects: visibleConclusion.researchSubjects,
          meetingDate: visibleConclusion.meetingDate.toISOString().slice(0, 10),
          summaryComment: visibleConclusion.summaryComment,
          conditionsOrRequirements: visibleConclusion.conditionsOrRequirements ?? null,
          supplementDeadline: visibleConclusion.supplementDeadline?.toISOString?.() ?? null,
          returnReason: visibleConclusion.returnReason ?? null,
          status: visibleConclusion.status,
          createdById: visibleConclusion.createdById,
          createdByName: visibleConclusion.createdBy?.displayName ?? "",
          finalizedById: visibleConclusion.finalizedById ?? null,
          finalizedByName: visibleConclusion.finalizedBy?.displayName ?? null,
          finalizedAt: visibleConclusion.finalizedAt?.toISOString?.() ?? null
        }
      : null;

    const canViewCouncilApproval = !!latest && canViewApproval(actor, latest);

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
      ethicsDossierStatus: readsProject || readsEthicsDossier ? (project.ethicsDossier?.status ?? null) : null,
      ethicsDossierVersion: readsProject || readsEthicsDossier ? (project.ethicsDossier?.version ?? null) : null,
      readsProject,
      readsEthicsDossier,
      readsReviewEvidence,
      readsApproval: canViewCouncilApproval || canViewCertificateApproval,
      councilId: council?.id ?? null,
      roundNumber: council?.roundNumber ?? ((previousRounds[0]?.roundNumber ?? 0) + 1),
      previousRounds,
      status: council?.status ?? null,
      plannedMeetingDate: council?.plannedMeetingDate?.toISOString?.() ?? null,
      establishedAt: council?.establishedAt?.toISOString?.() ?? null,
      establishmentDecisionNumber: readsProject || acceptedEstablished ? (council?.establishmentDecisionNumber ?? null) : null,
      decidedAt: approvedMeta ? (latest.closedAt?.toISOString?.() ?? council?.establishedAt?.toISOString?.() ?? null) : null,
      decidedByName: approvedMeta ? (latest.steps?.[0]?.actor?.displayName ?? null) : null,
      decidedByRole: approvedMeta ? (latest.steps?.[0]?.actor?.systemRole ?? null) : null,
      approval: canViewCouncilApproval
        ? {
            id: latest.id,
            stage: latest.stage,
            stageLabel: APPROVAL_STAGE_LABELS[latest.stage as keyof typeof APPROVAL_STAGE_LABELS] ?? latest.stage,
            status: latest.status,
            statusLabel: APPROVAL_STATUS_LABELS[latest.status as keyof typeof APPROVAL_STATUS_LABELS] ?? latest.status,
            lastNote: latest.lastNote ?? null
          }
        : null,
      certificateApproval: canViewCertificateApproval && latestCertificateApproval
        ? {
            id: latestCertificateApproval.id,
            stage: latestCertificateApproval.stage,
            stageLabel: APPROVAL_STAGE_LABELS[latestCertificateApproval.stage as keyof typeof APPROVAL_STAGE_LABELS] ?? latestCertificateApproval.stage,
            status: latestCertificateApproval.status,
            statusLabel: APPROVAL_STATUS_LABELS[latestCertificateApproval.status as keyof typeof APPROVAL_STATUS_LABELS] ?? latestCertificateApproval.status,
            lastNote: latestCertificateApproval.lastNote ?? null
          }
        : null,
      config: readsProject ? { memberCount: config.memberCount, structure: IRB_COUNCIL_STRUCTURE(config.memberCount) } : null,
      blockers: readsProject ? irbCouncilBlockers(live, config.memberCount) : [],
      ethicsDossierSummary,
      myReview,
      reviewProgress,
      missingReviewerNames: establishedEvidence ? missingIrbReviewers(council).map(memberDisplayName) : [],
      concluded,
      conclusionInRevision,
      latestConclusion,
      certificate,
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
