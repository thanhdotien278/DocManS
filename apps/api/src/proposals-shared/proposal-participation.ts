import { BadRequestException } from "@nestjs/common";

export type ProposalTeamRole = "TOPIC_SECRETARY" | "TOPIC_MEMBER";
export type ProposalParticipationRole = "PROPOSAL_PI" | ProposalTeamRole | "none" | "unknown";

export type ProposalConflictReasonCode = "no-conflict" | "participation" | "unresolved";

export type ParticipationMemberSource = {
  userId?: string | null;
  participationRole?: string | null;
  createdAt?: Date | null;
  status?: string | null;
  effectiveFrom?: Date | null;
  effectiveUntil?: Date | null;
};

export type ProposalParticipation = {
  role: ProposalParticipationRole;
  label: string;
  roles: ProposalParticipationRole[];
  labels: string[];
  isOwner: boolean;
  isParticipant: boolean;
  relationshipEffectiveFrom: Partial<Record<Exclude<ProposalParticipationRole, "none" | "unknown">, string>>;
  relationshipEffectiveUntil: Partial<Record<Exclude<ProposalParticipationRole, "none" | "unknown">, string | null>>;
};

export type ProposalConflictDecision = {
  conflicted: boolean;
  role: ProposalParticipationRole;
  reasonCode: ProposalConflictReasonCode;
  reason: string;
  viewerMessage: string;
};

export const PROPOSAL_PARTICIPATION_ROLE_LABELS: Record<ProposalParticipationRole, string> = {
  PROPOSAL_PI: "Chủ nhiệm",
  TOPIC_SECRETARY: "Thư ký",
  TOPIC_MEMBER: "Thành viên",
  none: "Không tham gia",
  unknown: "Chưa xác định"
};

export const PROPOSAL_PARTICIPATION_ROLES: ProposalParticipationRole[] = ["PROPOSAL_PI", "TOPIC_SECRETARY", "TOPIC_MEMBER"];

const CONFLICT_REASONS: Record<string, { reason: string; viewerMessage: string }> = {
  PROPOSAL_PI: {
    reason: "Người dùng là chủ nhiệm của hồ sơ này.",
    viewerMessage: "Bạn là chủ nhiệm hồ sơ này nên không thể phê duyệt hoặc đánh giá hồ sơ."
  },
  TOPIC_SECRETARY: {
    reason: "Người dùng là thư ký của hồ sơ này.",
    viewerMessage: "Bạn là thư ký của hồ sơ này nên không thể phê duyệt hoặc đánh giá hồ sơ."
  },
  TOPIC_MEMBER: {
    reason: "Người dùng là thành viên tham gia hồ sơ này.",
    viewerMessage: "Bạn đang tham gia hồ sơ này nên không thể phê duyệt hoặc đánh giá hồ sơ."
  }
};

const UNRESOLVED_CONFLICT = {
  reason: "Không xác định được quan hệ của người dùng với hồ sơ này.",
  viewerMessage: "Không xác định được quan hệ của bạn với hồ sơ này nên thao tác bị chặn để bảo đảm an toàn."
};

const UNKNOWN_PARTICIPATION: ProposalParticipation = {
  role: "unknown",
  label: PROPOSAL_PARTICIPATION_ROLE_LABELS.unknown,
  roles: [],
  labels: [],
  isOwner: false,
  isParticipant: false,
  relationshipEffectiveFrom: {},
  relationshipEffectiveUntil: {}
};

