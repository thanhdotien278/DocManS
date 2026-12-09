import { apiRequest, type ApiError } from "@/lib/api-client";

export type IrbCouncilRole = "council_chair" | "council_secretary" | "reviewer" | "committee_member";
export type IrbRecommendation = "approved" | "approved_with_conditions" | "rejected";
export type IrbRiskLevel = "minimal" | "low" | "moderate" | "high";

export const IRB_RECOMMENDATIONS: IrbRecommendation[] = ["approved", "approved_with_conditions", "rejected"];
export const IRB_RECOMMENDATION_LABELS: Record<IrbRecommendation, string> = {
  approved: "Đồng ý thông qua",
  approved_with_conditions: "Thông qua với điều kiện chỉnh sửa",
  rejected: "Không thông qua"
};

export const IRB_RISK_LEVELS: IrbRiskLevel[] = ["minimal", "low", "moderate", "high"];
export const IRB_RISK_LEVEL_LABELS: Record<IrbRiskLevel, string> = {
  minimal: "Tối thiểu",
  low: "Thấp",
  moderate: "Trung bình",
  high: "Cao"
};

export type IrbEthicsDossierSummary = {
  id: string;
  version: number;
  status: string;
  submittedAt: string | null;
  applicantName: string | null;
  subjectTypes: string[];
  sampleSize: number | null;
  subjectDescription: string;
  consentMode: string | null;
  fileCount: number;
};

export type IrbReviewItem = {
  memberId: string;
  userId: string;
  displayName: string;
  councilRole: IrbCouncilRole;
  councilRoleLabel: string;
  status: "pending" | "draft" | "submitted";
  recommendation: IrbRecommendation | null;
  recommendationLabel: string | null;
  comment: string | null;
  submittedAt: string | null;
};

export type IrbMyReview = {
  memberId: string;
  councilRole: IrbCouncilRole;
  status: "pending" | "draft" | "submitted";
  recommendation: IrbRecommendation | null;
  comment: string;
  submittedAt: string | null;
};

export type IrbConclusionView = {
  id: string;
  revision: number;
  dossierVersion: number;
  decision: IrbRecommendation;
  decisionLabel: string;
  riskLevel: IrbRiskLevel;
  riskLevelLabel: string;
  researchSubjects: string;
  meetingDate: string;
  summaryComment: string;
  conditionsOrRequirements: string | null;
  supplementDeadline: string | null;
  returnReason: string | null;
  status: "draft" | "finalized";
  createdById: string;
  createdByName: string;
  finalizedById: string | null;
  finalizedByName: string | null;
  finalizedAt: string | null;
};

export type IrbCouncilMember = {
  id: string;
  userId: string;
  displayName: string;
  username: string;
  unit: string;
  councilRole: IrbCouncilRole;
  councilRoleLabel: string;
  invitationStatus: "invited" | "accepted" | "declined" | "revoked";
  declineReason: string | null;
  revokeReason: string | null;
  invitedById: string;
  invitedByName: string;
  invitedAt: string;
  respondedAt: string | null;
  revokedAt: string | null;
  councilEstablishedAt: string | null;
  militaryRank?: string | null;
  academicTitle?: string | null;
  position?: string | null;
  profileType?: string | null;
  externalAffiliation?: string | null;
};

export type IrbCouncilApproval = {
  id: string;
  stage: string;
  stageLabel: string;
  status: string;
  statusLabel: string;
  lastNote: string | null;
};

export type IrbCertificateSnapshot = {
  certificateNumber: string;
  projectTitle: string;
  projectCode: string | null;
  piName: string | null;
  hostOrganizationUnitName: string;
  establishmentDecisionNumber: string | null;
  dossierVersion: number;
  conclusionRevision: number;
  decision: IrbRecommendation;
  decisionLabel: string;
  riskLevel: IrbRiskLevel;
  riskLevelLabel: string;
  researchSubjects: string;
  meetingDate: string;
  summaryComment: string;
  conditionsOrRequirements: string | null;
  issuedByName: string;
  issuedByRole: string | null;
  signerTitle: string;
  issuedAt: string;
  validFrom: string;
  validUntil: string;
};

