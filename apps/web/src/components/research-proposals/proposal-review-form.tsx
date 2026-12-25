"use client";

import type { ViewerAuthorizationV1 } from "@rtms/permissions";
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Save, Send } from "lucide-react";
import { SectionCard } from "@/components/ui/section-card";
import { AttachmentList } from "@/components/ui/attachment-list";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n";
import { useUiTheme } from "@/lib/ui-theme";
import {
  isNotEntitled,
  loadMyProposalReview,
  loadProposalReviewPackage,
  saveMyProposalReview,
  submitMyProposalReview,
  type EvaluationApiError,
  type MyProposalReview
} from "@/lib/proposal-evaluations-api";

function formatDate(value: string) {
  return value ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "";
}

export function ProposalReviewForm({ proposalId, onReviewSubmitted, canSubmitReview, blockedReason, contextVersion: loadedContextVersion }: { proposalId: string; onReviewSubmitted: () => void; canSubmitReview: boolean; blockedReason: string; contextVersion?: ViewerAuthorizationV1["contextVersion"] }) {
  const { t, tf } = useI18n();
  const confirm = useConfirm();
  const isWorkbench = useUiTheme() === "workbench";
  const [savedContextVersion, setSavedContextVersion] = useState<ViewerAuthorizationV1["contextVersion"]>();
  useEffect(() => setSavedContextVersion(undefined), [loadedContextVersion]);
  const contextVersion = savedContextVersion ?? loadedContextVersion;
  const [review, setReview] = useState<MyProposalReview | null>(null);
  const [reviewPackage, setReviewPackage] = useState<Awaited<ReturnType<typeof loadProposalReviewPackage>> | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [scores, setScores] = useState<Record<string, string>>({});
  const [comment, setComment] = useState("");
  const [recommendation, setRecommendation] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  const [busyMode, setBusyMode] = useState<"" | "draft" | "submit">("");

  function applyReview(next: MyProposalReview) {
    setReview(next);
    if (next.contextVersion) setSavedContextVersion(next.contextVersion);
    setScores(Object.fromEntries(next.criteria.map((criterion) => [criterion.code, String(next.scoreData[criterion.code] ?? "")])));
    setComment(next.comment);
    setRecommendation(next.recommendation);
  }

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await loadMyProposalReview(proposalId);
        const packageData = await loadProposalReviewPackage(proposalId).catch(() => null);
        if (!cancelled) {
          applyReview(data);
          setReviewPackage(packageData);
          setState("ready");
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        if (isNotEntitled(error)) {
          setState("forbidden");
          return;
        }
        setLoadError(error instanceof Error ? error.message : t("Không tải được phiếu đánh giá."));
        setState("error");
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [proposalId]);

  const runningTotal = useMemo(
    () =>
      Object.values(scores).reduce((total, value) => {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? total + parsed : total;
      }, 0),
    [scores]
  );

  if (state === "loading") {
    return <p className="state-message">{t("Đang tải phiếu đánh giá...")}</p>;
  }

  if (state === "error") {
    return <p className="state-message error">{loadError}</p>;
  }

  if (state === "forbidden" || !review) {
    return <SectionCard title={t("Phiếu đánh giá của tôi")} subtitle={t("Chấm điểm và nhận xét theo phân công")}><button className="button" type="button" disabled title={blockedReason}>{t("Lưu nháp")}</button><p className="record-meta">{blockedReason}</p></SectionCard>;
  }

  const isSubmitted = review.status === "submitted";
  const canEdit = canSubmitReview && review.canEdit;

  function collectScores() {
    return Object.fromEntries(
      Object.entries(scores)
        .filter(([, value]) => value !== "")
        .map(([code, value]) => [code, Number(value)])
    );
  }

  function handleError(error: unknown) {
    const evaluationError = error as EvaluationApiError;
    setFieldErrors(evaluationError.fieldErrors ?? {});
    setFormError(evaluationError.message ?? t("Không thể lưu phiếu đánh giá."));
  }

  async function handleSaveDraft() {
    setFieldErrors({});
    setFormError("");
    setMessage("");
    if (!contextVersion) {
      setFormError(t("Không xác định được phiên bản hồ sơ hiện tại."));
      return;
    }
    setBusyMode("draft");
    try {
      applyReview(await saveMyProposalReview(proposalId, { scoreData: collectScores(), comment, recommendation, contextVersion }));
      onReviewSubmitted();
      setMessage(t("Đã lưu nháp phiếu đánh giá."));
    } catch (error) {
      handleError(error);
    } finally {
      setBusyMode("");
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setFormError("");
    setMessage("");

    const question = "Gửi phiếu đánh giá? Sau khi gửi, phiếu không còn được chỉnh sửa.";
    if (!(isWorkbench ? await confirm(question, { confirmLabel: "Gửi phiếu" }) : window.confirm(t(question)))) {
      return;
    }
    if (!contextVersion) {
      setFormError(t("Không xác định được phiên bản hồ sơ hiện tại."));
      return;
    }

    setBusyMode("submit");
    try {
      applyReview(await submitMyProposalReview(proposalId, { scoreData: collectScores(), comment, recommendation, contextVersion }));
      setMessage(t("Đã gửi phiếu đánh giá."));
      onReviewSubmitted();
    } catch (error) {
      handleError(error);
    } finally {
      setBusyMode("");
    }
  }

  return (
    <SectionCard
      title={reviewPackage?.assignmentRoleLabel ? tf("Phiếu đánh giá — {role}", { role: reviewPackage.assignmentRoleLabel }) : t("Phiếu đánh giá của tôi")}
      subtitle={isSubmitted
        ? tf("Phiếu đã gửi và ở chế độ chỉ đọc · {role}", { role: reviewPackage?.assignmentRoleLabel ?? t("Phân công") })
        : tf("Chấm điểm theo từng tiêu chí, nhận xét và chọn kết luận đề nghị · {role}", { role: reviewPackage?.assignmentRoleLabel ?? t("Phân công") })}
    >
      {reviewPackage ? <div className="form-section-inline">
        <h3>{reviewPackage.proposal.title}</h3>
        <p className="record-meta">{tf("Phiên bản nộp lúc {time}", { time: formatDate(reviewPackage.submissionEvidence?.submittedAt ?? reviewPackage.proposal.submittedAt) })}</p>
        <div className="section-mini-heading">{t("Mục tiêu")}</div>
        <p>{reviewPackage.proposal.objectives}</p>
        <div className="section-mini-heading">{t("Tóm tắt")}</div>
        <p>{reviewPackage.proposal.summary}</p>
      </div> : null}
      {isWorkbench && reviewPackage ? (() => {
        // Biên bản hội đồng không tải được bằng quyền người chấm nên không liệt kê.
        const files = reviewPackage.attachments.filter((file) => file.requirementCode !== "COUNCIL_MINUTES");
        return files.length ? (
          <div className="form-section-inline">
            <div className="section-mini-heading">{tf("Tệp đính kèm ({count})", { count: files.length })}</div>
            <AttachmentList files={files} />
          </div>
        ) : null;
      })() : null}
      <form className="admin-form" onSubmit={(event) => void handleSubmit(event)}>
        <div className={`form-section-inline${isWorkbench ? " inst-fields-2" : ""}`}>
          <div className="section-mini-heading" style={isWorkbench ? { gridColumn: "1 / -1" } : undefined}>{t("Điểm theo tiêu chí")}</div>
          {review.criteria.map((criterion) => (
            <label className="field" key={criterion.code}>
              <span>
                {tf("{label} (tối đa {max})", { label: criterion.label, max: criterion.maxScore })}
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={criterion.maxScore}
                step={1}
                disabled={!canEdit}
                aria-invalid={fieldErrors.scoreData ? true : undefined}
                aria-describedby={fieldErrors.scoreData ? "review-score-error" : undefined}
                value={scores[criterion.code] ?? ""}
                onChange={(event) => setScores((current) => ({ ...current, [criterion.code]: event.target.value }))}
              />
            </label>
          ))}
          {fieldErrors.scoreData ? (
            <span className="field-error" id="review-score-error">
              {fieldErrors.scoreData}
            </span>
          ) : null}
          <p className="record-meta">
            {tf("Tổng điểm hiện tại: {total}/{max}", { total: runningTotal, max: review.maxTotalScore })}
          </p>
        </div>

        <div className="form-section-inline">
          <div className="section-mini-heading">{t("Nhận xét và kết luận")}</div>
          <label className="field">
            <span>{t("Nhận xét đánh giá")}</span>
            <textarea
              rows={5}
              maxLength={5000}
              disabled={!canEdit}
              aria-invalid={fieldErrors.comment ? true : undefined}
              aria-describedby={fieldErrors.comment ? "review-comment-error" : undefined}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
            {fieldErrors.comment ? (
              <span className="field-error" id="review-comment-error">
                {fieldErrors.comment}
              </span>
            ) : null}
          </label>
          <label className="field">
            <span>{t("Kết luận đề nghị")}</span>
            <select
              disabled={!canEdit}
              aria-invalid={fieldErrors.recommendation ? true : undefined}
              aria-describedby={fieldErrors.recommendation ? "review-recommendation-error" : undefined}
              value={recommendation}
              onChange={(event) => setRecommendation(event.target.value)}
            >
              <option value="">{t("-- Chọn kết luận --")}</option>
              {review.recommendations.map((option) => (
                <option key={option.code} value={option.code}>
                  {t(option.label)}
                </option>
              ))}
            </select>
            {fieldErrors.recommendation ? (
              <span className="field-error" id="review-recommendation-error">
                {fieldErrors.recommendation}
              </span>
            ) : null}
          </label>
        </div>

        {formError ? (
          <p className="form-error" role="alert">
            {formError}
          </p>
        ) : null}
        {message ? (
          <p className="state-message success" role="status">
            {message}
          </p>
        ) : null}
        {isSubmitted ? (
          <p className="state-message success compact-state">
            <CheckCircle2 size={16} aria-hidden="true" /> {tf("Đã gửi lúc {time} · Tổng {total}/{max} · {recommendation}", { time: formatDate(review.submittedAt), total: review.totalScore ?? "", max: review.maxTotalScore, recommendation: review.recommendationLabel })}
          </p>
        ) : null}

        <div className="button-row">
          <button className="button" type="button" disabled={!canEdit || busyMode !== ""} onClick={() => void handleSaveDraft()}>
            <Save size={16} aria-hidden="true" />
            {busyMode === "draft" ? t("Đang lưu") : t("Lưu nháp")}
          </button>
          <button className="button primary" type="submit" disabled={!canEdit || busyMode !== ""}>
            <Send size={16} aria-hidden="true" />
            {busyMode === "submit" ? t("Đang gửi") : t("Gửi phiếu đánh giá")}
          </button>
        </div>
        {!canEdit && !isSubmitted ? (
          <p className="record-meta">{blockedReason || t("Hồ sơ không ở trạng thái cho phép nhập kết quả đánh giá.")}</p>
        ) : null}
      </form>
    </SectionCard>
  );
}
