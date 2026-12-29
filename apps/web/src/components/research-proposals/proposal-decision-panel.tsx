"use client";

import { useEffect, useState } from "react";
import type { ViewerAuthorizationV1 } from "@rtms/permissions";
import { CheckCircle2, FileText, XCircle } from "lucide-react";
import { OfficialDecisionModal } from "@/components/research-proposals/official-decision-modal";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { AttachmentList } from "@/components/ui/attachment-list";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useUiTheme } from "@/lib/ui-theme";
import { StatusBadge } from "@/components/ui/status-badge";
import { decideProposal, isNotEntitled, loadProposalDecisionPackage, type ProposalDecisionPackage } from "@/lib/proposal-evaluations-api";
import { getProposalAttachmentDownloadUrl } from "@/lib/research-proposals-api";
import { useI18n } from "@/lib/i18n";
import { formatVndNumber, parseVndNumber } from "@/lib/vietnamese-currency";
import { INSTITUTION_SHORT_NAME } from "@/lib/institution";

function formatDate(value: string, none = "Chưa có") {
  return value ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : none;
}

type ProposalDecisionInfo = {
  id: string;
  code?: string | null;
  title: string;
  proposalTypeCode?: string | null;
  researchFieldCode?: string | null;
  ownerDisplayName?: string | null;
  hostOrganizationUnitName?: string | null;
  hostOrganizationUnitId?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  budgetMetadata?: {
    amount?: number | string | null;
    approvedAmount?: number | null;
    currency?: string | null;
    note?: string | null;
  } | null;
};

