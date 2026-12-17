
export const CONFERENCE_STATUS = {
  draft: "draft",
  preparing: "preparing",
  inviting: "inviting",
  submissionClosed: "submission_closed",
  programPublished: "program_published",
  completed: "completed",
  cancelled: "cancelled"
} as const;

export type ConferenceStatus = (typeof CONFERENCE_STATUS)[keyof typeof CONFERENCE_STATUS];

export const CONFERENCE_STATUS_LABELS: Record<ConferenceStatus, string> = {
  draft: "Nháp",
  preparing: "Đang chuẩn bị",
  inviting: "Đang mời, nhận bài",
  submission_closed: "Đã đóng nhận bài",
  program_published: "Đã gửi chương trình",
  completed: "Đã kết thúc",
  cancelled: "Đã huỷ"
};

export const CONFERENCE_LEVELS = ["academy", "faculty", "national", "international"] as const;
export type ConferenceLevel = (typeof CONFERENCE_LEVELS)[number];

export const CONFERENCE_CLOSED_STATUSES: ConferenceStatus[] = ["completed", "cancelled"];

export const CONFERENCE_INVITABLE_STATUSES: ConferenceStatus[] = ["preparing", "inviting", "submission_closed", "program_published"];

export const CONFERENCE_SUBMISSION_STATUSES: ConferenceStatus[] = ["inviting", "submission_closed", "program_published"];

export const CONFERENCE_PROGRAM_STATUSES: ConferenceStatus[] = ["submission_closed", "program_published"];

export const CONFERENCE_PROCEEDINGS_STATUSES: ConferenceStatus[] = ["program_published", "completed"];

export type ConferenceTransition = "close-submission" | "complete" | "cancel";

export const CONFERENCE_TRANSITIONS: Record<ConferenceTransition, { from: ConferenceStatus[]; to: ConferenceStatus; reasonRequired: boolean }> = {
  "close-submission": { from: ["inviting"], to: "submission_closed", reasonRequired: false },
  complete: { from: ["submission_closed", "program_published"], to: "completed", reasonRequired: false },
  cancel: { from: ["draft", "preparing", "inviting", "submission_closed", "program_published"], to: "cancelled", reasonRequired: true }
};

export const INVITATION_STATUS = { draft: "draft", sent: "sent", accepted: "accepted", declined: "declined", revoked: "revoked" } as const;
export type InvitationStatus = (typeof INVITATION_STATUS)[keyof typeof INVITATION_STATUS];
export type InvitationKind = "speaker" | "delegate";

export const PAPER_STATUS = {
  awaitingAbstract: "awaiting_abstract",
  abstractSubmitted: "abstract_submitted",
  fullPaperSubmitted: "full_paper_submitted",
  scheduled: "scheduled",
  withdrawn: "withdrawn"
} as const;
export type PaperStatus = (typeof PAPER_STATUS)[keyof typeof PAPER_STATUS];
export type PaperVersionKind = "abstract" | "full_paper";

export const PAPER_OPEN_STATUSES: PaperStatus[] = ["awaiting_abstract", "abstract_submitted", "full_paper_submitted"];

export const PAPER_WITHDRAWABLE_STATUSES: PaperStatus[] = [...PAPER_OPEN_STATUSES, "scheduled"];

export type OpenRevision = { kind: PaperVersionKind; dueAt: Date };

export function submissionBlockReason(input: {
  conferenceStatus: string;
  paperStatus: string;
  kind: PaperVersionKind;
  abstractDeadline: Date;
  fullPaperDeadline: Date;
  hasAbstract: boolean;
  openRevisions: OpenRevision[];
  now?: Date;
}): string | null {
  const now = input.now ?? new Date();
  if (!(CONFERENCE_SUBMISSION_STATUSES as string[]).includes(input.conferenceStatus)) return "Hội nghị không ở giai đoạn nhận bài.";
  if (!(PAPER_OPEN_STATUSES as string[]).includes(input.paperStatus)) return "Báo cáo đã rút hoặc đã được xếp vào chương trình.";
  if (input.kind === "full_paper" && !input.hasAbstract) return "Cần nộp tóm tắt trước khi nộp toàn văn.";
  const revision = input.openRevisions.find((item) => item.kind === input.kind);
  if (revision && revision.dueAt.getTime() >= now.getTime()) return null;
  if (input.conferenceStatus !== "inviting") return "Đã đóng nhận bài.";
  const deadline = input.kind === "abstract" ? input.abstractDeadline : input.fullPaperDeadline;
  if (deadline.getTime() < now.getTime()) return input.kind === "abstract" ? "Đã quá hạn nộp tóm tắt." : "Đã quá hạn nộp toàn văn.";
  return null;
}

export function paperStatusAfterSubmit(current: string, kind: PaperVersionKind): PaperStatus {
  if (kind === "full_paper") return PAPER_STATUS.fullPaperSubmitted;
  return current === PAPER_STATUS.fullPaperSubmitted ? PAPER_STATUS.fullPaperSubmitted : PAPER_STATUS.abstractSubmitted;
}
