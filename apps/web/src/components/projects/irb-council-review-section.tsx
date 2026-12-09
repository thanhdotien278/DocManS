"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, FileText, Lock, Save, Send } from "lucide-react";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import {
  IRB_RECOMMENDATIONS,
  IRB_RECOMMENDATION_LABELS,
  IRB_RISK_LEVELS,
  IRB_RISK_LEVEL_LABELS,
  finalizeIrbConclusion,
  saveIrbConclusionDraft,
  saveIrbReviewDraft,
  submitIrbReview,
  type IrbApiError,
  type IrbCouncilMember,
  type IrbCouncilView,
  type IrbRecommendation,
  type IrbReviewItem,
  type IrbRiskLevel
} from "@/lib/irb-council-api";
import { ETHICS_SUBJECT_LABELS, ethicsDossierStatusLabel, tomorrowVietnamIsoDate } from "@/lib/projects-api";

const REVIEW_STATUS_LABELS: Record<string, string> = {
  pending: "Chưa nhận xét",
  draft: "Đang soạn nháp",
  submitted: "Đã gửi nhận xét"
};

const REVIEW_STATUS_TONE: Record<string, string> = {
  pending: "neutral",
  draft: "warning",
  submitted: "success"
};

const RECOMMENDATION_TONE: Record<string, string> = {
  approved: "success",
  approved_with_conditions: "warning",
  rejected: "danger"
};

function formatDateTime(value?: string | null) {
  return value
    ? new Intl.DateTimeFormat("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        dateStyle: "short",
        timeStyle: "short"
      }).format(new Date(value))
    : "—";
}

function formatUtcDate(value?: string | null) {
  return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC" }).format(new Date(value)) : "—";
}

function defaultConclusionDate(view: IrbCouncilView) {
  if (view.latestConclusion?.meetingDate) return view.latestConclusion.meetingDate;
  if (view.plannedMeetingDate) return view.plannedMeetingDate.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
}

type Props = {
  projectId: string;
  view: IrbCouncilView;
  ownSeat: IrbCouncilMember | null;
  busy: boolean;
  onRefresh: () => void;
  onUpdated: (next: IrbCouncilView, message: string) => void;
};

/**
 * Story 22.4: Khối đọc tóm tắt hồ sơ đạo đức, gửi nhận xét chuyên môn của thành viên
 * (không chấm điểm theo D-IRB-2) và lập/chốt kết luận của Thư ký hội đồng IRB.
 */