export type IrbCertificateView = {
  id: string;
  certificateNumber: string;
  conclusionId: string;
  dossierVersion: number;
  issuedById: string;
  issuedByName: string;
  issuedByRole: string | null;
  signerTitle: string;
  issuedAt: string;
  validFrom: string;
  validUntil: string;
  snapshot: IrbCertificateSnapshot;
};

export type IrbPreviousRound = {
  councilId: string;
  roundNumber: number;
  dossierVersion: number;
  establishmentDecisionNumber: string | null;
  establishedAt: string | null;
  decision: IrbRecommendation | null;
  decisionLabel: string | null;
  summaryComment: string | null;
  finalizedAt: string | null;
};

export type IrbCouncilView = {
  contextVersion: unknown;
  projectId: string;
  projectTitle: string;
  projectCode: string | null;
  projectStatus: string | null;
  startDate: string | null;
  endDate: string | null;
  piName: string | null;
  hostOrganizationUnitName: string | null;
  ethicsDossierStatus: string | null;
  ethicsDossierVersion: number | null;
  readsProject: boolean;
  readsEthicsDossier: boolean;
  readsReviewEvidence: boolean;
  readsApproval: boolean;
  councilId: string | null;
  roundNumber: number;
  previousRounds?: IrbPreviousRound[];
  status: string | null;
  plannedMeetingDate: string | null;
  establishedAt: string | null;
  establishmentDecisionNumber: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  decidedByRole: string | null;
  approval: IrbCouncilApproval | null;
  certificateApproval: IrbCouncilApproval | null;
  config: null | { memberCount: number; structure: Record<IrbCouncilRole, number> };
  blockers: string[];
  ethicsDossierSummary: IrbEthicsDossierSummary | null;
  myReview: IrbMyReview | null;
  reviewProgress: IrbReviewItem[];
  missingReviewerNames: string[];
  concluded: boolean;
  conclusionInRevision: boolean;
  latestConclusion: IrbConclusionView | null;
  certificate: IrbCertificateView | null;
  members: IrbCouncilMember[];
  allowedActions: string[];
  blockedActions: Array<{ action: string; code?: string; reason: string }>;
};

export type IrbCandidate = {
  id: string;
  displayName: string;
  username: string;
  unit: string | null;
  systemRole: string;
};

export type IrbApiError = ApiError & {
  code?: string;
  blockers?: string[];
  pendingMemberNames?: string[];
  missingReviewerNames?: string[];
};

export const IRB_COUNCIL_ROLES: IrbCouncilRole[] = ["council_chair", "council_secretary", "reviewer", "committee_member"];
export const IRB_COUNCIL_ROLE_LABELS: Record<IrbCouncilRole, string> = {
  council_chair: "Chủ tịch",
  council_secretary: "Thư ký",
  reviewer: "Phản biện",
  committee_member: "Ủy viên"
};

const basePath = (projectId: string) => `/projects/${projectId}/irb-council`;
const fallback = "Không thể xử lý thao tác hội đồng đạo đức (IRB).";

export async function getIrbCouncil(projectId: string): Promise<IrbCouncilView> {
  return (await apiRequest<{ irbCouncil: IrbCouncilView }>(basePath(projectId), undefined, fallback)).irbCouncil;
}

export async function saveIrbCouncilDraft(projectId: string, plannedMeetingDate: string | null, contextVersion: unknown): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      basePath(projectId),
      { method: "PATCH", body: JSON.stringify({ plannedMeetingDate, contextVersion }) },
      fallback
    )
  ).irbCouncil;
}

export async function irbCouncilCandidates(projectId: string, query: string): Promise<IrbCandidate[]> {
  return (await apiRequest<{ users: IrbCandidate[] }>(`${basePath(projectId)}/candidates?q=${encodeURIComponent(query)}`, undefined, fallback)).users;
}

export async function inviteIrbMember(projectId: string, userId: string, councilRole: IrbCouncilRole, contextVersion: unknown): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/members`,
      { method: "POST", body: JSON.stringify({ userId, councilRole, contextVersion }) },
      fallback
    )
  ).irbCouncil;
}

export async function revokeIrbMember(projectId: string, memberId: string, reason: string, contextVersion: unknown): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/members/${memberId}/revoke`,
      { method: "POST", body: JSON.stringify({ reason, contextVersion }) },
      fallback
    )
  ).irbCouncil;
}

