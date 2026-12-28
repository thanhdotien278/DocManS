"use client";

import Link from "next/link";
import type { CatalogItem } from "@/lib/admin-api";
import { loadProposalCatalogs,
  relationshipLabel
} from "@/lib/research-proposals-api";
import { loadResearcherProfileCatalogs } from "@/lib/researcher-profiles-api";
import { ProposalMembersEditor } from "@/components/research-proposals/proposal-members-editor";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRightCircle, CheckCircle2, Download, FileText, Pencil, RefreshCw, Save, Send, Trash2, UploadCloud, X } from "lucide-react";
import { useSession } from "@/components/auth/session-provider";
import { useI18n } from "@/lib/i18n";
import { RoutingStatus } from "@/components/approvals/routing-status";
import { loadSubjectSubmissions, type ApprovalSubmission } from "@/lib/approval-routing-api";
import { CreateProjectFromProposal } from "@/components/projects/project-list";
import { OfficialDecisionModal } from "@/components/research-proposals/official-decision-modal";
import { ProposalCouncilPanel } from "@/components/research-proposals/proposal-council-panel";
import { CouncilSecretaryPanel, EvaluationFileUpload } from "@/components/research-proposals/council-secretary-panel";
import { ProposalDecisionPanel } from "@/components/research-proposals/proposal-decision-panel";
import { ProposalEvaluationPanel } from "@/components/research-proposals/proposal-evaluation-panel";
import { ProposalReviewForm } from "@/components/research-proposals/proposal-review-form";
import { ProposalManagementOfficerPanel } from "@/components/research-proposals/proposal-management-officer-panel";
import { EmptyState } from "@/components/ui/empty-state";
import { ParticipationBadge } from "@/components/ui/participation-badge";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { proposalNextStep } from "@/lib/proposal-next-step";
import { formatIntakeDate, intakeDateToIso, toIntakeDateInput } from "@/lib/intake-dates";
import { loadMyReviewAssignments } from "@/lib/proposal-evaluations-api";
import { formatVndNumber, numberToVietnameseWords, parseVndNumber } from "@/lib/vietnamese-currency";
import { useUiTheme } from "@/lib/ui-theme";
import {
  deleteProposalAttachment,
  blockedProposalAction,
  canPerformProposalAction,
  completeProposalCheck,
  getProposalCapabilityState,
  loadProposalReadiness,
  loadResearchProposal,
  getProposalAttachmentDownloadUrl,
  requestProposalSupplement,
  resubmitResearchProposal,
  submitResearchProposal,
  updateProposalAttachmentMetadata,
  updateResearchProposalDraft,
  uploadProposalAttachment,
  type ApiErrorWithReadiness,
  type ProposalDraftInput,
  type ProposalAttachment,
  type ProposalReadiness,
  type ProposalSupplementRequest,
  type ResearchProposal
} from "@/lib/research-proposals-api";

type LoadState = "loading" | "ready" | "error";
const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  "proposal-form": "Thuyết minh đề tài",
  proposalForm: "Thuyết minh đề tài",
  THUYET_MINH: "Thuyết minh đề tài",
  "budget-form": "Dự toán kinh phí",
  budgetForm: "Dự toán kinh phí",
  DU_TOAN_KINH_PHI: "Dự toán kinh phí"
};
/** Story 5.6 — tệp hành chính nộp khi hồ sơ đang đánh giá. */
const EVALUATION_FILE_LABELS: Record<string, string> = {
  MEETING_MATERIAL: "Tài liệu họp",
  COUNCIL_MINUTES: "Biên bản họp hội đồng"
};

function formatDate(value: string, none = "Chưa có") {
  return value ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : none;
}

/** Hạn bổ sung tính hết ngày Việt Nam; quá hạn chỉ là cờ theo dõi, không chặn nộp lại. */
function isSupplementOverdue(request: ProposalSupplementRequest) {
  return request.status === "open" && toIntakeDateInput(request.dueDate) < toIntakeDateInput(new Date().toISOString());
}