export function ProposalDecisionPanel({ proposalId, proposalInfo, onDecision, canDecide, blockedReason, contextVersion }: { proposalId: string; proposalInfo?: ProposalDecisionInfo; onDecision: () => void; canDecide: boolean; blockedReason: string; contextVersion?: ViewerAuthorizationV1["contextVersion"] }) {
  const { t, tf } = useI18n();
  const confirm = useConfirm();
  const isWorkbench = useUiTheme() === "workbench";
  const none = t("Chưa có");
  const [decisionPackage, setDecisionPackage] = useState<ProposalDecisionPackage | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [note, setNote] = useState("");
  const [publicSummary, setPublicSummary] = useState("");
  const [requiredFollowUp, setRequiredFollowUp] = useState("");
  const [approvedAmount, setApprovedAmount] = useState<number | undefined>(undefined);
  const [decisionNumber, setDecisionNumber] = useState("");
  const [showDecisionModal, setShowDecisionModal] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyDecision, setBusyDecision] = useState<"" | "approve" | "reject">("");

  async function refresh() {
    try {
      setDecisionPackage(await loadProposalDecisionPackage(proposalId));
      setState("ready");
    } catch (error) {
      if (isNotEntitled(error)) {
        setState("forbidden");
        return;
      }
      setLoadError(error instanceof Error ? error.message : t("Không tải được hồ sơ trình phê duyệt."));
      setState("error");
    }
  }

  useEffect(() => {
    void refresh();
  }, [proposalId]);

  if (state === "loading") {
    return <p className="state-message">{t("Đang tải hồ sơ chờ quyết định...")}</p>;
  }

  if (state === "error") {
    return <p className="state-message error">{loadError}</p>;
  }

  if (state === "forbidden" || !decisionPackage) {
    return <SectionCard title={t("Quyết định phê duyệt")} subtitle={t("Giám đốc phê duyệt hoặc từ chối đề tài cùng kinh phí")}><button className="button primary" type="button" disabled title={blockedReason}>{t("Phê duyệt")}</button><p className="record-meta">{blockedReason}</p></SectionCard>;
  }

  const { conflict, evaluationSummary, progress } = decisionPackage;

  async function handleDecide(decision: "approve" | "reject") {
    setError("");
    setMessage("");

    if (decision === "reject" && !note.trim()) {
      setError(t("Nhập lý do khi không phê duyệt hồ sơ."));
      return;
    }
    if (!contextVersion) {
      setError(t("Không xác định được phiên bản quyền của hồ sơ. Vui lòng tải lại."));
      return;
    }
    const packageRevision = decisionPackage?.packageRevision ?? 0;

    const confirmText =
      decision === "approve"
        ? "Phê duyệt hồ sơ này? Hồ sơ sẽ chuyển sang trạng thái đã duyệt."
        : "Không phê duyệt hồ sơ này? Quyết định và lý do sẽ được lưu vào lịch sử.";
    const accepted = isWorkbench
      ? await confirm(confirmText, decision === "approve" ? { confirmLabel: "Phê duyệt" } : { confirmLabel: "Không phê duyệt", tone: "danger" })
      : window.confirm(t(confirmText));
    if (!accepted) {
      return;
    }

    setBusyDecision(decision);
    try {
      const result = await decideProposal(proposalId, decision, note.trim(), packageRevision, contextVersion, {
        publicSummary: publicSummary.trim(),
        requiredFollowUp: requiredFollowUp.trim(),
        ...(decision === "approve" && approvedAmount !== undefined ? { approvedAmount } : {}),
        ...(decision === "approve" && decisionNumber.trim() ? { decisionNumber: decisionNumber.trim() } : {})
      });
      setMessage(tf("Đã ghi nhận quyết định: {decision}.", { decision: result.decision.decisionLabel }));
      setNote("");
      setPublicSummary("");
      setRequiredFollowUp("");
      setApprovedAmount(undefined);
      setDecisionNumber("");
      await refresh();
      onDecision();
    } catch (thrown) {
      const code = (thrown as { code?: string }).code;
      if (code === "PACKAGE_CONTEXT_MISMATCH" || code === "CONTEXT_VERSION_MISMATCH") {
        setError(t("Hồ sơ hoặc gói đánh giá vừa thay đổi và đã được tải lại. Vui lòng xem lại trước khi quyết định."));
        onDecision();
        await refresh();
        return;
      }
      setError(thrown instanceof Error ? thrown.message : t("Không thể ghi nhận quyết định."));
    } finally {
      setBusyDecision("");
    }
  }

  const numberField = (
        <label className="field">
          <span>{t("Số quyết định (không bắt buộc; để trống để hệ thống tự động cấp)")}</span>
          <input
            maxLength={60}
            placeholder={tf("Ví dụ: {example}", { example: `102/QĐ-${INSTITUTION_SHORT_NAME}` })}
            value={decisionNumber}
            onChange={(event) => setDecisionNumber(event.target.value)}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>
  );
  const noteField = (
        <label className="field">
          <span>{t("Ý kiến quyết định nội bộ, không công bố (bắt buộc khi không phê duyệt)")}</span>
          <textarea
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>
  );
  const summaryField = (
        <label className="field">
          <span>{t("Tóm tắt công bố cho chủ nhiệm và thành viên (không bắt buộc)")}</span>
          <textarea
            rows={3}
            maxLength={5000}
            value={publicSummary}
            onChange={(event) => setPublicSummary(event.target.value)}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>
  );
  const followUpField = (
        <label className="field">
          <span>{t("Yêu cầu tiếp theo (không bắt buộc)")}</span>
          <textarea
            rows={2}
            maxLength={5000}
            value={requiredFollowUp}
            onChange={(event) => setRequiredFollowUp(event.target.value)}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>
  );
  const amountField = (
        <label className="field">
          <span>{t("Kinh phí phê duyệt (đồng; để trống thì giữ kinh phí dự kiến của hồ sơ)")}</span>
          <input
            inputMode="numeric"
            value={formatVndNumber(approvedAmount)}
            onChange={(event) => setApprovedAmount(parseVndNumber(event.target.value))}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>
  );

  return (
    <SectionCard
      title={t("Quyết định phê duyệt")}
      subtitle={t("Kết quả đánh giá, bản tổng hợp và quyết định của Giám đốc")}
      action={<StatusBadge status={decisionPackage.proposalStatus} />}
    >
      <div className="meta-grid">
        <div className="meta-item">
          <span className="meta-label">{t("Phiếu đánh giá đã gửi")}</span>
          <span className="meta-value">
            {progress.submittedCount}/{progress.scoringMemberCount ?? progress.activeAssignmentCount}
          </span>
          {progress.declinedCount ? <span className="record-meta">{tf("Từ chối lời mời: {count}.", { count: progress.declinedCount })}</span> : null}
        </div>
        <div className="meta-item">
          <span className="meta-label">{t("Điểm trung bình")}</span>
          <span className="meta-value">
            {progress.averageTotalScore == null ? t("Ẩn theo chính sách") : `${progress.averageTotalScore}/${progress.maxTotalScore}`}
          </span>
        </div>
        <div className="meta-item">
          <span className="meta-label">{t("Tài liệu đính kèm")}</span>
          <span className="meta-value">{decisionPackage.attachmentCount}</span>
        </div>
        <div className="meta-item">
          <span className="meta-label">{t("Tờ trình")}</span>
          <span className="meta-value">{decisionPackage.approval ? `${decisionPackage.approval.statusLabel} · ${decisionPackage.approval.stageLabel}` : t("Chưa có tờ trình")}</span>
        </div>
        <div className="meta-item">
          <span className="meta-label">{t("Kết luận tổng hợp")}</span>
          <span className="meta-value">{evaluationSummary?.recommendationLabel || t("Chưa tổng hợp")}</span>
        </div>
      </div>

      {conflict.conflicted ? (
        <p className="state-message warning" role="status">
          {conflict.viewerMessage}
        </p>
      ) : null}

      {decisionPackage.attachments.length ? (
        <div className="form-section-inline">
          <div className="section-mini-heading">{t("Tệp của hồ sơ")}</div>
          {isWorkbench ? <AttachmentList files={decisionPackage.attachments.map((file) => ({ ...file, note: [file.filePurpose === "COUNCIL_MINUTES" ? t("Biên bản họp hội đồng") : file.filePurpose === "MEETING_MATERIAL" ? t("Tài liệu họp") : "", `v${file.version}`].filter(Boolean).join(" · ") }))} /> : <ul className="plain-list">
            {decisionPackage.attachments.map((file) => (
              <li key={file.id}>
                <a href={getProposalAttachmentDownloadUrl(file.id)}>{file.fileName}</a>
                <span className="record-meta">
                  {" "}{file.filePurpose === "COUNCIL_MINUTES" ? `· ${t("Biên bản họp hội đồng")} ` : file.filePurpose === "MEETING_MATERIAL" ? `· ${t("Tài liệu họp")} ` : ""}· v{file.version} · {file.sizeBytes < 1024 ? `${file.sizeBytes} B` : `${Math.round(file.sizeBytes / 1024)} KB`} · {formatDate(file.createdAt, none)}
                </span>
              </li>
            ))}
          </ul>}
        </div>
      ) : null}

      {evaluationSummary ? (
        <div className="form-section-inline">
          <div className="section-mini-heading">{t("Bản tổng hợp đánh giá")}</div>
          <p className="record-title">{evaluationSummary.summary}</p>
          <p className="record-meta">
            {evaluationSummary.updatedByDisplayName || t("Chuyên viên quản lý khoa học")} · {tf("Chuyển trình {time}", { time: formatDate(evaluationSummary.markedReadyAt, none) })}
          </p>
        </div>
      ) : (
        <EmptyState title={t("Chưa có tổng hợp kết quả")} message={t("Chuyên viên quản lý khoa học cần tổng hợp kết quả trước khi trình phê duyệt.")} />
      )}

      {decisionPackage.reviews.length ? (
        <div className="form-section-inline">
          <div className="section-mini-heading">{t("Nhận xét của người đánh giá")}</div>
          <div className="timeline">
            {decisionPackage.reviews.map((review) => (
              <article className="timeline-item" key={review.id}>
                <span className="timeline-dot" />
                <div>
                  <p className="timeline-title">
                    {tf("{name} · {score}/{max} điểm", { name: review.reviewerDisplayName, score: review.totalScore ?? "", max: review.maxTotalScore })}
                  </p>
                  <p className="timeline-meta">
                    {review.recommendationLabel} · {formatDate(review.submittedAt, none)}
                  </p>
                  <p className="timeline-meta">{review.comment}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      ) : null}

      {decisionPackage.decisions.length ? (
        <div className="form-section-inline">
          <div className="section-mini-heading">{t("Quyết định đã ban hành")}</div>
          <div className="timeline">
            {decisionPackage.decisions.map((decision) => (
              <article className="timeline-item" key={decision.id}>
                <span className="timeline-dot" />
                <div>
                  <p className="timeline-title">{decision.decisionLabel}</p>
                  {decision.decisionNumber ? <p className="timeline-meta">{t("Số quyết định:")} <span className="doc-number">{decision.decisionNumber}</span></p> : null}
                  <p className="timeline-meta">
                    {decision.decidedByDisplayName || t("Lãnh đạo")} · {formatDate(decision.decidedAt, none)}
                  </p>
                  {decision.note ? <p className="timeline-meta">{decision.note}</p> : null}
                </div>
              </article>
            ))}
          </div>
          {proposalInfo && decisionPackage.decisions.some((decision) => decision.decision === "approved") ? (
            <div className="button-row" style={{ marginTop: 12 }}>
              <button className="button secondary" type="button" onClick={() => setShowDecisionModal(true)}>
                <FileText size={16} aria-hidden="true" />
                {t("Xem & Xuất QĐ phê duyệt (QĐ 4626)")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Workbench đặt panel ở tab Tổng quan: đã ban hành quyết định thì không còn form bị khoá. */}
      {isWorkbench && decisionPackage.decisions.length && !decisionPackage.canDecide ? (
        message ? <p className="state-message success">{message}</p> : null
      ) : (
      <form className="admin-form compact-form" onSubmit={(event) => event.preventDefault()}>
        {isWorkbench ? (
          <>
            <fieldset className="inst-group"><legend>{t("Thông tin quyết định")}</legend>{numberField}{amountField}</fieldset>
            <fieldset className="inst-group"><legend>{t("Ý kiến nội bộ")}</legend>{noteField}</fieldset>
            <fieldset className="inst-group"><legend>{t("Nội dung công bố")}</legend>{summaryField}{followUpField}</fieldset>
          </>
        ) : <>{numberField}{noteField}{summaryField}{followUpField}{amountField}</>}

        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="state-message success">{message}</p> : null}

        <div className="button-row">
          <button
            className="button primary"
            type="button"
            disabled={!canDecide || !contextVersion || !decisionPackage.canDecide || busyDecision !== ""}
            onClick={() => void handleDecide("approve")}
          >
            <CheckCircle2 size={16} aria-hidden="true" />
            {busyDecision === "approve" ? t("Đang xử lý") : t("Phê duyệt")}
          </button>
          <button
            className="button danger"
            type="button"
            disabled={!canDecide || !contextVersion || !decisionPackage.canDecide || busyDecision !== ""}
            onClick={() => void handleDecide("reject")}
          >
            <XCircle size={16} aria-hidden="true" />
            {busyDecision === "reject" ? t("Đang xử lý") : t("Không phê duyệt")}
          </button>
        </div>
        {(!canDecide || !decisionPackage.canDecide) ? (
          <p className="record-meta">
            {blockedReason || tf("Hồ sơ đang ở trạng thái \"{status}\"{approval} nên chưa thể ra quyết định phê duyệt.", { status: decisionPackage.proposalStatusLabel, approval: decisionPackage.approval ? tf(", tờ trình: {state} ({stage})", { state: decisionPackage.approval.statusLabel, stage: decisionPackage.approval.stageLabel }) : "" })}
          </p>
        ) : null}
      </form>
      )}
      {proposalInfo ? (
        <OfficialDecisionModal
          isOpen={showDecisionModal}
          onClose={() => setShowDecisionModal(false)}
          proposal={{ ...proposalInfo, decisions: decisionPackage.decisions }}
        />
      ) : null}
    </SectionCard>
  );
}