function foldVietnamese(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

export function normalizeParticipationRole(value: unknown): ProposalTeamRole | "unknown" {
  if (typeof value !== "string") return "unknown";

  const normalized = foldVietnamese(value).replace(/_/g, "-");
  if (normalized === "topic-secretary" || normalized === "secretary" || normalized.includes("thu ky")) return "TOPIC_SECRETARY";
  if (normalized === "topic-member" || normalized === "member" || normalized.includes("thanh vien")) return "TOPIC_MEMBER";
  return "unknown";
}

export function readProposalTeamRole(value: unknown): ProposalTeamRole {
  const role = normalizeParticipationRole(value);
  if (role === "unknown") {
    throw new BadRequestException({ message: "Vai trò nhóm đề tài chỉ được là TOPIC_SECRETARY hoặc TOPIC_MEMBER." });
  }
  return role;
}

export function getParticipationRoleLabel(role: ProposalParticipationRole) {
  return PROPOSAL_PARTICIPATION_ROLE_LABELS[role] ?? PROPOSAL_PARTICIPATION_ROLE_LABELS.unknown;
}

export function isRelationshipActiveAt(
  relationship: { status?: string | null; effectiveFrom?: Date | null; effectiveUntil?: Date | null },
  asOf: Date
) {
  if (relationship.status === undefined && relationship.effectiveFrom === undefined && relationship.effectiveUntil === undefined) {
    return true;
  }
  const effectiveFrom = relationship.effectiveFrom;
  const effectiveUntil = relationship.effectiveUntil;
  return relationship.status === "ACTIVE" &&
    asOf instanceof Date && !Number.isNaN(asOf.valueOf()) &&
    effectiveFrom instanceof Date && !Number.isNaN(effectiveFrom.valueOf()) &&
    effectiveFrom <= asOf &&
    (effectiveUntil === null || effectiveUntil === undefined || (effectiveUntil instanceof Date && !Number.isNaN(effectiveUntil.valueOf()) && asOf < effectiveUntil));
}

export function resolveProposalParticipation(input: {
  userId?: string | null;
  asOf?: Date;
  proposal?: { ownerId?: string | null; createdAt?: Date | null } | null;
  members?: ParticipationMemberSource[] | null;
}): ProposalParticipation {
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!userId || !input.proposal || !input.members) {
    return UNKNOWN_PARTICIPATION;
  }

  const asOf = input.asOf ?? new Date();
  if (Number.isNaN(asOf.valueOf())) return UNKNOWN_PARTICIPATION;
  const isOwner = input.proposal.ownerId === userId;
  const roles = new Set<ProposalParticipationRole>();
  const relationshipEffectiveFrom: ProposalParticipation["relationshipEffectiveFrom"] = {};
  const relationshipEffectiveUntil: ProposalParticipation["relationshipEffectiveUntil"] = {};
  if (isOwner) {
    roles.add("PROPOSAL_PI");
    const effectiveFrom = input.proposal.createdAt?.toISOString();
    if (effectiveFrom) relationshipEffectiveFrom.PROPOSAL_PI = effectiveFrom;
    relationshipEffectiveUntil.PROPOSAL_PI = null;
  }

  for (const member of input.members) {
    if (member?.userId && member.userId === userId && member.userId !== input.proposal.ownerId && isRelationshipActiveAt({
      status: member.status,
      effectiveFrom: member.effectiveFrom,
      effectiveUntil: member.effectiveUntil
    }, asOf)) {
      const role = normalizeParticipationRole(member.participationRole);
      if (role === "unknown") continue;
      roles.add(role);
      const effectiveFrom = (member.effectiveFrom ?? member.createdAt)?.toISOString();
      if (effectiveFrom && (!relationshipEffectiveFrom[role] || effectiveFrom < relationshipEffectiveFrom[role]!)) {
        relationshipEffectiveFrom[role] = effectiveFrom;
        relationshipEffectiveUntil[role] = member.effectiveUntil?.toISOString() ?? null;
      }
    }
  }

  const ordered = PROPOSAL_PARTICIPATION_ROLES.filter((role) => roles.has(role));
  if (ordered.length === 0) {
    return {
      role: "none",
      label: PROPOSAL_PARTICIPATION_ROLE_LABELS.none,
      roles: [],
      labels: [],
      isOwner: false,
      isParticipant: false,
      relationshipEffectiveFrom: {},
      relationshipEffectiveUntil: {}
    };
  }

  return {
    role: ordered[0]!,
    label: getParticipationRoleLabel(ordered[0]!),
    roles: ordered,
    labels: ordered.map(getParticipationRoleLabel),
    isOwner,
    isParticipant: true,
    relationshipEffectiveFrom,
    relationshipEffectiveUntil
  };
}

export function evaluateProposalConflict(participation?: ProposalParticipation | null): ProposalConflictDecision {
  if (!participation || participation.role === "unknown") {
    return {
      conflicted: true,
      role: "unknown",
      reasonCode: "unresolved",
      ...UNRESOLVED_CONFLICT
    };
  }

  if (participation.role === "none") {
    return {
      conflicted: false,
      role: "none",
      reasonCode: "no-conflict",
      reason: "",
      viewerMessage: ""
    };
  }

  const messages = CONFLICT_REASONS[participation.role] ?? UNRESOLVED_CONFLICT;
  return {
    conflicted: true,
    role: participation.role,
    reasonCode: "participation",
    ...messages
  };
}