function formatBytes(value: number) {
  if (value >= 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(value / 1024))} KB`;
}

function getDocumentTypeLabel(code: string, fallback?: string) {
  return DOCUMENT_TYPE_LABELS[code] ?? fallback ?? code;
}

function toDraftInput(proposal: ResearchProposal): ProposalDraftInput {
  return {
    hostOrganizationUnitId: proposal.hostOrganizationUnitId,
    title: proposal.title,
    researchFieldCode: proposal.researchFieldCode,
    proposalTypeCode: proposal.proposalTypeCode,
    proposalNatureCode: proposal.proposalNatureCode,
    startDate: toIntakeDateInput(proposal.startDate),
    endDate: toIntakeDateInput(proposal.endDate),
    objectives: proposal.objectives,
    summary: proposal.summary,
    budgetMetadata: proposal.budgetMetadata,
    members: proposal.members?.filter((member) => !member.status || member.status === "ACTIVE").map((member) => ({ ...member, username: "" })) ?? []
  };
}

type DetailTab = "overview" | "evaluation" | "routing" | "files" | "all";
type StepState = "done" | "current" | "upcoming" | "blocked";

function computeProposalLifecycleSteps(proposal: ResearchProposal): Array<{ index: number; label: string; state: StepState }> {
  const status = proposal.status;
  const checked = Boolean(proposal.reviewWorkflow?.completenessChecked);
  const steps: Array<{ index: number; label: string; state: StepState }> = [
    { index: 1, label: "1. Nộp hồ sơ", state: "upcoming" },
    { index: 2, label: "2. Kiểm tra", state: "upcoming" },
    { index: 3, label: "3. Đánh giá", state: "upcoming" },
    { index: 4, label: "4. Tờ trình", state: "upcoming" },
    { index: 5, label: "5. Phê duyệt", state: "upcoming" },
    { index: 6, label: "6. Tạo đề tài", state: "upcoming" }
  ];

  if (status === "draft") {
    steps[0].state = "current";
    return steps;
  }
  steps[0].state = "done";

  if (status === "supplement_requested") {
    steps[1].state = "blocked";
    return steps;
  }
  if (status === "submitted" || status === "resubmitted") {
    if (!checked) {
      steps[1].state = "current";
    } else {
      steps[1].state = "done";
      steps[2].state = "current";
    }
    return steps;
  }
  steps[1].state = "done";

  if (status === "under_review") {
    steps[2].state = "current";
    return steps;
  }
  steps[2].state = "done";

  if (status === "ready_for_approval") {
    steps[3].state = "done";
    steps[4].state = "current";
    return steps;
  }

  if (status === "rejected") {
    steps[3].state = "done";
    steps[4].state = "blocked";
    return steps;
  }

  if (status === "approved") {
    steps[3].state = "done";
    steps[4].state = "done";
    steps[5].state = "current";
    return steps;
  }

  return steps;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="record-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function ProposalDetailWorkspace({ proposalId }: { proposalId: string }) {
  const { t, tf } = useI18n();
  const none = t("Chưa có");
  const { account } = useSession();
  const [catalogs, setCatalogs] = useState<CatalogItem[]>([]);
  const [unitOptions, setUnitOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [proposal, setProposal] = useState<ResearchProposal | null>(null);
  const [readiness, setReadiness] = useState<ProposalReadiness | null>(null);
  const [form, setForm] = useState<ProposalDraftInput | null>(null);
  const [formError, setFormError] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadFiles, setUploadFiles] = useState<Record<string, File | null>>({});
  const [uploadDescriptions, setUploadDescriptions] = useState<Record<string, string>>({});
  const [fileInputKeys, setFileInputKeys] = useState<Record<string, number>>({});
  const [uploadError, setUploadError] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [editingAttachmentId, setEditingAttachmentId] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [updatingAttachmentId, setUpdatingAttachmentId] = useState("");
  const [deletingAttachmentId, setDeletingAttachmentId] = useState("");
  const [attachmentError, setAttachmentError] = useState("");
  const [supplementReason, setSupplementReason] = useState("");
  const [supplementDueDate, setSupplementDueDate] = useState("");
  const [supplementError, setSupplementError] = useState("");
  const [isRequestingSupplement, setIsRequestingSupplement] = useState(false);
  const [isResubmitting, setIsResubmitting] = useState(false);
  // Thư ký (đã nhận lời, đã thành lập) không gọi được evaluation-council nên nhận diện qua hàng đợi của chính mình (spec S7).
  const [isCouncilSecretary, setIsCouncilSecretary] = useState(false);
  const [myAssignments, setMyAssignments] = useState<Awaited<ReturnType<typeof loadMyReviewAssignments>>>([]);
  const [submissions, setSubmissions] = useState<ApprovalSubmission[]>([]);
  const [submissionsFailed, setSubmissionsFailed] = useState(false);
  const [showApprovalDecisionModal, setShowApprovalDecisionModal] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const uiTheme = useUiTheme();
  const isInstitutional = uiTheme !== "classic";
  const isWorkbench = uiTheme === "workbench";
  const [detailTab, setDetailTab] = useState<DetailTab>("overview");
  const manualTabRef = useState(() => ({ current: false }))[0];

  async function refresh() {
    setState("loading");
    try {
      const [proposalData, readinessData] = await Promise.all([loadResearchProposal(proposalId), loadProposalReadiness(proposalId)]);
      setProposal(proposalData);
      setReadiness(readinessData);
      setForm(toDraftInput(proposalData));
      setState("ready");
    } catch {
      setState("error");
    }
  }

  /**
   * Re-reads the proposal after an EP-03 panel changed the workflow, without dropping back to the
   * loading state — that would unmount the panel that is still reporting its own result.
   */
  async function refreshWorkflowState() {
    try {
      const [proposalData, readinessData] = await Promise.all([loadResearchProposal(proposalId), loadProposalReadiness(proposalId)]);
      setProposal(proposalData);
      setReadiness(readinessData);
      setForm(toDraftInput(proposalData));
    } catch {
      setState("error");
    }
  }

  useEffect(() => {
    void loadProposalCatalogs().then(setCatalogs).catch(() => setMessage(t("Không tải được danh mục. Vui lòng tải lại.")));
    void loadResearcherProfileCatalogs().then((cat) => setUnitOptions(cat.organizationUnitOptions)).catch(() => undefined);
    void refresh();
  }, [proposalId]);

  // Workbench cần trạng thái phiếu mới nhất; hai theme cũ chỉ tải lại khi trạng thái hồ sơ đổi.
  const assignmentsKey = isWorkbench ? proposal : proposal?.status;
  useEffect(() => {
    let cancelled = false;
    void loadMyReviewAssignments()
      .then((items) => {
        if (cancelled) return;
        setMyAssignments(items.filter((item) => item.proposalId === proposalId));
        setIsCouncilSecretary(items.some((item) => item.access === "granted" && item.proposalId === proposalId && item.assignmentRole === "council_secretary"));
      })
      .catch(() => { if (!cancelled) { setMyAssignments([]); setIsCouncilSecretary(false); } });
    return () => { cancelled = true; };
  }, [proposalId, assignmentsKey]);

  // Theme Workbench: thanh bước và "Việc của bạn" cần biết tờ trình đang dừng ở ai. 403 nghĩa là người xem không thấy tờ trình.
  useEffect(() => {
    if (!isWorkbench || !proposal) return;
    let cancelled = false;
    void loadSubjectSubmissions("proposal", proposalId)
      .then((result) => { if (!cancelled) { setSubmissions(result.submissions); setSubmissionsFailed(false); } })
      // Lỗi khác 403 không được hiện thành "không có việc".
      .catch((error: { status?: number }) => { if (!cancelled) { setSubmissions([]); setSubmissionsFailed(error.status !== 403); } });
    return () => { cancelled = true; };
  }, [isWorkbench, proposalId, proposal]);

  const capabilityState = proposal ? getProposalCapabilityState(proposal) : { capability: null, reloadRequired: true, reason: t("Đang tải quyền thao tác.") };
  const canEdit = canPerformProposalAction(capabilityState, "proposal.draft.update");
  // Người có quyền sửa nhưng không phải PI (thư ký) chỉ được sửa ô tóm tắt.
  const canEditAllFields = canEdit && Boolean(proposal?.viewerParticipation?.isOwner);
  const unsaved = Boolean(form && proposal && JSON.stringify(form) !== JSON.stringify(toDraftInput(proposal)));
  const canSubmit = canPerformProposalAction(capabilityState, "proposal.submit");
  const canRequestSupplement = canPerformProposalAction(capabilityState, "proposal.supplement.request");
  const canUpload = canPerformProposalAction(capabilityState, "file.upload");
  const isSupplementFlow = proposal?.status === "supplement_requested";
  const latestSupplementRequest = proposal?.supplementRequests?.at(-1);
  const shouldRenderAction = (action: Parameters<typeof canPerformProposalAction>[1]) => {
    if (canPerformProposalAction(capabilityState, action)) return true;
    const blocked = blockedProposalAction(capabilityState, action);
    return blocked?.code === "CONFLICT_DENIED" || blocked?.code === "WORKFLOW_STATE_DENIED";
  };
  const reviewProgressReadAction = "proposal.review.progress.read";
  const canReadReviewProgress = canPerformProposalAction(capabilityState, reviewProgressReadAction);
  const showEvaluationPanel = ["proposal.review.assign", "proposal.review.consolidate", "proposal.review.finalize", "proposal.review.submit-package"]
    .some((action) => shouldRenderAction(action as Parameters<typeof canPerformProposalAction>[1]));
  const showEvaluationProgress = showEvaluationPanel || canReadReviewProgress;
  // Phiếu đánh giá chỉ hiện cho người được mời làm reviewer, kể cả khi bị chặn do xung đột lợi ích.
  // Người trong nhóm đề tài chỉ thấy mục Yêu cầu bổ sung khi đã có yêu cầu thật.
  const isParticipantViewer = (capabilityState.capability?.viewerRelationships ?? []).some((relationship) => ["PROPOSAL_PI", "TOPIC_MEMBER", "TOPIC_SECRETARY"].includes(relationship.type));
  // PI/thành viên chỉ xem lịch sử yêu cầu; form gửi yêu cầu chỉ hiện khi được cấp (TB/CV phụ trách là PI theo D-038).
  const showSupplementRequestForm = canRequestSupplement || !isParticipantViewer;
  const canUploadMeetingMaterial = proposal?.status === "under_review" && (capabilityState.capability?.viewerRelationships ?? []).some((relationship) => relationship.type === "TOPIC_SECRETARY");
  const evaluationFiles = proposal?.attachments?.filter((attachment) => Object.hasOwn(EVALUATION_FILE_LABELS, attachment.requirementCode || attachment.filePurpose || "")) ?? [];
  const isAssignedReviewer = (capabilityState.capability?.viewerRelationships ?? []).some((relationship) => relationship.type === "REVIEWER_ASSIGNMENT");
  const showReviewForm = isAssignedReviewer && shouldRenderAction("proposal.review.submit");
  const showDecisionPanel = shouldRenderAction("proposal.decision.approve") || shouldRenderAction("proposal.decision.reject");
  const showManagementOfficerPanel = shouldRenderAction("proposal.management-officer.assign") || shouldRenderAction("proposal.management-officer.revoke");
  const showCompletenessCheck = shouldRenderAction("proposal.completeness.check");
  const showSubmitPanel = shouldRenderAction("proposal.submit");
  const showStaffProposalSummary = (["proposal.completeness.check", "proposal.supplement.request", "proposal.review.assign", "proposal.review.consolidate", "proposal.review.finalize", "proposal.review.submit-package"] as const).some(shouldRenderAction);
  // Người đánh giá ẩn danh hai chiều: chỉ chủ nhiệm, thành viên và cán bộ điều phối mới thấy dải thông tin chính.
  const canSeeFacts = Boolean(proposal?.viewerParticipation?.isOwner || proposal?.viewerParticipation?.isParticipant || showStaffProposalSummary);

  useEffect(() => {
    if (!isInstitutional || manualTabRef.current || !proposal) return;
    if (!canSeeFacts && (isCouncilSecretary || showReviewForm)) {
      setDetailTab("evaluation");
    }
  }, [canSeeFacts, isCouncilSecretary, isInstitutional, manualTabRef, proposal, showReviewForm]);
  const requirementOptions = proposal?.requiredPackage ?? [];
  const documentGroups = useMemo(
    () =>
      requirementOptions.map((item) => ({
        ...item,
        label: t(getDocumentTypeLabel(item.code, item.label)),
        attachments:
          proposal?.attachments?.filter((attachment) => (attachment.requirementCode || attachment.filePurpose) === item.code) ?? []
      })),
    [proposal?.attachments, requirementOptions, t]
  );
  const budgetWords = numberToVietnameseWords(form?.budgetMetadata?.amount);
  const researchFieldLabel = catalogs.find((item) => item.type === "research-field" && item.code === proposal?.researchFieldCode)?.name || proposal?.researchFieldCode || none;
  const proposalTypeLabel = catalogs.find((item) => item.type === "proposal-type" && item.code === proposal?.proposalTypeCode)?.name || proposal?.proposalTypeCode || none;
  const proposalNatureLabel = catalogs.find((item) => item.type === "proposal-nature" && item.code === proposal?.proposalNatureCode)?.name || proposal?.proposalNatureCode || none;
  const hostOrganizationLabel = (unitOptions.find((unit) => unit.id === proposal?.hostOrganizationUnitId) ?? account?.organizationScopes?.find((unit) => unit.id === proposal?.hostOrganizationUnitId))?.name || proposal?.hostOrganizationUnitId || none;


  function getSubmissionActorName(event: NonNullable<ResearchProposal["history"]>[number]) {
    if (event.actorDisplayName) {
      return event.actorDisplayName;
    }
    // API bỏ actorId khi cố ý giấu người thực hiện.
    if (!event.actorId) {
      return t("Ẩn danh");
    }
    if (proposal?.submittedById && account?.id === proposal.submittedById) {
      return account.name;
    }
    return t("Không xác định");
  }

  function getAttachmentUploaderName(attachment: ProposalAttachment) {
    if (attachment.uploaderDisplayName) {
      return attachment.uploaderDisplayName;
    }
    if (attachment.uploadedById && account?.id === attachment.uploadedById) {
      return account.name;
    }
    return t("Không xác định");
  }

  function validateDraft() {
    const errors: Record<string, string> = {};
    if (!form?.title?.trim()) {
      errors.title = t("Nhập tên đề tài.");
    }
    if (!form?.hostOrganizationUnitId?.trim()) {
      errors.hostOrganizationUnitId = t("Nhập đơn vị chủ trì.");
    }
    if (form?.startDate && form?.endDate && new Date(form.endDate).getTime() <= new Date(form.startDate).getTime()) {
      errors.endDate = t("Ngày kết thúc phải sau ngày bắt đầu.");
    }
    setFormError(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    if (!proposal || !form || !canEdit || (canEditAllFields && !validateDraft())) {
      return;
    }

    setIsSaving(true);
    try {
      const payload = !canEditAllFields ? { summary: form.summary } : {
        ...form,
        budgetMetadata: {
          amount: Number(form.budgetMetadata?.amount ?? 0),
          currency: form.budgetMetadata?.currency || "VND"
        },
        members: form.members?.filter((member) => member.researcherProfileId || (member.name.trim() && member.role.trim() && member.organization.trim()))
      };
      const result = await updateResearchProposalDraft(proposal.id, payload, proposal.viewerAuthorization?.contextVersion);
      setProposal(result.proposal);
      setForm(toDraftInput(result.proposal));
      setReadiness(await loadProposalReadiness(proposal.id));
      setMessage(isSupplementFlow ? t("Đã lưu nội dung bổ sung.") : t("Đã lưu hồ sơ nháp."));
    } catch (error) {
      setFormError({ submit: error instanceof Error ? error.message : t("Không thể lưu hồ sơ.") });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleUpload(event: React.FormEvent<HTMLFormElement>, requirementCode: string) {
    event.preventDefault();
    setUploadError("");
    setAttachmentError("");
    setMessage("");
    const uploadFile = uploadFiles[requirementCode];
    if (!proposal || !requirementCode || !uploadFile) {
      setUploadError(t("Chọn loại tài liệu và tệp cần tải lên."));
      return;
    }

    setIsUploading(true);
    try {
      await uploadProposalAttachment(proposal.id, {
        contextVersion: proposal.viewerAuthorization?.contextVersion,
        requirementCode,
        description: uploadDescriptions[requirementCode] ?? "",
        file: uploadFile
      });
      setUploadFiles((current) => ({ ...current, [requirementCode]: null }));
      setUploadDescriptions((current) => ({ ...current, [requirementCode]: "" }));
      setFileInputKeys((current) => ({ ...current, [requirementCode]: (current[requirementCode] ?? 0) + 1 }));
      setMessage(t("Đã tải tệp và cập nhật tình trạng đầy đủ hồ sơ."));
      await refresh();
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : t("Không thể tải tệp."));
    } finally {
      setIsUploading(false);
    }
  }

  function startEditingAttachment(attachmentId: string, description: string | null | undefined) {
    setAttachmentError("");
    setEditingAttachmentId(attachmentId);
    setEditDescription(description ?? "");
  }

  async function handleUpdateAttachmentDescription(event: React.FormEvent<HTMLFormElement>, attachmentId: string) {
    event.preventDefault();
    setAttachmentError("");
    setMessage("");

    setUpdatingAttachmentId(attachmentId);
    try {
      await updateProposalAttachmentMetadata(attachmentId, {
        contextVersion: proposal?.viewerAuthorization?.contextVersion,
        description: editDescription
      });
      setEditingAttachmentId("");
      setEditDescription("");
      setMessage(t("Đã cập nhật mô tả tệp."));
      await refresh();
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : t("Không thể cập nhật mô tả tệp."));
    } finally {
      setUpdatingAttachmentId("");
    }
  }

  async function handleDeleteAttachment(attachmentId: string, fileName: string) {
    setAttachmentError("");
    setMessage("");
    const confirmed = window.confirm(tf("Xóa tệp \"{name}\" khỏi danh sách hồ sơ?", { name: fileName }));
    if (!confirmed) {
      return;
    }

    setDeletingAttachmentId(attachmentId);
    try {
      await deleteProposalAttachment(attachmentId, proposal?.viewerAuthorization?.contextVersion);
      setMessage(t("Đã xóa tệp khỏi danh sách hồ sơ."));
      await refresh();
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : t("Không thể xóa tệp."));
    } finally {
      setDeletingAttachmentId("");
    }
  }

  async function handleSubmit() {
    if (!proposal) {
      return;
    }

    setMessage("");
    setFormError({});
    const confirmed = window.confirm(t("Nộp chính thức hồ sơ này? Sau khi nộp, hồ sơ chuyển sang trạng thái đã nộp và không còn sửa nháp."));
    if (!confirmed) {
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await submitResearchProposal(proposal.id, proposal.viewerAuthorization?.contextVersion);
      setProposal(result.proposal);
      setForm(toDraftInput(result.proposal));
      setReadiness(await loadProposalReadiness(proposal.id));
      setMessage(t("Đã nộp hồ sơ chính thức."));
    } catch (error) {
      const readinessError = error as ApiErrorWithReadiness;
      if (readinessError.missingFields || readinessError.missingFiles) {
        setReadiness({
          ready: false,
          missingFields: readinessError.missingFields ?? [],
          missingFiles: readinessError.missingFiles ?? []
        });
      }
      setFormError({ submit: error instanceof Error ? error.message : t("Không thể nộp hồ sơ.") });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRequestSupplement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proposal || !canRequestSupplement) {
      return;
    }

    setSupplementError("");
    setMessage("");
    if (!supplementReason.trim() || !supplementDueDate) {
      setSupplementError(t("Nhập lý do và hạn phản hồi."));
      return;
    }

    const confirmed = window.confirm(t("Gửi yêu cầu bổ sung cho hồ sơ này?"));
    if (!confirmed) {
      return;
    }

    setIsRequestingSupplement(true);
    try {
      const result = await requestProposalSupplement(proposal.id, {
        reason: supplementReason,
        contextVersion: proposal.viewerAuthorization?.contextVersion,
        dueDate: intakeDateToIso(supplementDueDate, true)
      });
      setProposal(result.proposal);
      setForm(toDraftInput(result.proposal));
      setReadiness(await loadProposalReadiness(proposal.id));
      setSupplementReason("");
      setSupplementDueDate("");
      setMessage(t("Đã gửi yêu cầu bổ sung."));
    } catch (error) {
      setSupplementError(error instanceof Error ? error.message : t("Không thể gửi yêu cầu bổ sung."));
    } finally {
      setIsRequestingSupplement(false);
    }
  }

  async function handleResubmit() {
    if (!proposal) {
      return;
    }

    setMessage("");
    setFormError({});
    const confirmed = window.confirm(t("Nộp lại hồ sơ sau bổ sung?"));
    if (!confirmed) {
      return;
    }

    setIsResubmitting(true);
    try {
      const result = await resubmitResearchProposal(proposal.id, proposal.viewerAuthorization?.contextVersion);
      setProposal(result.proposal);
      setForm(toDraftInput(result.proposal));
      setReadiness(await loadProposalReadiness(proposal.id));
      setMessage(t("Đã nộp lại hồ sơ."));
    } catch (error) {
      const readinessError = error as ApiErrorWithReadiness;
      if (readinessError.missingFields || readinessError.missingFiles) {
        setReadiness({
          ready: false,
          missingFields: readinessError.missingFields ?? [],
          missingFiles: readinessError.missingFiles ?? []
        });
      }
      setFormError({ submit: error instanceof Error ? error.message : t("Không thể nộp lại hồ sơ.") });
    } finally {
      setIsResubmitting(false);
    }
  }

  if (state === "loading") {
    return <p className="state-message">{t("Đang tải chi tiết hồ sơ...")}</p>;
  }

  if (state === "error" || !proposal || !form) {
    const invitation = isWorkbench ? myAssignments.find((item) => item.access === "preview" && ["invited", "accepted"].includes(item.invitationStatus)) : undefined;
    if (invitation?.access === "preview") {
      return (
        <SectionCard title={t("Hồ sơ chưa mở cho bạn")} subtitle={invitation.proposal.title}>
          <p>{invitation.invitationStatus === "invited"
            ? t("Bạn được mời đánh giá hồ sơ này. Hãy chấp nhận hoặc từ chối lời mời trước.")
            : t("Bạn đã nhận lời mời. Nội dung hồ sơ sẽ mở sau khi Ban giám đốc ký quyết định thành lập hội đồng.")}</p>
          <Link className="button primary" href="/invitation-to-review">{t("Về danh sách lời mời")}</Link>
        </SectionCard>
      );
    }
    return <p className="state-message error">{t("Không thể tải chi tiết hồ sơ hoặc bạn không có quyền truy cập.")}</p>;
  }

  const showSection = (tab: Exclude<DetailTab, "all">) => !isInstitutional || detailTab === "all" || detailTab === tab;
  const totalAttachmentCount = (proposal.attachments?.length ?? 0);
  const lifecycleSteps = computeProposalLifecycleSteps(proposal);
  const nextStep = proposalNextStep(proposal);
  const pendingSubmission = isWorkbench ? submissions.find((item) => item.status === "PENDING") : undefined;
  // Tờ trình chưa tới Ban giám đốc thì thanh bước còn đứng ở "Tờ trình".
  if (pendingSubmission && pendingSubmission.stage !== "LEADERSHIP" && proposal.status === "ready_for_approval") {
    lifecycleSteps[3].state = "current";
    lifecycleSteps[4].state = "upcoming";
  }
  const awaitingMyReview = isWorkbench && canPerformProposalAction(capabilityState, "proposal.review.submit")
    && myAssignments.some((item) => item.access === "granted" && item.scoring !== false && item.assignmentRole !== "council_secretary" && item.myReviewStatus !== "submitted");
  const myTask: { text: string; tab: DetailTab } | null = pendingSubmission?.actions.advance
    ? { text: tf("Xử lý tờ trình \"{kind}\" đang chờ ở bước của bạn", { kind: t(pendingSubmission.kindLabel) }), tab: "routing" }
    // Người ký hội đồng: nút ký nằm ở tab Đánh giá. Gói quyết định đã có panel riêng ở Tổng quan.
    : pendingSubmission?.actions.sign && pendingSubmission.kind === "EVALUATION_COUNCIL"
      ? { text: tf("Ký hoặc trả lại tờ trình \"{kind}\"", { kind: t(pendingSubmission.kindLabel) }), tab: "evaluation" }
      : awaitingMyReview ? { text: t("Chấm phiếu đánh giá và gửi"), tab: "evaluation" } : null;
  const decisionTab: Exclude<DetailTab, "all"> = isWorkbench && ["ready_for_approval", "approved", "rejected"].includes(proposal.status) ? "overview" : "evaluation";
  const decisionPanel = showSection(decisionTab) && showDecisionPanel ? (
    <ProposalDecisionPanel
      contextVersion={proposal.viewerAuthorization?.contextVersion}
      proposalId={proposal.id}
      proposalInfo={{
        id: proposal.id,
        code: proposal.code,
        title: proposal.title,
        proposalTypeCode: proposal.proposalTypeCode,
        researchFieldCode: proposal.researchFieldCode,
        ownerDisplayName: proposal.ownerDisplayName,
        hostOrganizationUnitName: proposal.hostOrganizationUnitName,
        hostOrganizationUnitId: proposal.hostOrganizationUnitId,
        startDate: proposal.startDate,
        endDate: proposal.endDate,
        budgetMetadata: proposal.budgetMetadata
      }}
      onDecision={() => void refreshWorkflowState()}
      canDecide={canPerformProposalAction(capabilityState, "proposal.decision.approve")}
      blockedReason={blockedProposalAction(capabilityState, "proposal.decision.approve")?.reason ?? capabilityState.reason}
    />
  ) : null;
  const officerName = proposal.managementOfficer?.current?.officerDisplayName;
  const approvedBudget = proposal.budgetMetadata?.approvedAmount ?? proposal.budgetMetadata?.amount;
  const canCompleteCheck = canPerformProposalAction(capabilityState, "proposal.completeness.check");
  const collapseCompleteness = isInstitutional && !canCompleteCheck;
  const collapseSupplement = isInstitutional && !canRequestSupplement && proposal.status !== "supplement_requested";
  const reviewProgressPill = proposal.reviewWorkflow && proposal.reviewWorkflow.assignmentCount > 0 ? `${proposal.reviewWorkflow.submittedCount}/${proposal.reviewWorkflow.assignmentCount}` : null;
  const reversedHistory = proposal.history ? [...proposal.history].reverse() : null;

  const alertBlocks = (
    <>
      {isSupplementFlow && latestSupplementRequest ? (
        <p className="record-alert">
          <span className="work-item-label">{t("Yêu cầu bổ sung")}</span> {latestSupplementRequest.reason} · <strong className={isSupplementOverdue(latestSupplementRequest) ? "work-item-overdue" : undefined}>{tf("Hạn sửa {date}", { date: formatIntakeDate(latestSupplementRequest.dueDate) })}{isSupplementOverdue(latestSupplementRequest) ? ` · ${t("Quá hạn")}` : ""}</strong>
          {proposal.versions?.length ? ` · ${tf("Sửa trên bản nháp sau phiên bản đã nộp gần nhất ({count} phiên bản đã nộp)", { count: proposal.versions.length })}` : ""}
        </p>
      ) : null}
      {showSubmitPanel && readiness && !readiness.ready && readiness.missingFields.length + readiness.missingFiles.length > 0 ? (
        <nav className="record-alert" aria-label={t("Mục còn thiếu trước khi nộp")}>
          <span className="work-item-label">{t("Còn thiếu trước khi nộp")}</span>
          <ul className="missing-links">
            {readiness.missingFields.map((item) => <li key={item.code}><a href={`#proposal-field-${item.code}`}>{item.label}</a></li>)}
            {readiness.missingFiles.map((item) => <li key={item.code}><a href={`#document-${item.code}`}>{tf("Tệp: {label}", { label: item.label })}</a></li>)}
          </ul>
        </nav>
      ) : null}
    </>
  );

  const institutionalMetaLine = [
    proposal.code,
    proposal.intakePeriodTitle,
    ...(capabilityState.capability?.viewerRelationships ?? []).map((relationship) => relationshipLabel(relationship.type))
  ].filter(Boolean).join(" · ");

  const institutionalTopBlock = (
    <>
      <header className="inst-page-head">
        <div>
          <div className="inst-page-head-title-row">
            <h1 className="inst-page-head-title">{proposal.title}</h1>
            <StatusBadge status={proposal.status} />
          </div>
          {institutionalMetaLine ? <p className="inst-page-head-meta mono-code">{institutionalMetaLine}</p> : null}
        </div>
        <div className="inst-page-head-actions">
          <Link className="button" href="/proposals">
            <ArrowLeft size={16} aria-hidden="true" />
            {t("Quay lại")}
          </Link>
          {proposal.approvalDecision ? (
            <button className="button" type="button" onClick={() => setShowApprovalDecisionModal(true)}>
              <FileText size={16} aria-hidden="true" />
              {proposal.approvalDecision.decisionNumber ? tf("Xuất QĐ {num}", { num: proposal.approvalDecision.decisionNumber }) : t("Xuất QĐ phê duyệt")}
            </button>
          ) : null}
          <button className="button" type="button" disabled={isSaving || isUploading || isSubmitting || isResubmitting} onClick={() => { if (!unsaved || window.confirm(t("Bỏ thay đổi chưa lưu và tải lại hồ sơ?"))) void refresh(); }}>
            <RefreshCw size={16} aria-hidden="true" />
            {t("Tải lại hồ sơ")}
          </button>
        </div>
      </header>

      <div className="inst-stepper" role="list" aria-label={t("Tiến trình vòng đời hồ sơ")}>
        {lifecycleSteps.map((step) => (
          <div className={`inst-step-node is-${step.state}`} key={step.index} role="listitem">
            <span className="inst-step-dot">{step.state === "done" ? "✓" : step.state === "blocked" ? "!" : step.index}</span>
            <span>{t(step.label)}</span>
          </div>
        ))}
      </div>

      <div className="inst-next-action-bar">
        <p className="inst-next-action-text">
          <ArrowRightCircle size={20} aria-hidden="true" />
          <span>
            {myTask && proposal.status !== "approved" ? (
              <>
                <strong>{t("Việc của bạn ở bước này:")}</strong> {myTask.text}
              </>
            ) : proposal.status === "approved" ? (
              <>
                <strong>{t("Bước tiếp theo:")}</strong>{" "}
                {proposal.approvalDecision?.decisionNumber
                  ? tf("Khởi tạo đề tài theo QĐ {num}.", { num: proposal.approvalDecision.decisionNumber })
                  : t("Khởi tạo đề tài từ hồ sơ đã được phê duyệt.")}
              </>
            ) : (
              <>
                <strong>{t("Việc của bạn ở bước này:")}</strong> {t(submissionsFailed ? "Chưa tải được tờ trình. Hãy tải lại hồ sơ." : nextStep?.waiting ?? "Không có việc đang chờ bạn")}
              </>
            )}
          </span>
        </p>
        {proposal.status === "approved" ? <CreateProjectFromProposal proposal={proposal} /> : null}
        {myTask && proposal.status !== "approved" ? <button className="button primary" type="button" onClick={(event) => {
          manualTabRef.current = true;
          setDetailTab(myTask.tab);
          // Tab đích có thể đang mở sẵn: cuộn tới nội dung để nút luôn có tác dụng.
          event.currentTarget.closest("main")?.querySelector('[role="tablist"]')?.scrollIntoView({ behavior: "smooth" });
        }}>{t("Tới phần xử lý")}</button> : null}
      </div>

      {alertBlocks}
    </>
  );

  const summaryBlock = (
    <header className="record-summary">
      <div className="record-summary-top">
        <p className="record-summary-code">{tf("Hồ sơ đề xuất {code}", { code: proposal.code })}</p>
        <button className="button" type="button" disabled={isSaving || isUploading || isSubmitting || isResubmitting} onClick={() => { if (!unsaved || window.confirm(t("Bỏ thay đổi chưa lưu và tải lại hồ sơ?"))) void refresh(); }}>
          <RefreshCw size={16} aria-hidden="true" />
          {t("Tải lại hồ sơ")}
        </button>
      </div>
      <h2>{proposal.title}</h2>
      <p className="record-summary-meta">
        <StatusBadge status={proposal.status} />
        {(capabilityState.capability?.viewerRelationships ?? []).map((relationship) => (
          <span className="status-badge info" key={relationship.type}>{relationshipLabel(relationship.type)}</span>
        ))}
      </p>
      {!isInstitutional && canSeeFacts ? (
        <dl className="record-facts">
          {(proposal.ownerDisplayName || proposal.ownerId) ? <Fact label={t("Chủ nhiệm (PI)")}>{proposal.ownerDisplayName || proposal.ownerId}</Fact> : null}
          <Fact label={t("Đơn vị chủ trì")}>{proposal.hostOrganizationUnitName || hostOrganizationLabel}</Fact>
          <Fact label={t("Thời gian thực hiện")}>
            {proposal.startDate || proposal.endDate ? `${proposal.startDate ? formatIntakeDate(proposal.startDate) : "…"} – ${proposal.endDate ? formatIntakeDate(proposal.endDate) : "…"}` : none}
          </Fact>
          <Fact label={t("Kinh phí dự kiến")}>{proposal.budgetMetadata?.amount ? `${formatVndNumber(proposal.budgetMetadata.amount)} VND` : none}</Fact>
          <Fact label={t("Ngày nộp")}>{proposal.submittedAt ? formatDate(proposal.submittedAt, none) : t("Chưa nộp")}</Fact>
          {proposal.intakePeriodTitle ? <Fact label={t("Đợt tiếp nhận")}>{proposal.intakePeriodTitle}</Fact> : null}
        </dl>
      ) : null}
      <div className="record-next">
        <p><span className="work-item-label">{t("Việc của bạn ở bước này")}</span> <strong>{t(proposalNextStep(proposal)?.waiting ?? "Không có việc đang chờ bạn")}</strong></p>
        {proposal.status === "approved" ? <CreateProjectFromProposal proposal={proposal} /> : null}
      </div>
      {alertBlocks}
    </header>
  );

  const publishedDecisionSection = showSection("overview") && proposal.publishedDecision ? (
    isInstitutional ? (
      <SectionCard
        title={t("Quyết định phê duyệt của Giám đốc")}
        subtitle={tf("Đã công bố lúc {time}", { time: formatDate(proposal.publishedDecision.decidedAt, none) })}
        action={<StatusBadge status={proposal.publishedDecision.decision} />}
      >
        <div className="inst-decision-strip">
          <div>
            <span className="inst-decision-label">{t("Số quyết định")}</span>
            <span className="inst-decision-value mono-code">{proposal.approvalDecision?.decisionNumber || none}</span>
          </div>
          <div>
            <span className="inst-decision-label">{t("Ngày ban hành")}</span>
            <span className="inst-decision-value num-cell">{formatDate(proposal.publishedDecision.decidedAt, none)}</span>
          </div>
          <div>
            <span className="inst-decision-label">{t("Kinh phí phê duyệt")}</span>
            <span className="inst-decision-value num-cell">{approvedBudget ? `${formatVndNumber(approvedBudget)} VND` : none}</span>
          </div>
        </div>
        {(proposal.publishedDecision.publicSummary || proposal.publishedDecision.requiredFollowUp) ? (
          <div className="inst-decision-body">
            {proposal.publishedDecision.publicSummary ? (
              <div>
                <span className="inst-decision-label">{t("Nội dung quyết định công bố")}</span>
                <p>{proposal.publishedDecision.publicSummary}</p>
              </div>
            ) : null}
            {proposal.publishedDecision.requiredFollowUp ? (
              <div>
                <span className="inst-decision-label">{t("Yêu cầu triển khai tiếp theo")}</span>
                <p>{proposal.publishedDecision.requiredFollowUp}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </SectionCard>
    ) : (
      <SectionCard title={t("Kết quả quyết định")} subtitle={t("Thông tin được công bố về quyết định của Giám đốc")}>
        <div className="meta-grid">
          <div className="meta-item"><span className="meta-label">{t("Quyết định")}</span><span className="meta-value">{proposal.publishedDecision.decisionLabel}</span></div>
          <div className="meta-item"><span className="meta-label">{t("Ngày quyết định")}</span><span className="meta-value">{formatDate(proposal.publishedDecision.decidedAt, none)}</span></div>
          {proposal.approvalDecision ? (
            <div className="meta-item"><span className="meta-label">{t("Số quyết định")}</span><span className="meta-value doc-number">{proposal.approvalDecision.decisionNumber}</span></div>
          ) : null}
        </div>
        {proposal.publishedDecision.publicSummary ? <p style={{ whiteSpace: "pre-wrap" }}>{proposal.publishedDecision.publicSummary}</p> : null}
        {proposal.publishedDecision.requiredFollowUp ? <><div className="section-mini-heading">{t("Yêu cầu tiếp theo")}</div><p style={{ whiteSpace: "pre-wrap" }}>{proposal.publishedDecision.requiredFollowUp}</p></> : null}
        {proposal.approvalDecision ? (
          <div className="button-row" style={{ marginTop: 12 }}>
            <button className="button secondary" type="button" onClick={() => setShowApprovalDecisionModal(true)}>
              <FileText size={16} aria-hidden="true" />
              {t("Xem & Xuất QĐ phê duyệt (QĐ 4626)")}
            </button>
          </div>
        ) : null}
      </SectionCard>
    )
  ) : null;

  const completenessCheckContent = (
    <>
      <button
        className="button primary"
        type="button"
        disabled={!canPerformProposalAction(capabilityState, "proposal.completeness.check") || !readiness?.ready || isSaving}
        title={blockedProposalAction(capabilityState, "proposal.completeness.check")?.reason}
        onClick={async () => { if (!proposal.viewerAuthorization || !window.confirm(t("Xác nhận hồ sơ đầy đủ theo danh sách kiểm tra?"))) return; setIsSaving(true); try { await completeProposalCheck(proposal.id, proposal.viewerAuthorization.contextVersion); await refreshWorkflowState(); setMessage(t("Đã ghi nhận kết quả kiểm tra.")); } catch (error) { setMessage(error instanceof Error ? error.message : t("Không thể ghi nhận kiểm tra.")); } finally { setIsSaving(false); } }}
      >
        {t("Xác nhận hồ sơ đầy đủ")}
      </button>
      {!canPerformProposalAction(capabilityState, "proposal.completeness.check") ? <p className="record-meta">{blockedProposalAction(capabilityState, "proposal.completeness.check")?.reason}</p> : null}
    </>
  );

  const supplementContent = (
    <>
      {proposal.supplementRequests?.length ? (
        <div className="timeline">
          {proposal.supplementRequests.map((request) => (
            <article className="timeline-item" key={request.id}>
              <span className="timeline-dot" />
              <div>
                <p className="timeline-title">{request.reason}</p>
                <p className="timeline-meta">
                  {tf("Người yêu cầu: {name} · Hạn phản hồi: {date}", { name: request.actorDisplayName || t("Không xác định"), date: formatIntakeDate(request.dueDate) })}
                </p>
                <p className="timeline-meta">
                  {tf("Trạng thái: {status}", { status: request.status === "resolved" ? t("Đã xử lý") : isSupplementOverdue(request) ? t("Đang chờ bổ sung · Quá hạn") : t("Đang chờ bổ sung") })}
                  {request.resolvedAt ? ` · ${tf("Hoàn tất: {time}", { time: formatDate(request.resolvedAt, none) })}` : ""}
                </p>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState title={t("Chưa có yêu cầu bổ sung")} message={t("Cán bộ phụ trách có thể gửi yêu cầu khi hồ sơ đã nộp cần hoàn thiện thêm.")} />
      )}

      {showSupplementRequestForm ? <form className="admin-form compact-form" onSubmit={(event) => void handleRequestSupplement(event)}>
          <label className="field">
            <span>{t("Lý do bổ sung")}</span>
            <textarea disabled={!canRequestSupplement} rows={3} maxLength={2000} value={supplementReason} onChange={(event) => setSupplementReason(event.target.value)} />
          </label>
          <label className="field">
            <span>{t("Hạn phản hồi")}</span>
            <input disabled={!canRequestSupplement} type="date" lang="vi" value={supplementDueDate} onChange={(event) => setSupplementDueDate(event.target.value)} />
          </label>
          {supplementError ? <p className="form-error">{supplementError}</p> : null}
          <button className="button primary" type="submit" disabled={!canRequestSupplement || isRequestingSupplement} title={!canRequestSupplement ? blockedProposalAction(capabilityState, "proposal.supplement.request")?.reason ?? capabilityState.reason : undefined}>
            <Send size={16} aria-hidden="true" />
            {isRequestingSupplement ? t("Đang gửi") : t("Yêu cầu bổ sung")}
          </button>
          {!canRequestSupplement ? <p className="record-meta">{blockedProposalAction(capabilityState, "proposal.supplement.request")?.reason ?? capabilityState.reason}</p> : null}
        </form> : null}
    </>
  );

  return (
    <div className={isInstitutional ? "inst-detail-shell" : undefined}>
      {isInstitutional ? institutionalTopBlock : null}
    <div className="grid detail-grid">
      <div className="grid">
        {!isInstitutional ? summaryBlock : null}
        {isInstitutional ? (
          <div className="inst-underline-tabs" role="tablist" aria-label={t("Phân mục chi tiết hồ sơ")}>
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === "overview"}
              className={`inst-u-tab${detailTab === "overview" ? " is-active" : ""}`}
              onClick={() => { manualTabRef.current = true; setDetailTab("overview"); }}
            >
              {t("Tổng quan & Quyết định")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === "evaluation"}
              className={`inst-u-tab${detailTab === "evaluation" ? " is-active" : ""}`}
              onClick={() => { manualTabRef.current = true; setDetailTab("evaluation"); }}
            >
              {t("Đánh giá HĐ")}
              {reviewProgressPill ? <span className="inst-tab-pill">{reviewProgressPill}</span> : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === "routing"}
              className={`inst-u-tab${detailTab === "routing" ? " is-active" : ""}`}
              onClick={() => { manualTabRef.current = true; setDetailTab("routing"); }}
            >
              {t("Tờ trình KHQS")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === "files"}
              className={`inst-u-tab${detailTab === "files" ? " is-active" : ""}`}
              onClick={() => { manualTabRef.current = true; setDetailTab("files"); }}
            >
              {t("Tài liệu")}
              <span className="inst-tab-pill">{totalAttachmentCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === "all"}
              className={`inst-u-tab${detailTab === "all" ? " is-active" : ""}`}
              onClick={() => { manualTabRef.current = true; setDetailTab("all"); }}
            >
              {t("Tất cả")}
            </button>
          </div>
        ) : null}
        {unsaved ? <p role="status" className="state-message">{t("Có thay đổi chưa lưu. Lưu bản nháp trước khi nộp.")}</p> : null}
        {message ? <p className="state-message success" role="status">{message}</p> : null}
        {isInstitutional ? publishedDecisionSection : null}
        {decisionTab === "overview" ? decisionPanel : null}
        {!collapseCompleteness && showSection("overview") && showCompletenessCheck ? (
          <SectionCard title={t("Kiểm tra đầy đủ")} subtitle={t("Ghi nhận kiểm tra trước khi phân công đánh giá")}>
            {completenessCheckContent}
          </SectionCard>
        ) : null}
        {showSection("overview") && (proposal.viewerParticipation?.isOwner || proposal.viewerParticipation?.isParticipant) ? (
        <SectionCard title={t("Thông tin hồ sơ")} subtitle={canEdit ? t("Có thể lưu nháp nhiều lần trước khi nộp chính thức") : t("Hồ sơ đang ở trạng thái chỉ đọc")}>
          <form className="admin-form" onSubmit={(event) => void handleSave(event)}>
            {capabilityState.reloadRequired ? (
              <p className="state-message warning" role="status">
                {capabilityState.reason}
              </p>
            ) : null}

            <div className="form-section-inline">
              <div className="section-mini-heading">{t("Thông tin chung")}</div>
              <label className="field anchor-target" id="proposal-field-title">
                <span>{t("Tên đề tài")}</span>
                <input disabled={!canEditAllFields} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
                {formError.title ? <span className="field-error">{formError.title}</span> : null}
              </label>
              <div className="form-grid two">
                <label className="field anchor-target" id="proposal-field-research-field">
                  <span>{t("Lĩnh vực")}</span>
                  <select disabled={!canEditAllFields} value={form.researchFieldCode} onChange={(event) => setForm({ ...form, researchFieldCode: event.target.value })}>
                    <option value="">{t("Chọn lĩnh vực")}</option>{catalogs.filter((item) => item.type === "research-field" && item.status === "active").map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}
                  </select>
                </label>
                <label className="field anchor-target" id="proposal-field-proposal-type">
                  <span>{t("Loại đề tài")}</span>
                  <select disabled={!canEditAllFields} value={form.proposalTypeCode} onChange={(event) => setForm({ ...form, proposalTypeCode: event.target.value })}>
                    {catalogs.filter((item) => item.type === "proposal-type" && item.status === "active").map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}
                  </select>
                </label>
                <label className="field anchor-target" id="proposal-field-proposal-nature">
                  <span>{t("Tính chất đề tài")}</span>
                  <select disabled={!canEditAllFields} value={form.proposalNatureCode} onChange={(event) => setForm({ ...form, proposalNatureCode: event.target.value })}>
                    {catalogs.filter((item) => item.type === "proposal-nature" && item.status === "active").map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}
                  </select>
                </label>
              </div>
              <label className="field anchor-target" id="proposal-field-host-organization-unit">
                <span>{t("Đơn vị chủ trì")}</span>
                <select disabled={!canEditAllFields} value={form.hostOrganizationUnitId} onChange={(event) => setForm({ ...form, hostOrganizationUnitId: event.target.value })}>
                  {!unitOptions.some((unit) => unit.id === form.hostOrganizationUnitId) ? <option value={form.hostOrganizationUnitId}>{hostOrganizationLabel}</option> : null}
                  {unitOptions.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
                </select>
                {formError.hostOrganizationUnitId ? <span className="field-error">{formError.hostOrganizationUnitId}</span> : null}
              </label>
            </div>

            <div className="form-section-inline">
              <div className="section-mini-heading">{t("Chủ nhiệm, team và thời gian")}</div>
              <div className="form-grid two">
                <ProposalMembersEditor members={form.members ?? []} disabled={!canEditAllFields || isSaving} onChange={(members) => setForm({ ...form, members })} />
                <label className="field anchor-target" id="proposal-field-timeline">
                  <span>{t("Bắt đầu")}</span>
                  <input disabled={!canEditAllFields} type="date" value={form.startDate} onChange={(event) => setForm({ ...form, startDate: event.target.value })} />
                </label>
                <label className="field">
                  <span>{t("Kết thúc")}</span>
                  <input disabled={!canEditAllFields} type="date" value={form.endDate} onChange={(event) => setForm({ ...form, endDate: event.target.value })} />
                  {formError.endDate ? <span className="field-error">{formError.endDate}</span> : null}
                </label>
              </div>

              {proposal.members?.length ? (
                <ul className="participation-list">
                  {proposal.members.map((member, index) => (
                    <li className="participation-item" key={member.id ?? `${member.name}-${index}`}>
                      <span className="participation-name">{member.name}</span>
                      <ParticipationBadge role={member.participationRole} label={member.participationRoleLabel} />
                      <span className="record-meta">
                        {member.organization}
                        {" · "}
                        {member.isAccountLinked ? t("Đã liên kết tài khoản") : t("Người ngoài hệ thống")}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="form-section-inline">
              <div className="section-mini-heading">{t("Mục tiêu, tóm tắt và kinh phí")}</div>
              <label className="field anchor-target" id="proposal-field-objectives">
                <span>{t("Mục tiêu")}</span>
                <textarea disabled={!canEditAllFields} rows={3} value={form.objectives} onChange={(event) => setForm({ ...form, objectives: event.target.value })} />
              </label>
              <label className="field anchor-target" id="proposal-field-summary">
                <span>{t("Tóm tắt")}</span>
                <textarea disabled={!canEdit} rows={4} value={form.summary} onChange={(event) => setForm({ ...form, summary: event.target.value })} />
              </label>
              <label className="field anchor-target" id="proposal-field-budget">
                <span>{t("Kinh phí dự kiến")}</span>
                <input
                  disabled={!canEditAllFields}
                  inputMode="numeric"
                  value={formatVndNumber(form.budgetMetadata?.amount)}
                  onChange={(event) => {
                    const amount = parseVndNumber(event.target.value);
                    setForm({ ...form, budgetMetadata: { ...form.budgetMetadata, amount, currency: "VND" } });
                  }}
                />
                <span className="field-hint">
                  {budgetWords ? `${t("Bằng chữ:")} ${budgetWords}` : t("Nhập kinh phí để hệ thống tự chuyển thành chữ.")}
                </span>
              </label>
            </div>

            {!canEdit ? <p className="record-meta">{blockedProposalAction(capabilityState, "proposal.draft.update")?.reason ?? capabilityState.reason}</p> : null}
            {formError.submit ? <p className="form-error">{formError.submit}</p> : null}
            <div className="button-row">
              <button className="button primary" type="submit" disabled={!canEdit || isSaving}>
                <Save size={16} aria-hidden="true" />
                {isSaving ? t("Đang lưu") : isSupplementFlow ? t("Lưu bổ sung") : t("Lưu nháp")}
              </button>
              <Link className="button" href="/my-proposals">
                {t("Danh sách hồ sơ")}
              </Link>
            </div>
          </form>
        </SectionCard>
        ) : null}

        {showSection("overview") && showStaffProposalSummary ? (
          <SectionCard
            title={isInstitutional ? t("Thông tin chuyên môn đề tài") : t("Thông tin đề tài")}
            subtitle={isInstitutional ? t("Thông tin chỉ đọc phục vụ điều phối và thẩm định") : t("Thông tin chỉ đọc phục vụ kiểm tra và điều phối")}
          >
            <div className="meta-grid three">
              <div className="meta-item"><span className="meta-label">{t("Lĩnh vực")}</span><span className="meta-value">{researchFieldLabel}</span></div>
              <div className="meta-item"><span className="meta-label">{t("Loại đề tài")}</span><span className="meta-value">{proposalTypeLabel}</span></div>
              <div className="meta-item"><span className="meta-label">{t("Tính chất đề tài")}</span><span className="meta-value">{proposalNatureLabel || none}</span></div>
            </div>
            <div className="form-section-inline">
              <div className="section-mini-heading">{t("Mục tiêu")}</div>
              <p className="prose-block">{proposal.objectives || none}</p>
              <div className="section-mini-heading">{t("Tóm tắt")}</div>
              <p className="prose-block">{proposal.summary || none}</p>
            </div>
            <div className="form-section-inline">
              <div className="section-mini-heading">{t("Thành viên nhóm nghiên cứu")}</div>
              {proposal.members?.length ? (
                <ul className="participation-list">
                  {proposal.members.map((member, index) => (
                    <li className="participation-item" key={member.id ?? `${member.name}-${index}`}>
                      <span className="participation-name">{member.name}</span>
                      <ParticipationBadge role={member.participationRole} label={member.participationRoleLabel} />
                      <span className="record-meta">{member.organization}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="record-meta">{t("Chưa có thành viên.")}</p>}
            </div>
          </SectionCard>
        ) : null}

        {!isInstitutional ? publishedDecisionSection : null}
        {proposal.approvalDecision ? (
          <OfficialDecisionModal
            isOpen={showApprovalDecisionModal}
            onClose={() => setShowApprovalDecisionModal(false)}
            proposal={{
              ...proposal,
              decisions: [{
                id: proposal.id,
                decision: "approved",
                decisionLabel: proposal.publishedDecision?.decisionLabel ?? t("Phê duyệt"),
                decidedAt: proposal.approvalDecision.decidedAt,
                decidedByDisplayName: proposal.approvalDecision.decidedByDisplayName || undefined,
                decisionNumber: proposal.approvalDecision.decisionNumber
              }]
            }}
          />
        ) : null}

        {showSection("overview") && showManagementOfficerPanel ? (
          <ProposalManagementOfficerPanel
            proposalId={proposal.id}
            state={proposal.managementOfficer}
            contextVersion={proposal.viewerAuthorization?.contextVersion}
            canAssign={canPerformProposalAction(capabilityState, "proposal.management-officer.assign")}
            canRevoke={canPerformProposalAction(capabilityState, "proposal.management-officer.revoke")}
            onChanged={refreshWorkflowState}
          />
        ) : null}

        {!collapseSupplement && showSection("overview") && (proposal.supplementRequests?.length || canRequestSupplement || (!isParticipantViewer && shouldRenderAction("proposal.supplement.request"))) ? (
          <SectionCard title={t("Yêu cầu bổ sung")} subtitle={t("Lý do, hạn phản hồi và trạng thái xử lý của vòng bổ sung")}>
            {supplementContent}
          </SectionCard>
        ) : null}

        {showSection("overview") && ((collapseCompleteness && showCompletenessCheck) || (collapseSupplement && (proposal.supplementRequests?.length || canRequestSupplement || (!isParticipantViewer && shouldRenderAction("proposal.supplement.request"))))) ? (
          <div className="inst-completed-group">
            {collapseCompleteness && showCompletenessCheck ? (
              <details className="inst-completed-record">
                <summary>
                  <span>
                    {proposal.reviewWorkflow?.completenessChecked ? "✓ " : ""}
                    <strong>{t("Kiểm tra đầy đủ hồ sơ")}:</strong>{" "}
                    {proposal.reviewWorkflow?.completenessChecked
                      ? t("Đã xác nhận đạt yêu cầu")
                      : (blockedProposalAction(capabilityState, "proposal.completeness.check")?.reason || t("Chưa mở ở trạng thái hiện tại"))}
                  </span>
                  <span className="inst-rail-count">{t("Xem chi tiết")}</span>
                </summary>
                <div className="inst-completed-body">{completenessCheckContent}</div>
              </details>
            ) : null}
            {collapseSupplement && (proposal.supplementRequests?.length || canRequestSupplement || (!isParticipantViewer && shouldRenderAction("proposal.supplement.request"))) ? (
              <details className="inst-completed-record">
                <summary>
                  {proposal.supplementRequests?.length ? (
                    <>
                      <span>
                        ✓ <strong>{tf("Vòng yêu cầu bổ sung ({count} vòng):", { count: proposal.supplementRequests.length })}</strong>{" "}
                        &ldquo;{proposal.supplementRequests.at(-1)?.reason}&rdquo;
                      </span>
                      <span className="inst-rail-count">
                        {formatDate(proposal.supplementRequests.at(-1)?.resolvedAt || proposal.supplementRequests.at(-1)?.requestedAt || "", "")}
                      </span>
                    </>
                  ) : (
                    <>
                      <span>
                        <strong>{t("Yêu cầu bổ sung")}:</strong> {t("Chưa có yêu cầu bổ sung")}
                      </span>
                      <span className="inst-rail-count">{t("Xem chi tiết")}</span>
                    </>
                  )}
                </summary>
                <div className="inst-completed-body">{supplementContent}</div>
              </details>
            ) : null}
          </div>
        ) : null}

        {showSection("evaluation") && isCouncilSecretary ? <CouncilSecretaryPanel proposalId={proposal.id} proposalStatus={proposal.status} contextVersion={proposal.viewerAuthorization?.contextVersion} onChanged={() => void refreshWorkflowState()} /> : null}

        {showSection("evaluation") && showReviewForm && !isCouncilSecretary ? <ProposalReviewForm contextVersion={proposal.viewerAuthorization?.contextVersion} proposalId={proposal.id} onReviewSubmitted={() => void refreshWorkflowState()} canSubmitReview={canPerformProposalAction(capabilityState, "proposal.review.submit")} blockedReason={blockedProposalAction(capabilityState, "proposal.review.submit")?.reason ?? capabilityState.reason} /> : null}

        {showSection("routing") ? <RoutingStatus subjectType="proposal" subjectId={proposal.id} refreshKey={proposal.status} onChanged={() => void refreshWorkflowState()} /> : null}

        {showSection("evaluation") && showEvaluationProgress ? (
          <ProposalEvaluationPanel contextVersion={proposal.viewerAuthorization?.contextVersion} proposalId={proposal.id} proposalStatus={proposal.status} onWorkflowChange={refreshWorkflowState} canReadProgress={canReadReviewProgress} canAssignReviewers={canPerformProposalAction(capabilityState, "proposal.review.assign")} canConsolidate={canPerformProposalAction(capabilityState, "proposal.review.consolidate")} canFinalize={canPerformProposalAction(capabilityState, "proposal.review.finalize")} canSubmitPackage={canPerformProposalAction(capabilityState, "proposal.review.submit-package")} blockedReason={blockedProposalAction(capabilityState, "proposal.review.assign")?.reason ?? capabilityState.reason} consolidateBlockedReason={blockedProposalAction(capabilityState, "proposal.review.consolidate")?.reason ?? capabilityState.reason} finalizeBlockedReason={blockedProposalAction(capabilityState, "proposal.review.finalize")?.reason ?? capabilityState.reason} finalizeWorkflowBlocked={blockedProposalAction(capabilityState, "proposal.review.finalize")?.code === "WORKFLOW_STATE_DENIED"} submitPackageBlockedReason={blockedProposalAction(capabilityState, "proposal.review.submit-package")?.reason ?? capabilityState.reason} />
        ) : null}

        {/* Panel hội đồng tự ẩn khi backend trả 401/403 (người xem không lập, rà soát hay ký). */}
        {showSection("evaluation") && ["submitted", "resubmitted", "under_review"].includes(proposal.status) ? (
          <ProposalCouncilPanel
            proposalId={proposal.id}
            proposalInfo={{
              code: proposal.code,
              title: proposal.title,
              ownerDisplayName: proposal.ownerDisplayName,
              hostOrganizationUnitName: proposal.hostOrganizationUnitName,
              proposalTypeCode: proposal.proposalTypeCode,
              startDate: proposal.startDate
            }}
            onChanged={() => void refreshWorkflowState()}
          />
        ) : null}

        {decisionTab === "evaluation" ? decisionPanel : null}

        {showSection("files") ? (
        <SectionCard title={t("Tệp tài liệu")} subtitle={t("Theo dõi từng tài liệu bắt buộc và metadata nộp hồ sơ")}>
          {uploadError ? <p className="form-error">{uploadError}</p> : null}
          {attachmentError ? <p className="form-error">{attachmentError}</p> : null}

          <div className="document-groups">
            {documentGroups.map((group) => (
              <section className="document-box" key={group.code} aria-labelledby={`document-${group.code}`}>
                <div className="document-box-header">
                  <div>
                    <h3 className="anchor-target" id={`document-${group.code}`}>{group.label}</h3>
                    <p>
                      {group.description || (group.maxSizeMb === null ? "DOCX, PDF" : tf("{types} · tối đa {size}MB", { types: group.allowedMimeTypes.join(", "), size: group.maxSizeMb }))}
                    </p>
                  </div>
                  <StatusBadge status={group.attachments.length ? "active" : "draft"} />
                </div>

                {
                  <form className="document-upload-row" onSubmit={(event) => void handleUpload(event, group.code)}>
                    <label className="field">
                      <span>{t("Chọn tệp")}</span>
                      <input
                        disabled={!canUpload}
                        key={fileInputKeys[group.code] ?? 0}
                        type="file"
                        accept={group.allowedMimeTypes.join(",")}
                        onChange={(event) => setUploadFiles((current) => ({ ...current, [group.code]: event.target.files?.[0] ?? null }))}
                      />
                    </label>
                    <label className="field">
                      <span>{t("Mô tả tài liệu")}</span>
                      <input
                        disabled={!canUpload}
                        maxLength={500}
                        value={uploadDescriptions[group.code] ?? ""}
                        onChange={(event) => setUploadDescriptions((current) => ({ ...current, [group.code]: event.target.value }))}
                        placeholder={t("Mô tả ngắn cho tệp")}
                      />
                    </label>
                    <button className="button" type="submit" disabled={!canUpload || isUploading || unsaved} title={!canUpload ? blockedProposalAction(capabilityState, "file.upload")?.reason ?? capabilityState.reason : undefined}>
                      <UploadCloud size={16} aria-hidden="true" />
                      {isUploading ? t("Đang tải") : t("Tải tệp")}
                    </button>
                  </form>
                }
                {!canUpload ? <p className="record-meta">{blockedProposalAction(capabilityState, "file.upload")?.reason ?? capabilityState.reason}</p> : null}

                {group.attachments.length ? (
                  <>
                    <div className="table-wrap document-table-wrap">
                      <table className="data-table document-table">
                        <thead>
                          <tr>
                            <th>{t("Tên tệp")}</th>
                            <th>{t("Mô tả tài liệu")}</th>
                            <th>{t("Kích thước")}</th>
                            <th>{t("Người tải lên")}</th>
                            <th>{t("Thời gian nộp")}</th>
                            <th>{t("Thao tác")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.attachments.map((attachment) => (
                            <tr key={attachment.id}>
                              <td>
                                <span className="record-title">{attachment.fileName}</span>{attachment.version ? <span className="muted"> v{attachment.version}</span> : null}
                              </td>
                              <td>{attachment.description || t("Chưa có mô tả")}</td>
                              <td>{formatBytes(attachment.sizeBytes)}</td>
                              <td>{getAttachmentUploaderName(attachment)}</td>
                              <td>{formatDate(attachment.createdAt, none)}</td>
                              <td>
                                <div className="file-actions compact-actions">
                                  <a
                                    className="button icon-button"
                                    href={getProposalAttachmentDownloadUrl(attachment.id)}
                                    title={t("Tải xuống")}
                                    aria-label={tf("Tải xuống {name}", { name: attachment.fileName })}
                                  >
                                    <Download size={16} aria-hidden="true" />
                                  </a>
                                  {attachment.canEdit ? (
                                    <button
                                      className="button icon-button"
                                      type="button"
                                      title={t("Chỉnh sửa mô tả")}
                                      aria-label={`Chỉnh sửa mô tả ${attachment.fileName}`}
                                      onClick={() => startEditingAttachment(attachment.id, attachment.description)}
                                    >
                                      <Pencil size={16} aria-hidden="true" />
                                    </button>
                                  ) : null}
                                  {attachment.canDelete ? (
                                    <button
                                      className="button icon-button danger"
                                      type="button"
                                      title={t("Xóa tài liệu")}
                                      aria-label={`Xóa tài liệu ${attachment.fileName}`}
                                      disabled={deletingAttachmentId === attachment.id}
                                      onClick={() => void handleDeleteAttachment(attachment.id, attachment.fileName)}
                                    >
                                      <Trash2 size={16} aria-hidden="true" />
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="mobile-list document-mobile-list">
                      {group.attachments.map((attachment) => (
                        <article className="file-item" key={attachment.id}>
                          <span className="file-icon">
                            <FileText size={17} aria-hidden="true" />
                          </span>
                          <div>
                            <span className="record-title">{attachment.fileName}</span>{attachment.version ? <span className="muted"> v{attachment.version}</span> : null}
                            <dl className="document-meta-list">
                              <div>
                                <dt>{t("Mô tả tài liệu")}</dt>
                                <dd>{attachment.description || t("Chưa có mô tả")}</dd>
                              </div>
                              <div>
                                <dt>{t("Kích thước")}</dt>
                                <dd>{formatBytes(attachment.sizeBytes)}</dd>
                              </div>
                              <div>
                                <dt>{t("Người tải lên")}</dt>
                                <dd>{getAttachmentUploaderName(attachment)}</dd>
                              </div>
                              <div>
                                <dt>{t("Thời gian nộp")}</dt>
                                <dd>{formatDate(attachment.createdAt, none)}</dd>
                              </div>
                            </dl>
                          </div>
                          <div className="file-actions">
                            <a
                              className="button icon-button"
                              href={getProposalAttachmentDownloadUrl(attachment.id)}
                              title={t("Tải xuống")}
                              aria-label={tf("Tải xuống {name}", { name: attachment.fileName })}
                            >
                              <Download size={16} aria-hidden="true" />
                            </a>
                            {attachment.canEdit ? (
                              <button
                                className="button icon-button"
                                type="button"
                                title={t("Chỉnh sửa mô tả")}
                                aria-label={`Chỉnh sửa mô tả ${attachment.fileName}`}
                                onClick={() => startEditingAttachment(attachment.id, attachment.description)}
                              >
                                <Pencil size={16} aria-hidden="true" />
                              </button>
                            ) : null}
                            {attachment.canDelete ? (
                              <button
                                className="button icon-button danger"
                                type="button"
                                title={t("Xóa tài liệu")}
                                aria-label={`Xóa tài liệu ${attachment.fileName}`}
                                disabled={deletingAttachmentId === attachment.id}
                                onClick={() => void handleDeleteAttachment(attachment.id, attachment.fileName)}
                              >
                                <Trash2 size={16} aria-hidden="true" />
                              </button>
                            ) : null}
                          </div>
                        </article>
                      ))}
                    </div>
                  </>
                ) : (
                  <EmptyState title={t("Chưa có tài liệu")} message={tf("{label} chưa được tải lên.", { label: group.label })} />
                )}
              </section>
            ))}
          </div>

          {editingAttachmentId ? (
            <form className="attachment-edit-row standalone" onSubmit={(event) => void handleUpdateAttachmentDescription(event, editingAttachmentId)}>
              <label className="field">
                <span>{t("Mô tả tài liệu")}</span>
                <textarea rows={3} maxLength={500} value={editDescription} onChange={(event) => setEditDescription(event.target.value)} />
              </label>
              <div className="button-row compact-actions">
                <button className="button primary" type="submit" disabled={updatingAttachmentId === editingAttachmentId}>
                  <Save size={16} aria-hidden="true" />
                  {updatingAttachmentId === editingAttachmentId ? t("Đang lưu") : t("Lưu mô tả")}
                </button>
                <button
                  className="button"
                  type="button"
                  onClick={() => {
                    setEditingAttachmentId("");
                    setEditDescription("");
                  }}
                >
                  <X size={16} aria-hidden="true" />
                  {t("Hủy")}
                </button>
              </div>
            </form>
          ) : null}
        </SectionCard>
        ) : null}

        {showSection("files") && proposal.versions?.length ? <SectionCard title={t("Phiên bản đã nộp")} subtitle={t("Nội dung đã khóa được giữ nguyên")}><div>{proposal.versions.map((version) => <details key={version.id}><summary>{tf("Phiên bản {version} — {time}", { version: version.version, time: formatDate(version.submittedAt, none) })}</summary><h3>{version.content.title}</h3><p style={{ whiteSpace: "pre-wrap" }}>{version.content.objectives}</p><p style={{ whiteSpace: "pre-wrap" }}>{version.content.summary}</p><ul>{version.content.attachments?.map((file) => <li key={file.id}><a href={getProposalAttachmentDownloadUrl(file.id)}>{file.fileName}</a></li>)}</ul></details>)}</div></SectionCard> : null}

        {showSection("files") && (evaluationFiles.length || canUploadMeetingMaterial) ? (
          <SectionCard title={t("Tệp hành chính đánh giá")} subtitle={t("Tài liệu họp và biên bản họp hội đồng; tệp đã tải được giữ nguyên")}>
            {canUploadMeetingMaterial ? <EvaluationFileUpload proposalId={proposal.id} contextVersion={proposal.viewerAuthorization?.contextVersion} purpose="MEETING_MATERIAL" label="Tài liệu họp" onUploaded={() => void refreshWorkflowState()} /> : null}
            {evaluationFiles.length ? (
              <ul className="timeline">
                {evaluationFiles.map((attachment) => (
                  <li className="timeline-item" key={attachment.id}>
                    <span className="timeline-dot" />
                    <div>
                      <p className="timeline-title">
                        <a href={getProposalAttachmentDownloadUrl(attachment.id)} aria-label={tf("Tải xuống {name}", { name: attachment.fileName })}>{attachment.fileName}</a>
                        {attachment.version ? <span className="muted"> v{attachment.version}</span> : null}
                      </p>
                      <p className="timeline-meta">{t(EVALUATION_FILE_LABELS[attachment.requirementCode || attachment.filePurpose || ""] ?? "")} · {getAttachmentUploaderName(attachment)} · {formatDate(attachment.createdAt, none)}{attachment.description ? ` · ${attachment.description}` : ""}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <EmptyState title={t("Chưa có tệp hành chính")} message={t("Tài liệu họp sẽ hiện ở đây sau khi tải lên.")} />}
          </SectionCard>
        ) : null}
      </div>

      <div className={isInstitutional ? "grid detail-rail" : "grid"}>
        {isInstitutional && canSeeFacts ? (
          <SectionCard title={t("Thông tin chính")}>
            <dl className="inst-facts-list">
              {(proposal.ownerDisplayName || proposal.ownerId) ? <Fact label={t("Chủ nhiệm (PI)")}>{proposal.ownerDisplayName || proposal.ownerId}</Fact> : null}
              <Fact label={t("Đơn vị chủ trì")}>{proposal.hostOrganizationUnitName || hostOrganizationLabel}</Fact>
              {officerName ? <Fact label={t("Chuyên viên QLKH")}>{officerName}</Fact> : null}
              <Fact label={t("Thời gian thực hiện")}>
                {proposal.startDate || proposal.endDate ? `${proposal.startDate ? formatIntakeDate(proposal.startDate) : "…"} – ${proposal.endDate ? formatIntakeDate(proposal.endDate) : "…"}` : none}
              </Fact>
              <Fact label={t("Kinh phí dự kiến")}>{proposal.budgetMetadata?.amount ? `${formatVndNumber(proposal.budgetMetadata.amount)} VND` : none}</Fact>
              <Fact label={t("Ngày nộp")}>{proposal.submittedAt ? formatDate(proposal.submittedAt, none) : t("Chưa nộp")}</Fact>
              {proposal.intakePeriodTitle ? <Fact label={t("Đợt tiếp nhận")}>{proposal.intakePeriodTitle}</Fact> : null}
            </dl>
          </SectionCard>
        ) : null}
        {showSubmitPanel ? (
        <SectionCard title={t("Nộp chính thức")} subtitle={t("Xác nhận khi hồ sơ đã đủ điều kiện")}>
          <div className="submit-panel">
            {readiness?.ready ? (
              <p className="state-message success compact-state">
                <CheckCircle2 size={16} aria-hidden="true" /> {t("Hồ sơ đã đủ điều kiện nộp.")}
              </p>
            ) : (
              <div className="readiness-list compact-readiness">
                <strong>{t("Còn thiếu")}</strong>
                {(readiness?.missingFields.length || 0) + (readiness?.missingFiles.length || 0) === 0 ? (
                  <span className="record-meta">{t("Đang kiểm tra điều kiện.")}</span>
                ) : null}
                {readiness?.missingFields.map((item) => (
                  <span key={item.code}>{tf("Dữ liệu: {label}", { label: item.label })}</span>
                ))}
                {readiness?.missingFiles.map((item) => (
                  <span key={item.code}>{tf("Tài liệu: {label}", { label: item.label })}</span>
                ))}
                {readiness?.blockers?.map((item) => (
                  <span key={item.code}>{tf("Đợt: {label}", { label: item.label })}</span>
                ))}
              </div>
            )}
            {readiness?.submitBlockedReason ? <p className="state-message compact-state">{readiness.submitBlockedReason}</p> : null}
            <button
              className="button primary submit-button"
              type="button"
              disabled={!canSubmit || isSubmitting || isResubmitting || isSaving || isUploading || unsaved || !readiness?.ready}
              onClick={() => void (isSupplementFlow ? handleResubmit() : handleSubmit())}
            >
              <Send size={16} aria-hidden="true" />
              {isSubmitting || isResubmitting ? t("Đang nộp") : isSupplementFlow ? t("Nộp lại hồ sơ") : t("Nộp chính thức")}
            </button>
          </div>
          {!canSubmit ? <p className="record-meta">{blockedProposalAction(capabilityState, "proposal.submit")?.reason ?? capabilityState.reason}</p> : null}
        </SectionCard>
        ) : null}

        {/* Backend bỏ `history` với người đánh giá (ẩn danh hai chiều) — không hiện khối rỗng gây hiểu nhầm. */}
        {proposal.history ? (
          isInstitutional ? (
            <SectionCard
              title={t("Lịch sử xử lý")}
              action={reversedHistory && reversedHistory.length ? <span className="inst-rail-count">{tf("{count} mốc chính", { count: reversedHistory.length })}</span> : undefined}
            >
              {reversedHistory && reversedHistory.length ? (
                <>
                <ol className="inst-v-timeline inst-timeline-steps" id="proposal-history">
                  {(showAllHistory ? reversedHistory : reversedHistory.slice(0, 5)).map((event) => (
                    <li className="inst-vt-item is-done" key={event.id}>
                      <p className="inst-vt-title">
                        {event.note || event.toStatus}
                        {event.submissionVersion ? ` — ${tf("Phiên bản nộp {version}", { version: event.submissionVersion })}` : ""}
                      </p>
                      <p className="inst-vt-meta">
                        {getSubmissionActorName(event)} · {formatDate(event.submittedAt)}
                      </p>
                    </li>
                  ))}
                </ol>
                {reversedHistory.length > 5 ? (
                  <button type="button" className="button" aria-expanded={showAllHistory} aria-controls="proposal-history" onClick={() => setShowAllHistory(!showAllHistory)}>
                    {showAllHistory ? t("Thu gọn") : tf("Xem tất cả ({count})", { count: reversedHistory.length })}
                  </button>
                ) : null}
                </>
              ) : (
                <EmptyState title={t("Chưa có lịch sử nộp")} message={t("Lịch sử sẽ xuất hiện khi hồ sơ được nộp chính thức.")} />
              )}
            </SectionCard>
          ) : (
            <SectionCard title={t("Lịch sử hồ sơ")} subtitle={t("Lịch sử nộp và thay đổi trạng thái chính")}>
              {proposal.history.length ? (
                <div className="table-wrap timeline-table-wrap">
                  <table className="data-table timeline-table">
                    <thead>
                      <tr>
                        <th>Người thực hiện</th>
                        <th>Thời gian</th>
                        <th>{t("Nội dung")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {proposal.history.map((event) => (
                        <tr key={event.id}>
                          <td>{getSubmissionActorName(event)}</td>
                          <td>{formatDate(event.submittedAt)}</td>
                          <td>{event.note || event.toStatus}{event.submissionVersion ? ` — ${tf("Phiên bản nộp {version}", { version: event.submissionVersion })}` : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState title={t("Chưa có lịch sử nộp")} message={t("Lịch sử sẽ xuất hiện khi hồ sơ được nộp chính thức.")} />
              )}
            </SectionCard>
          )
        ) : null}
      </div>
    </div>
    </div>
  );
}
