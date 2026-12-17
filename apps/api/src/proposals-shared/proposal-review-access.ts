
export const REVIEW_ASSIGNMENT_STATUS = {
  assigned: "assigned",
  revoked: "revoked",
  completed: "completed"
} as const;

export type ReviewAssignmentStatus = (typeof REVIEW_ASSIGNMENT_STATUS)[keyof typeof REVIEW_ASSIGNMENT_STATUS];

export type ReviewAssignmentRole = "council_chair" | "reviewer" | "committee_member" | "council_secretary";

export const REVIEW_ASSIGNMENT_ROLES = ["council_chair", "reviewer", "committee_member", "council_secretary"] as const satisfies readonly ReviewAssignmentRole[];

export const REVIEW_ASSIGNMENT_ROLE_LABELS: Record<ReviewAssignmentRole, string> = {
  council_chair: "Chủ tịch hội đồng",
  reviewer: "Phản biện",
  committee_member: "Ủy viên",
  council_secretary: "Thư ký hội đồng"
};

export function isScoringRole(role: unknown) {
  return normalizeAssignmentRole(role) !== "council_secretary";
}

export const REVIEW_ASSIGNMENT_STATUS_LABELS: Record<string, string> = {
  [REVIEW_ASSIGNMENT_STATUS.assigned]: "Đang được phân công",
  [REVIEW_ASSIGNMENT_STATUS.revoked]: "Đã thu hồi",
  [REVIEW_ASSIGNMENT_STATUS.completed]: "Đã hoàn thành"
};

export const INVITATION_STATUS_LABELS: Record<string, string> = {
  invited: "Chờ chấp nhận",
  accepted: "Đã chấp nhận",
  declined: "Đã từ chối"
};

export const REVIEW_STATUS = {
  draft: "draft",
  submitted: "submitted"
} as const;

export type ReviewStatus = (typeof REVIEW_STATUS)[keyof typeof REVIEW_STATUS];

export type ReviewRecommendation = "approve" | "revise" | "reject";

export const REVIEW_RECOMMENDATION_LABELS: Record<ReviewRecommendation, string> = {
  approve: "Đề nghị phê duyệt",
  revise: "Đề nghị chỉnh sửa, bổ sung",
  reject: "Đề nghị không phê duyệt"
};

export const REVIEW_RECOMMENDATIONS = Object.keys(REVIEW_RECOMMENDATION_LABELS) as ReviewRecommendation[];

export const REVIEW_SCORE_CRITERIA = [
  { code: "scientific-value", label: "Giá trị khoa học", maxScore: 30 },
  { code: "feasibility", label: "Tính khả thi", maxScore: 25 },
  { code: "practical-impact", label: "Hiệu quả ứng dụng", maxScore: 25 },
  { code: "budget-suitability", label: "Tính hợp lý của kinh phí", maxScore: 20 }
] as const;

export const REVIEW_MAX_TOTAL_SCORE = REVIEW_SCORE_CRITERIA.reduce((total, criterion) => total + criterion.maxScore, 0);

export type ReviewScoreEntry = { code: string; score: number };

export type ReviewAssignmentLike = {
  id: string;
  status: string;
  assignmentRole?: string | null;
  assignedAt?: Date | null;
  effectiveFrom?: Date | null;
  effectiveUntil?: Date | null;
  invitationStatus?: string | null;
  councilEstablishedAt?: Date | null;
};

export type ProposalReviewAccess = {
  isAssignedReviewer: boolean;
  assignmentId: string;
  assignmentRole: ReviewAssignmentRole | "none";
  effectiveFrom: string;
  effectiveUntil: string | null;
  hasPersistedReview?: boolean;
  hasReviewConflict?: boolean;
  conflictUnresolved?: boolean;
};

const NO_REVIEW_ACCESS: ProposalReviewAccess = {
  isAssignedReviewer: false,
  assignmentId: "",
  assignmentRole: "none",
  effectiveFrom: "",
  effectiveUntil: null,
  hasPersistedReview: false,
  conflictUnresolved: false
};

export function normalizeAssignmentRole(value: unknown): ReviewAssignmentRole | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (REVIEW_ASSIGNMENT_ROLES as readonly string[]).includes(normalized) ? (normalized as ReviewAssignmentRole) : null;
}

export function getAssignmentRoleLabel(role: string) {
  return REVIEW_ASSIGNMENT_ROLE_LABELS[normalizeAssignmentRole(role) ?? "reviewer"];
}

export function getRecommendationLabel(value: string | null | undefined) {
  return value && value in REVIEW_RECOMMENDATION_LABELS ? REVIEW_RECOMMENDATION_LABELS[value as ReviewRecommendation] : "";
}

export function grantsReviewAccess(assignment: Pick<ReviewAssignmentLike, "invitationStatus" | "councilEstablishedAt">) {
  return (assignment.invitationStatus ?? "accepted") === "accepted" && assignment.councilEstablishedAt !== null;
}

export function resolveProposalReviewAccess(assignments?: ReviewAssignmentLike[] | null, asOf = new Date()): ProposalReviewAccess {
  if (!assignments?.length) {
    return NO_REVIEW_ACCESS;
  }

  const active = assignments
    .filter((assignment) =>
      (assignment.status === REVIEW_ASSIGNMENT_STATUS.assigned || assignment.status === REVIEW_ASSIGNMENT_STATUS.completed) &&
      grantsReviewAccess(assignment) &&
      (!assignment.effectiveFrom || assignment.effectiveFrom <= asOf) &&
      (!assignment.effectiveUntil || asOf < assignment.effectiveUntil)
    )
    .sort((left, right) => ((right.effectiveFrom ?? right.assignedAt)?.getTime() ?? 0) - ((left.effectiveFrom ?? left.assignedAt)?.getTime() ?? 0))[0];

  if (!active) {
    return NO_REVIEW_ACCESS;
  }

  return {
    isAssignedReviewer: true,
    assignmentId: active.id,
    assignmentRole: normalizeAssignmentRole(active.assignmentRole) ?? "reviewer",
    effectiveFrom: (active.effectiveFrom ?? active.assignedAt)?.toISOString() ?? "",
    effectiveUntil: active.effectiveUntil?.toISOString() ?? null
  };
}

export function validateReviewScores(value: unknown): { entries: ReviewScoreEntry[]; totalScore: number; errors: string[] } {
  const errors: string[] = [];
  const source = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const entries: ReviewScoreEntry[] = [];
  let totalScore = 0;

  for (const criterion of REVIEW_SCORE_CRITERIA) {
    const raw = source[criterion.code];

    if (raw === undefined || raw === null || raw === "") {
      errors.push(`Chưa chấm điểm tiêu chí "${criterion.label}".`);
      continue;
    }

    const score = readScoreNumber(raw);
    if (score === null || !Number.isInteger(score) || score < 0 || score > criterion.maxScore) {
      errors.push(`Điểm tiêu chí "${criterion.label}" phải là số nguyên từ 0 đến ${criterion.maxScore}.`);
      continue;
    }

    entries.push({ code: criterion.code, score });
    totalScore += score;
  }

  return { entries, totalScore, errors };
}

function readScoreNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }

  if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) {
    return Number(raw.trim());
  }

  return null;
}

export function toScoreDataObject(entries: ReviewScoreEntry[]) {
  return Object.fromEntries(entries.map((entry) => [entry.code, entry.score]));
}
