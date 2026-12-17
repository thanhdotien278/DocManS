
export const PROPOSAL_STATUS = {
  draft: "draft",
  submitted: "submitted",
  supplementRequested: "supplement_requested",
  resubmitted: "resubmitted",
  underReview: "under_review",
  readyForApproval: "ready_for_approval",
  approved: "approved",
  rejected: "rejected"
} as const;

export type ProposalStatus = (typeof PROPOSAL_STATUS)[keyof typeof PROPOSAL_STATUS];

export const PROPOSAL_STATUS_LABELS: Record<string, string> = {
  [PROPOSAL_STATUS.draft]: "Nháp",
  [PROPOSAL_STATUS.submitted]: "Đã nộp",
  [PROPOSAL_STATUS.supplementRequested]: "Chờ bổ sung",
  [PROPOSAL_STATUS.resubmitted]: "Đã nộp lại",
  [PROPOSAL_STATUS.underReview]: "Đang đánh giá",
  [PROPOSAL_STATUS.readyForApproval]: "Chờ phê duyệt",
  [PROPOSAL_STATUS.approved]: "Đã duyệt",
  [PROPOSAL_STATUS.rejected]: "Từ chối"
};

export const SUPPLEMENT_REQUESTABLE_STATUSES: ProposalStatus[] = [PROPOSAL_STATUS.submitted];

export const REVIEWER_ASSIGNABLE_STATUSES: ProposalStatus[] = [
  PROPOSAL_STATUS.submitted,
  PROPOSAL_STATUS.resubmitted,
  PROPOSAL_STATUS.underReview
];

export const REVIEW_SUBMITTABLE_STATUSES: ProposalStatus[] = [PROPOSAL_STATUS.underReview];

export const CONSOLIDATABLE_STATUSES: ProposalStatus[] = [PROPOSAL_STATUS.underReview, PROPOSAL_STATUS.readyForApproval];

export const DECIDABLE_STATUSES: ProposalStatus[] = [PROPOSAL_STATUS.readyForApproval];

export const WORKFLOW_VISIBLE_STATUSES: ProposalStatus[] = [
  PROPOSAL_STATUS.submitted,
  PROPOSAL_STATUS.supplementRequested,
  PROPOSAL_STATUS.resubmitted,
  PROPOSAL_STATUS.underReview,
  PROPOSAL_STATUS.readyForApproval,
  PROPOSAL_STATUS.approved,
  PROPOSAL_STATUS.rejected
];

export function isWorkflowVisibleStatus(status: string) {
  return (WORKFLOW_VISIBLE_STATUSES as string[]).includes(status);
}

export function canAssignReviewersInStatus(status: string) {
  return (REVIEWER_ASSIGNABLE_STATUSES as string[]).includes(status);
}

export function canSubmitReviewInStatus(status: string) {
  return (REVIEW_SUBMITTABLE_STATUSES as string[]).includes(status);
}

export function canConsolidateInStatus(status: string) {
  return (CONSOLIDATABLE_STATUSES as string[]).includes(status);
}

export function canDecideInStatus(status: string) {
  return (DECIDABLE_STATUSES as string[]).includes(status);
}
