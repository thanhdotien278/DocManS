"use client";

import { useEffect, useState } from "react";
import type { ViewerAuthorizationV1 } from "@rtms/permissions";
import { CheckCircle2, FileText, XCircle } from "lucide-react";
import { OfficialDecisionModal } from "@/components/research-proposals/official-decision-modal";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { decideProposal, isNotEntitled, loadProposalDecisionPackage, type ProposalDecisionPackage } from "@/lib/proposal-evaluations-api";
import { getProposalAttachmentDownloadUrl } from "@/lib/research-proposals-api";
import { formatVndNumber, parseVndNumber } from "@/lib/vietnamese-currency";
import { INSTITUTION_SHORT_NAME } from "@/lib/institution";

function formatDate(value: string) {
  return value ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "Chưa có";
}

/**
 * ST-3.5 — the approval authority's decision package and approve/reject action.
 *
 * The package is a single authority-scoped read: reviews, consolidated outcome, file count and the
 * workflow trail behind them. A conflict is shown with its reason rather than silently hiding the
 * buttons (UX-DR27), and the backend re-checks authority, state and conflict on the action itself.
 */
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
      // Only leadership gets the authority read model; anything else is a real failure to report.
      if (isNotEntitled(error)) {
        setState("forbidden");
        return;
      }
      setLoadError(error instanceof Error ? error.message : "Không tải được hồ sơ trình phê duyệt.");
      setState("error");
    }
  }

  useEffect(() => {
    void refresh();
  }, [proposalId]);

  if (state === "loading") {
    return <p className="state-message">Đang tải hồ sơ chờ quyết định...</p>;
  }

  if (state === "error") {
    return <p className="state-message error">{loadError}</p>;
  }

  if (state === "forbidden" || !decisionPackage) {
    return <SectionCard title="Quyết định phê duyệt" subtitle="Giám đốc phê duyệt hoặc từ chối đề tài cùng kinh phí"><button className="button primary" type="button" disabled title={blockedReason}>Phê duyệt</button><p className="record-meta">{blockedReason}</p></SectionCard>;
  }

  const { conflict, evaluationSummary, progress } = decisionPackage;

  async function handleDecide(decision: "approve" | "reject") {
    setError("");
    setMessage("");

    if (decision === "reject" && !note.trim()) {
      setError("Nhập lý do khi không phê duyệt hồ sơ.");
      return;
    }
    if (!contextVersion) {
      setError("Không xác định được phiên bản quyền của hồ sơ. Vui lòng tải lại.");
      return;
    }
    const packageRevision = decisionPackage?.packageRevision ?? 0;

    const confirmText =
      decision === "approve"
        ? "Phê duyệt hồ sơ này? Hồ sơ sẽ chuyển sang trạng thái đã duyệt."
        : "Không phê duyệt hồ sơ này? Quyết định và lý do sẽ được lưu vào lịch sử.";
    if (!window.confirm(confirmText)) {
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
      setMessage(`Đã ghi nhận quyết định: ${result.decision.decisionLabel}.`);
      setNote("");
      setPublicSummary("");
      setRequiredFollowUp("");
      setApprovedAmount(undefined);
      setDecisionNumber("");
      await refresh();
      onDecision();
    } catch (thrown) {
      // Gói hoặc phiên bản hồ sơ đổi sau khi tải: báo trước, nhờ trang cha nạp lại contextVersion, tải lại gói;
      // nội dung đã nhập được giữ để GĐ xem lại rồi quyết định.
      const code = (thrown as { code?: string }).code;
      if (code === "PACKAGE_CONTEXT_MISMATCH" || code === "CONTEXT_VERSION_MISMATCH") {
        setError("Hồ sơ hoặc gói đánh giá vừa thay đổi và đã được tải lại. Vui lòng xem lại trước khi quyết định.");
        onDecision();
        await refresh();
        return;
      }
      setError(thrown instanceof Error ? thrown.message : "Không thể ghi nhận quyết định.");
    } finally {
      setBusyDecision("");
    }
  }

  return (
    <SectionCard
      title="Quyết định phê duyệt"
      subtitle="Kết quả đánh giá, bản tổng hợp và quyết định của Giám đốc"
      action={<StatusBadge status={decisionPackage.proposalStatus} />}
    >
      <div className="meta-grid">
        <div className="meta-item">
          <span className="meta-label">Phiếu đánh giá đã gửi</span>
          <span className="meta-value">
            {progress.submittedCount}/{progress.activeAssignmentCount}
          </span>
        </div>
        <div className="meta-item">
          <span className="meta-label">Điểm trung bình</span>
          <span className="meta-value">
            {progress.averageTotalScore == null ? "Ẩn theo chính sách" : `${progress.averageTotalScore}/${progress.maxTotalScore}`}
          </span>
        </div>
        <div className="meta-item">
          <span className="meta-label">Tài liệu đính kèm</span>
          <span className="meta-value">{decisionPackage.attachmentCount}</span>
        </div>
        <div className="meta-item">
          <span className="meta-label">Tờ trình</span>
          <span className="meta-value">{decisionPackage.approval ? `${decisionPackage.approval.statusLabel} · ${decisionPackage.approval.stageLabel}` : "Chưa có tờ trình"}</span>
        </div>
        <div className="meta-item">
          <span className="meta-label">Kết luận tổng hợp</span>
          <span className="meta-value">{evaluationSummary?.recommendationLabel || "Chưa tổng hợp"}</span>
        </div>
      </div>

      {conflict.conflicted ? (
        <p className="state-message warning" role="status">
          {conflict.viewerMessage}
        </p>
      ) : null}

      {decisionPackage.attachments.length ? (
        <div className="form-section-inline">
          <div className="section-mini-heading">Tệp của hồ sơ</div>
          <ul className="plain-list">
            {decisionPackage.attachments.map((file) => (
              <li key={file.id}>
                <a href={getProposalAttachmentDownloadUrl(file.id)}>{file.fileName}</a>
                <span className="record-meta">
                  {" "}{file.filePurpose === "COUNCIL_MINUTES" ? "· Biên bản họp hội đồng " : file.filePurpose === "MEETING_MATERIAL" ? "· Tài liệu họp " : ""}· v{file.version} · {file.sizeBytes < 1024 ? `${file.sizeBytes} B` : `${Math.round(file.sizeBytes / 1024)} KB`} · {formatDate(file.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {evaluationSummary ? (
        <div className="form-section-inline">
          <div className="section-mini-heading">Bản tổng hợp đánh giá</div>
          <p className="record-title">{evaluationSummary.summary}</p>
          <p className="record-meta">
            {evaluationSummary.updatedByDisplayName || "Chuyên viên quản lý khoa học"} · Chuyển trình{" "}
            {formatDate(evaluationSummary.markedReadyAt)}
          </p>
        </div>
      ) : (
        <EmptyState title="Chưa có tổng hợp kết quả" message="Chuyên viên quản lý khoa học cần tổng hợp kết quả trước khi trình phê duyệt." />
      )}

      {decisionPackage.reviews.length ? (
        <div className="form-section-inline">
          <div className="section-mini-heading">Nhận xét của người đánh giá</div>
          <div className="timeline">
            {decisionPackage.reviews.map((review) => (
              <article className="timeline-item" key={review.id}>
                <span className="timeline-dot" />
                <div>
                  <p className="timeline-title">
                    {review.reviewerDisplayName} · {review.totalScore}/{review.maxTotalScore} điểm
                  </p>
                  <p className="timeline-meta">
                    {review.recommendationLabel} · {formatDate(review.submittedAt)}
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
          <div className="section-mini-heading">Quyết định đã ban hành</div>
          <div className="timeline">
            {decisionPackage.decisions.map((decision) => (
              <article className="timeline-item" key={decision.id}>
                <span className="timeline-dot" />
                <div>
                  <p className="timeline-title">{decision.decisionLabel}</p>
                  {decision.decisionNumber ? <p className="timeline-meta">Số quyết định: <span className="doc-number">{decision.decisionNumber}</span></p> : null}
                  <p className="timeline-meta">
                    {decision.decidedByDisplayName || "Lãnh đạo"} · {formatDate(decision.decidedAt)}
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
                Xem &amp; Xuất QĐ phê duyệt (QĐ 4626)
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <form className="admin-form compact-form" onSubmit={(event) => event.preventDefault()}>
        <label className="field">
          <span>Số quyết định (không bắt buộc; để trống để hệ thống tự động cấp)</span>
          <input
            maxLength={60}
            placeholder={`Ví dụ: 102/QĐ-${INSTITUTION_SHORT_NAME}`}
            value={decisionNumber}
            onChange={(event) => setDecisionNumber(event.target.value)}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>
        <label className="field">
          <span>Ý kiến quyết định nội bộ, không công bố (bắt buộc khi không phê duyệt)</span>
          <textarea
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>
        <label className="field">
          <span>Tóm tắt công bố cho chủ nhiệm và thành viên (không bắt buộc)</span>
          <textarea
            rows={3}
            maxLength={5000}
            value={publicSummary}
            onChange={(event) => setPublicSummary(event.target.value)}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>
        <label className="field">
          <span>Yêu cầu tiếp theo (không bắt buộc)</span>
          <textarea
            rows={2}
            maxLength={5000}
            value={requiredFollowUp}
            onChange={(event) => setRequiredFollowUp(event.target.value)}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>
        <label className="field">
          <span>Kinh phí phê duyệt (đồng; để trống thì giữ kinh phí dự kiến của hồ sơ)</span>
          <input
            inputMode="numeric"
            value={formatVndNumber(approvedAmount)}
            onChange={(event) => setApprovedAmount(parseVndNumber(event.target.value))}
            disabled={!canDecide || !decisionPackage.canDecide}
          />
        </label>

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
            {busyDecision === "approve" ? "Đang xử lý" : "Phê duyệt"}
          </button>
          <button
            className="button danger"
            type="button"
            disabled={!canDecide || !contextVersion || !decisionPackage.canDecide || busyDecision !== ""}
            onClick={() => void handleDecide("reject")}
          >
            <XCircle size={16} aria-hidden="true" />
            {busyDecision === "reject" ? "Đang xử lý" : "Không phê duyệt"}
          </button>
        </div>
        {(!canDecide || !decisionPackage.canDecide) ? (
          <p className="record-meta">
            {blockedReason || `Hồ sơ đang ở trạng thái "${decisionPackage.proposalStatusLabel}"${decisionPackage.approval ? `, tờ trình: ${decisionPackage.approval.statusLabel} (${decisionPackage.approval.stageLabel})` : ""} nên chưa thể ra quyết định phê duyệt.`}
          </p>
        ) : null}
      </form>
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