export function IrbCouncilReviewSection({ projectId, view, ownSeat, busy, onRefresh, onUpdated }: Props) {
  const { t, tf } = useI18n();
  const [submitting, setSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [conclusionError, setConclusionError] = useState("");
  const [conclusionStale, setConclusionStale] = useState(false);
  const hydratedConclusionKey = useRef("");

  const [recommendation, setRecommendation] = useState<IrbRecommendation | "">("");
  const [comment, setComment] = useState("");

  const [decision, setDecision] = useState<IrbRecommendation>("approved");
  const [riskLevel, setRiskLevel] = useState<IrbRiskLevel>("minimal");
  const [meetingDate, setMeetingDate] = useState("");
  const [researchSubjects, setResearchSubjects] = useState("");
  const [summaryComment, setSummaryComment] = useState("");
  const [conditionsOrRequirements, setConditionsOrRequirements] = useState("");
  const [supplementDeadline, setSupplementDeadline] = useState("");

  useEffect(() => {
    setReviewError("");
    setConclusionError("");
    setConclusionStale(false);
  }, [projectId, view.councilId]);

  useEffect(() => {
    setRecommendation((view.myReview?.recommendation as IrbRecommendation | null) ?? "");
    setComment(view.myReview?.comment ?? "");
  }, [projectId, view.councilId, view.myReview?.recommendation, view.myReview?.comment, view.myReview?.status]);

  useEffect(() => {
    const c = view.latestConclusion;
    const scopeKey = `${projectId}:${view.councilId ?? ""}:${c?.id ?? ""}:${c?.status ?? ""}`;
    if (hydratedConclusionKey.current === scopeKey && !c) return;
    hydratedConclusionKey.current = scopeKey;
    setDecision(c?.decision ?? "approved");
    setRiskLevel(c?.riskLevel ?? "minimal");
    setMeetingDate(defaultConclusionDate(view));
    setResearchSubjects(c?.researchSubjects ?? view.ethicsDossierSummary?.subjectDescription ?? "");
    setSummaryComment(c?.summaryComment ?? "");
    setConditionsOrRequirements(c?.conditionsOrRequirements ?? "");
    setSupplementDeadline(c?.supplementDeadline ? c.supplementDeadline.slice(0, 10) : "");
  }, [
    projectId,
    view.councilId,
    view.latestConclusion?.id,
    view.latestConclusion?.status,
    view.latestConclusion?.decision,
    view.latestConclusion?.riskLevel,
    view.latestConclusion?.meetingDate,
    view.latestConclusion?.researchSubjects,
    view.latestConclusion?.summaryComment,
    view.latestConclusion?.conditionsOrRequirements,
    view.latestConclusion?.supplementDeadline,
    view.plannedMeetingDate,
    view.ethicsDossierSummary?.subjectDescription
  ]);

  if (!view.establishedAt || !view.readsReviewEvidence) return null;

  const isBusy = busy || submitting;
  const canReview = view.allowedActions.includes("irb-council.review");
  const canConclude = view.allowedActions.includes("irb-council.conclude");
  const myReview = view.myReview;
  const dossier = view.ethicsDossierSummary;
  const conclusion = view.latestConclusion;
  const submittedReviewCount = view.reviewProgress.filter((item) => item.status === "submitted").length;
  const reviewerRows = view.reviewProgress.filter((item) => item.councilRole === "reviewer");
  const reviewerSubmittedCount = reviewerRows.filter((item) => item.status === "submitted").length;
  const isMemberReviewer = !!ownSeat && ownSeat.invitationStatus === "accepted" && ownSeat.councilRole !== "council_secretary";

  const reviewBlockedReason =
    view.blockedActions.find((item) => item.action === "irb-council.review" && item.code !== "ACTION_NOT_GRANTED")?.reason ?? "";

  async function runReview(submit: boolean) {
    if (submit && !window.confirm(t("Gửi nhận xét chuyên môn? Sau khi gửi, phiếu nhận xét sẽ bị khóa bất biến và không thể chỉnh sửa."))) {
      return;
    }
    setReviewError("");
    setSubmitting(true);
    try {
      const payload = {
        recommendation: recommendation || null,
        comment,
        contextVersion: view.contextVersion
      };
      const next = submit
        ? await submitIrbReview(projectId, payload)
        : await saveIrbReviewDraft(projectId, payload);
      onUpdated(
        next,
        submit ? t("Đã gửi nhận xét chuyên môn và khóa phiếu nhận xét.") : t("Đã lưu nháp nhận xét chuyên môn.")
      );
    } catch (thrown) {
      setReviewError((thrown as IrbApiError)?.message ?? t("Không thể lưu nhận xét."));
    } finally {
      setSubmitting(false);
    }
  }

  async function runConclusion(finalize: boolean) {
    if (finalize && !window.confirm(t("Chốt kết luận hội đồng IRB? Sau khi chốt, kết luận và mọi phiếu nhận xét nháp còn lại sẽ bị khóa bất biến."))) {
      return;
    }
    setConclusionError("");
    setConclusionStale(false);
    setSubmitting(true);
    try {
      const payload = {
        decision,
        riskLevel,
        researchSubjects,
        meetingDate,
        summaryComment,
        conditionsOrRequirements: conditionsOrRequirements.trim() ? conditionsOrRequirements : null,
        supplementDeadline: decision === "approved" ? null : (supplementDeadline || null),
        contextVersion: view.contextVersion
      };
      const next = finalize
        ? await finalizeIrbConclusion(projectId, payload)
        : await saveIrbConclusionDraft(projectId, payload);
      onUpdated(
        next,
        finalize ? t("Đã chốt kết luận hội đồng IRB và khóa dữ liệu.") : t("Đã lưu nháp kết luận hội đồng IRB.")
      );
    } catch (thrown) {
      const err = thrown as IrbApiError;
      if (err?.code === "CONTEXT_VERSION_MISMATCH") {
        setConclusionStale(true);
        setConclusionError(t("Dữ liệu hội đồng vừa thay đổi. Bấm \"Tải lại\" để cập nhật ngữ cảnh mới rồi thao tác lại."));
      } else {
        setConclusionError(err?.message ?? t("Không thể xử lý kết luận hội đồng IRB."));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const renderProgressRow = (item: IrbReviewItem) => (
    <tr key={item.memberId}>
      <td>
        <span className="record-title">{item.displayName}</span>
      </td>
      <td>{t(item.councilRoleLabel)}</td>
      <td>
        <span className={`status-badge ${REVIEW_STATUS_TONE[item.status] ?? "neutral"}`}>
          {t(REVIEW_STATUS_LABELS[item.status] ?? item.status)}
        </span>
      </td>
      <td>
        {item.recommendation ? (
          <span className={`status-badge ${RECOMMENDATION_TONE[item.recommendation] ?? "neutral"}`}>
            {t(item.recommendationLabel ?? item.recommendation)}
          </span>
        ) : (
          "—"
        )}
      </td>
      <td>{item.submittedAt ? formatDateTime(item.submittedAt) : "—"}</td>
      <td>{item.comment || "—"}</td>
    </tr>
  );

  return (
    <div className="form-section-inline">
      {view.readsEthicsDossier && dossier ? (
        <SectionCard
          title="Hồ sơ đạo đức cần thẩm định"
          subtitle={tf("Phiên bản {version} · {status}", {
            version: dossier.version,
            status: t(ethicsDossierStatusLabel(dossier.status))
          })}
          action={
            <Link className="button" href={`/projects/${projectId}/ethics-dossier`}>
              <FileText size={16} aria-hidden="true" />
              {t("Xem đầy đủ hồ sơ & tệp đính kèm")}
            </Link>
          }
        >
          <div className="meta-grid">
            <div className="meta-item">
              <span className="meta-label">{t("Chủ nhiệm đề tài")}</span>
              <span>{dossier.applicantName || "—"}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">{t("Ngày nộp hồ sơ")}</span>
              <span>{dossier.submittedAt ? formatUtcDate(dossier.submittedAt) : "—"}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">{t("Đối tượng nghiên cứu")}</span>
              <span>
                {dossier.subjectTypes.length
                  ? dossier.subjectTypes.map((code) => t(ETHICS_SUBJECT_LABELS[code] ?? code)).join(", ")
                  : "—"}
              </span>
            </div>
            <div className="meta-item">
              <span className="meta-label">{t("Cỡ mẫu")}</span>
              <span>{dossier.sampleSize ?? t("Chưa xác định")}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">{t("Quy trình chấp thuận")}</span>
              <span>{dossier.consentMode === "waived" ? t("Miễn chấp thuận") : t("Có xin chấp thuận")}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">{t("Tệp đính kèm")}</span>
              <span>{tf("{count} tệp", { count: dossier.fileCount })}</span>
            </div>
          </div>
          {dossier.subjectDescription ? (
            <p className="record-meta">
              <strong>{t("Mô tả đối tượng:")}</strong> {dossier.subjectDescription}
            </p>
          ) : null}
        </SectionCard>
      ) : null}

      {isMemberReviewer && myReview ? (
        <SectionCard
          title="Nhận xét chuyên môn của bạn"
          subtitle={tf("Vai trò: {role} · Đánh giá định tính, không chấm điểm", {
            role: t(ownSeat.councilRoleLabel)
          })}
          action={
            <span className={`status-badge ${REVIEW_STATUS_TONE[myReview.status] ?? "neutral"}`}>
              {t(REVIEW_STATUS_LABELS[myReview.status] ?? myReview.status)}
            </span>
          }
        >
          <p className="form-error" role="alert" aria-live="polite">
            {reviewError}
          </p>
          {myReview.status === "submitted" ? (
            <div className="form-section-inline">
              <p className="state-message success" role="status">
                <Lock size={16} aria-hidden="true" />{" "}
                {tf("Bạn đã gửi nhận xét lúc {time}. Phiếu nhận xét đã được khóa bất biến.", {
                  time: formatDateTime(myReview.submittedAt)
                })}
              </p>
              <div className="meta-grid">
                <div className="meta-item">
                  <span className="meta-label">{t("Ý kiến đề nghị")}</span>
                  <span>
                    {myReview.recommendation
                      ? t(IRB_RECOMMENDATION_LABELS[myReview.recommendation] ?? myReview.recommendation)
                      : "—"}
                  </span>
                </div>
              </div>
              <p>{myReview.comment}</p>
            </div>
          ) : view.concluded || !canReview ? (
            <p className="state-message info" role="status">
              <Lock size={16} aria-hidden="true" />{" "}
              {view.concluded
                ? t("Hội đồng đã chốt kết luận nên phiếu nhận xét của bạn đã được khóa.")
                : reviewBlockedReason || t("Bạn hiện không thể chỉnh sửa phiếu nhận xét.")}
            </p>
          ) : (
            <form
              className="admin-form"
              onSubmit={(event) => event.preventDefault()}
              aria-label={t("Biểu mẫu nhận xét chuyên môn IRB")}
            >
              <label className="field">
                <span>{t("Ý kiến đề nghị *")}</span>
                <select
                  value={recommendation}
                  disabled={isBusy}
                  onChange={(event) => setRecommendation(event.target.value as IrbRecommendation | "")}
                >
                  <option value="">{t("Chọn ý kiến đề nghị")}</option>
                  {IRB_RECOMMENDATIONS.map((code) => (
                    <option key={code} value={code}>
                      {t(IRB_RECOMMENDATION_LABELS[code])}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>{t("Nội dung nhận xét chuyên môn *")}</span>
                <textarea
                  rows={5}
                  maxLength={20000}
                  value={comment}
                  disabled={isBusy}
                  placeholder={t("Nhận xét về tính hợp lý phương pháp, nguy cơ – lợi ích, quy trình chấp thuận và bảo mật dữ liệu...")}
                  onChange={(event) => setComment(event.target.value)}
                />
              </label>
              <p className="record-meta">
                {t("Lưu ý: Sau khi bấm \"Gửi nhận xét\", phiếu nhận xét bị khóa bất biến và không thể chỉnh sửa.")}
              </p>
              <div className="button-row">
                <button
                  className="button"
                  type="button"
                  disabled={isBusy}
                  onClick={() => void runReview(false)}
                >
                  <Save size={16} aria-hidden="true" />
                  {t("Lưu nháp nhận xét")}
                </button>
                <button className="button primary" type="button" disabled={isBusy} onClick={() => void runReview(true)}>
                  <Send size={16} aria-hidden="true" />
                  {t("Gửi nhận xét")}
                </button>
              </div>
            </form>
          )}
        </SectionCard>
      ) : null}

      <SectionCard
        title="Tiến độ nhận xét của hội đồng"
        subtitle={tf("Đã gửi: {submitted}/{total} thành viên nhận xét · Phản biện: {revSubmitted}/{revTotal}", {
          submitted: submittedReviewCount,
          total: view.reviewProgress.length,
          revSubmitted: reviewerSubmittedCount,
          revTotal: reviewerRows.length
        })}
      >
        <p className="record-meta">
          {t("Thư ký hội đồng không gửi nhận xét cá nhân mà tổng hợp lập và chốt kết luận hội đồng.")}
        </p>
        {view.reviewProgress.length ? (
          <>
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Bảng tiến độ nhận xét IRB")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Thành viên")}</th>
                    <th>{t("Vai trò")}</th>
                    <th>{t("Trạng thái")}</th>
                    <th>{t("Ý kiến đề nghị")}</th>
                    <th>{t("Thời điểm gửi")}</th>
                    <th>{t("Nội dung nhận xét")}</th>
                  </tr>
                </thead>
                <tbody>{view.reviewProgress.map(renderProgressRow)}</tbody>
              </table>
            </div>
            <div className="mobile-list">
              {view.reviewProgress.map((item) => (
                <article className="list-card" key={item.memberId}>
                  <div className="list-card-header">
                    <span className="record-title">{item.displayName}</span>
                    <span className={`status-badge ${REVIEW_STATUS_TONE[item.status] ?? "neutral"}`}>
                      {t(REVIEW_STATUS_LABELS[item.status] ?? item.status)}
                    </span>
                  </div>
                  <span className="record-meta">
                    {t(item.councilRoleLabel)}
                    {item.recommendation ? ` · ${t(item.recommendationLabel ?? item.recommendation)}` : ""}
                    {item.submittedAt ? ` · ${formatDateTime(item.submittedAt)}` : ""}
                  </span>
                  {item.comment ? <p>{item.comment}</p> : null}
                </article>
              ))}
            </div>
          </>
        ) : (
          <p className="record-meta">{t("Chưa có dữ liệu tiến độ nhận xét.")}</p>
        )}
      </SectionCard>

      <SectionCard
        title="Kết luận của hội đồng IRB"
        subtitle={
          conclusion
            ? tf("Lần tổng hợp #{revision} · Hồ sơ phiên bản {version}", {
                revision: conclusion.revision,
                version: conclusion.dossierVersion
              })
            : t("Tổng hợp bởi Thư ký hội đồng IRB")
        }
        action={
          conclusion ? (
            <span className={`status-badge ${conclusion.status === "finalized" ? "success" : "warning"}`}>
              {conclusion.status === "finalized" ? t("Đã chốt") : t("Bản nháp")}
            </span>
          ) : null
        }
      >
        <p className="form-error" role="alert" aria-live="polite">
          {conclusionError}
          {conclusionStale ? (
            <>
              {" "}
              <button
                className="button"
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setConclusionError("");
                  setConclusionStale(false);
                  onRefresh();
                }}
              >
                {t("Tải lại")}
              </button>
            </>
          ) : null}
        </p>
        {conclusion?.status === "finalized" ? (
          <div className="form-section-inline">
            <p className="state-message success" role="status">
              <CheckCircle2 size={16} aria-hidden="true" />{" "}
              {tf("Kết luận đã được chốt lúc {time} bởi {name} và khóa bất biến.", {
                time: formatDateTime(conclusion.finalizedAt),
                name: conclusion.finalizedByName || conclusion.createdByName || "—"
              })}
            </p>
            <div className="meta-grid">
              <div className="meta-item">
                <span className="meta-label">{t("Quyết định kết luận")}</span>
                <span className={`status-badge ${RECOMMENDATION_TONE[conclusion.decision] ?? "neutral"}`}>
                  {t(conclusion.decisionLabel)}
                </span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Mức độ rủi ro")}</span>
                <span>{t(conclusion.riskLevelLabel)}</span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Ngày họp hội đồng")}</span>
                <span>{formatUtcDate(conclusion.meetingDate)}</span>
              </div>
              {conclusion.supplementDeadline ? (
                <div className="meta-item">
                  <span className="meta-label">{t("Hạn bổ sung")}</span>
                  <span>{formatUtcDate(conclusion.supplementDeadline)}</span>
                </div>
              ) : null}
            </div>
            <div>
              <p className="meta-label">{t("Đối tượng nghiên cứu")}</p>
              <p>{conclusion.researchSubjects}</p>
            </div>
            <div>
              <p className="meta-label">{t("Ý kiến kết luận hội đồng")}</p>
              <p>{conclusion.summaryComment}</p>
            </div>
            {conclusion.conditionsOrRequirements ? (
              <div>
                <p className="meta-label">{t("Điều kiện / Yêu cầu chỉnh sửa")}</p>
                <p>{conclusion.conditionsOrRequirements}</p>
              </div>
            ) : null}
            {conclusion.status === "finalized" && conclusion.decision === "approved_with_conditions" ? (
              <p className={`state-message ${view.ethicsDossierStatus === "submitted" && (view.ethicsDossierVersion ?? 1) > conclusion.dossierVersion ? "info" : "warning"}`} role="status">
                {view.ethicsDossierStatus === "submitted" && (view.ethicsDossierVersion ?? 1) > conclusion.dossierVersion
                  ? t("Chủ nhiệm đã nộp lại phiên bản hồ sơ y đức mới; đang chờ Thư ký hội đồng IRB lập và chốt bản kết luận mới.")
                  : t("Hồ sơ y đức đã được mở lại để Chủ nhiệm chỉnh sửa theo điều kiện. Sau khi Chủ nhiệm nộp lại phiên bản mới, Thư ký lập và chốt bản kết luận mới để trình Giấy chứng nhận mà không cần lập lại hội đồng.")}
              </p>
            ) : null}
            {conclusion.status === "finalized" && conclusion.decision === "rejected" ? (
              <p className="state-message error" role="alert">
                {t("Kết luận Không thông qua đang chặn nộp hồ sơ nghiệm thu. Sau khi Chủ nhiệm nộp lại phiên bản hồ sơ y đức mới, cán bộ quản lý sẽ lập vòng hội đồng IRB mới để xét lại.")}
              </p>
            ) : null}
          </div>
        ) : canConclude ? (
          <form
            className="admin-form"
            onSubmit={(event) => event.preventDefault()}
            aria-label={t("Biểu mẫu kết luận hội đồng IRB")}
          >
            {conclusion?.status === "draft" && conclusion.returnReason ? (
              <p className="state-message warning" role="status">
                {tf("Kết luận bị trả lại để chỉnh sửa: {reason}", { reason: conclusion.returnReason })}
              </p>
            ) : null}
            {conclusion?.status === "draft" && !conclusion.returnReason && conclusion.revision > 1 ? (
              <p className="state-message info" role="status">
                {tf("Chủ nhiệm đã nộp lại hồ sơ y đức phiên bản {version}. Thư ký kiểm tra nội dung chỉnh sửa, cập nhật và chốt kết luận lần #{revision} để trình cấp Giấy chứng nhận.", {
                  version: conclusion.dossierVersion,
                  revision: conclusion.revision
                })}
              </p>
            ) : null}
            {view.missingReviewerNames.length ? (
              <p className="state-message warning" role="status">
                {tf("Chưa thể chốt kết luận vì còn Phản biện chưa gửi nhận xét: {names}.", {
                  names: view.missingReviewerNames.join(", ")
                })}
              </p>
            ) : (
              <p className="state-message info" role="status">
                {t("Tất cả Phản biện đã gửi nhận xét. Thư ký có thể lưu nháp hoặc chốt kết luận hội đồng.")}
              </p>
            )}
            <div className="form-grid two">
              <label className="field">
                <span>{t("Quyết định kết luận *")}</span>
                <select
                  value={decision}
                  disabled={isBusy}
                  onChange={(event) => setDecision(event.target.value as IrbRecommendation)}
                >
                  {IRB_RECOMMENDATIONS.map((code) => (
                    <option key={code} value={code}>
                      {t(IRB_RECOMMENDATION_LABELS[code])}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>{t("Mức độ rủi ro *")}</span>
                <select
                  value={riskLevel}
                  disabled={isBusy}
                  onChange={(event) => setRiskLevel(event.target.value as IrbRiskLevel)}
                >
                  {IRB_RISK_LEVELS.map((code) => (
                    <option key={code} value={code}>
                      {t(IRB_RISK_LEVEL_LABELS[code])}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>{t("Ngày họp thực tế *")}</span>
                <input
                  type="date"
                  required
                  value={meetingDate}
                  disabled={isBusy}
                  onChange={(event) => setMeetingDate(event.target.value)}
                />
              </label>
              {decision !== "approved" ? (
                <label className="field">
                  <span>{t("Hạn bổ sung *")}</span>
                  <input
                    type="date"
                    required
                    min={tomorrowVietnamIsoDate()}
                    value={supplementDeadline}
                    disabled={isBusy}
                    onChange={(event) => setSupplementDeadline(event.target.value)}
                  />
                </label>
              ) : null}
            </div>
            <label className="field">
              <span>{t("Đối tượng nghiên cứu *")}</span>
              <textarea
                rows={2}
                maxLength={5000}
                value={researchSubjects}
                disabled={isBusy}
                onChange={(event) => setResearchSubjects(event.target.value)}
              />
            </label>
            <label className="field">
              <span>{t("Ý kiến kết luận hội đồng *")}</span>
              <textarea
                rows={4}
                maxLength={20000}
                value={summaryComment}
                disabled={isBusy}
                onChange={(event) => setSummaryComment(event.target.value)}
              />
            </label>
            <label className="field">
              <span>
                {decision === "approved_with_conditions"
                  ? t("Điều kiện hoặc yêu cầu chỉnh sửa *")
                  : t("Điều kiện hoặc yêu cầu bổ sung (tùy chọn)")}
              </span>
              <textarea
                rows={3}
                maxLength={10000}
                value={conditionsOrRequirements}
                disabled={isBusy}
                onChange={(event) => setConditionsOrRequirements(event.target.value)}
              />
            </label>
            <p className="record-meta">
              {t("Lưu ý: Khi bấm \"Chốt kết luận hội đồng\", kết luận và toàn bộ phiếu nhận xét nháp còn lại sẽ bị khóa bất biến.")}
            </p>
            <div className="button-row">
              <button
                className="button"
                type="button"
                disabled={isBusy}
                onClick={() => void runConclusion(false)}
              >
                <Save size={16} aria-hidden="true" />
                {t("Lưu nháp kết luận")}
              </button>
              <button
                className="button primary"
                type="button"
                disabled={isBusy || view.missingReviewerNames.length > 0}
                onClick={() => void runConclusion(true)}
                title={
                  view.missingReviewerNames.length > 0
                    ? tf("Còn Phản biện chưa gửi nhận xét: {names}", { names: view.missingReviewerNames.join(", ") })
                    : undefined
                }
              >
                <CheckCircle2 size={16} aria-hidden="true" />
                {t("Chốt kết luận hội đồng")}
              </button>
            </div>
          </form>
        ) : (
          <p className="record-meta">{t("Thư ký hội đồng chưa chốt kết luận thẩm định đạo đức.")}</p>
        )}
      </SectionCard>
    </div>
  );
}