export async function respondIrbInvitation(
  projectId: string,
  memberId: string,
  decision: "accept" | "decline",
  reason?: string
): Promise<IrbCouncilView | { memberId: string; invitationStatus: string }> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView | { memberId: string; invitationStatus: string } }>(
      `${basePath(projectId)}/members/${memberId}/respond`,
      { method: "POST", body: JSON.stringify({ decision, reason }) },
      fallback
    )
  ).irbCouncil;
}

export async function submitIrbCouncil(projectId: string, note: string, contextVersion: unknown): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/submit`,
      { method: "POST", body: JSON.stringify({ note, contextVersion }) },
      fallback
    )
  ).irbCouncil;
}

export async function decideIrbCouncil(
  projectId: string,
  decision: "approve" | "return" | "reject",
  reason: string,
  contextVersion: unknown,
  decisionNumber?: string
): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/${decision}`,
      { method: "POST", body: JSON.stringify({ reason, decisionNumber, contextVersion }) },
      fallback
    )
  ).irbCouncil;
}

export async function saveIrbReviewDraft(
  projectId: string,
  input: { recommendation: IrbRecommendation | null; comment: string; contextVersion?: unknown }
): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/review`,
      { method: "PATCH", body: JSON.stringify(input) },
      fallback
    )
  ).irbCouncil;
}

export async function submitIrbReview(
  projectId: string,
  input: { recommendation: IrbRecommendation | null; comment: string; contextVersion?: unknown }
): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/review/submit`,
      { method: "POST", body: JSON.stringify(input) },
      fallback
    )
  ).irbCouncil;
}

export type IrbConclusionInput = {
  decision: IrbRecommendation;
  riskLevel: IrbRiskLevel;
  researchSubjects: string;
  meetingDate: string;
  summaryComment: string;
  conditionsOrRequirements: string | null;
  supplementDeadline: string | null;
  contextVersion: unknown;
};

export async function saveIrbConclusionDraft(projectId: string, input: IrbConclusionInput): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/conclusion`,
      { method: "PATCH", body: JSON.stringify(input) },
      fallback
    )
  ).irbCouncil;
}

export async function finalizeIrbConclusion(projectId: string, input: IrbConclusionInput): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/conclusion/finalize`,
      { method: "POST", body: JSON.stringify(input) },
      fallback
    )
  ).irbCouncil;
}

export async function submitIrbCertificate(projectId: string, note: string, contextVersion: unknown): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/certificate/submit`,
      { method: "POST", body: JSON.stringify({ note, contextVersion }) },
      fallback
    )
  ).irbCouncil;
}

export type IrbCouncilSeat = {
  memberId: string;
  councilId: string;
  roundNumber: number;
  councilStatus: "draft" | "in_approval" | "established" | string;
  projectId: string;
  projectCode: string | null;
  projectTitle: string;
  projectStatus: string | null;
  councilRole: IrbCouncilRole;
  councilRoleLabel: string;
  invitationStatus: "invited" | "accepted";
  canRespond?: boolean;
  invitedAt: string;
  plannedMeetingDate: string | null;
  establishedAt: string | null;
  myReviewStatus: "pending" | "draft" | "submitted" | null;
  latestConclusionStatus: "draft" | "finalized" | null;
  reviewsLocked?: boolean;
  hasCertificate: boolean;
};

export const IRB_COUNCIL_STATUS_LABELS: Record<string, string> = {
  draft: "Đang lập thành phần",
  in_approval: "Đang trình thành lập",
  established: "Đã thành lập"
};

export async function listMyIrbSeats(): Promise<IrbCouncilSeat[]> {
  return (await apiRequest<{ seats: IrbCouncilSeat[] }>("/projects/irb-council/my-seats", undefined, fallback)).seats;
}

export async function decideIrbCertificate(
  projectId: string,
  decision: "approve" | "return",
  reason: string,
  contextVersion: unknown
): Promise<IrbCouncilView> {
  return (
    await apiRequest<{ irbCouncil: IrbCouncilView }>(
      `${basePath(projectId)}/certificate/${decision}`,
      { method: "POST", body: JSON.stringify({ reason, contextVersion }) },
      fallback
    )
  ).irbCouncil;
}
