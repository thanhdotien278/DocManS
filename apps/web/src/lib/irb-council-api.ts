import { apiRequest, type ApiError } from "@/lib/api-client";

export type IrbCouncilRole = "council_chair" | "council_secretary" | "reviewer" | "committee_member";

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
  readsApproval: boolean;
  councilId: string | null;
  roundNumber: number;
  status: string | null;
  plannedMeetingDate: string | null;
  establishedAt: string | null;
  establishmentDecisionNumber: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  decidedByRole: string | null;
  approval: IrbCouncilApproval | null;
  config: null | { memberCount: number; structure: Record<IrbCouncilRole, number> };
  blockers: string[];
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

export type IrbApiError = ApiError & { code?: string; blockers?: string[]; pendingMemberNames?: string[] };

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
