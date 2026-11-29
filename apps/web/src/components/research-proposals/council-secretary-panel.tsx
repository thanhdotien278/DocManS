"use client";

import type { ViewerAuthorizationV1 } from "@rtms/permissions";
import { useEffect, useState } from "react";
import { Save, UploadCloud } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import {
  loadCouncilAnonymousReviews,
  saveProposalEvaluationSummary,
  type CouncilAnonymousReviews,
  type SecretarySummary,
  type ReviewRecommendationOption
} from "@/lib/proposal-evaluations-api";
import { useI18n } from "@/lib/i18n";
import { uploadProposalAttachment } from "@/lib/research-proposals-api";

const FALLBACK_RECOMMENDATIONS: ReviewRecommendationOption[] = [
  { code: "approve", label: "Đề nghị phê duyệt" },
  { code: "revise", label: "Đề nghị chỉnh sửa" },
  { code: "reject", label: "Đề nghị không phê duyệt" }
];

const CRITERION_LABELS: Record<string, string> = {
  "scientific-value": "Giá trị khoa học",
  feasibility: "Tính khả thi",
  "practical-impact": "Hiệu quả ứng dụng",
  "budget-suitability": "Tính hợp lý của kinh phí"
};

/**
 * Spec hội đồng S7 — thư ký xem phiếu ẩn danh (không tên/vai trò người chấm), soạn và lưu nháp tổng hợp/biên bản.
 * Thư ký không chấm, không chốt, không trình: panel chỉ có "Lưu nháp".
 */
export function CouncilSecretaryPanel({ proposalId, proposalStatus, contextVersion, onChanged }: { proposalId: string; proposalStatus: string; contextVersion?: ViewerAuthorizationV1["contextVersion"]; onChanged?: () => void }) {
  const { t, tf } = useI18n();
  const [data, setData] = useState<CouncilAnonymousReviews | null>(null);
  const [summary, setSummary] = useState<SecretarySummary | null>(null);
  const [options, setOptions] = useState(FALLBACK_RECOMMENDATIONS);
  const [text, setText] = useState("");
  const [recommendation, setRecommendation] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const reviews = await loadCouncilAnonymousReviews(proposalId);
      setData(reviews);
      // Bản nháp/trạng thái tổng hợp lấy từ chính endpoint của thư ký (không gọi review-progress: thư ký bị 403).
      const saved = reviews.evaluationSummary ?? null;
      setSummary(saved);
      setText((current) => current || saved?.summary || "");
      setRecommendation((current) => current || saved?.recommendation || "");
      setState("ready");
    } catch (thrown) {
      setLoadError(thrown instanceof Error ? thrown.message : t("Không tải được phiếu đánh giá."));
      setState("error");
    }
  }

  useEffect(() => {
    void load();
  }, [proposalId]);

  if (state === "loading") return <p className="state-message">{t("Đang tải biên bản và phiếu đánh giá...")}</p>;
  if (state === "error" || !data) {
    return <p className="state-message error" role="alert">{loadError} <button className="button" type="button" onClick={() => { setState("loading"); void load(); }}>{t("Thử lại")}</button></p>;
  }

  const locked = summary?.status === "finalized" || summary?.status === "ready_for_approval";

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!text.trim()) { setError(t("Nhập nội dung tổng hợp/biên bản.")); return; }
    if (!recommendation) { setError(t("Chọn kết luận tổng hợp.")); return; }
    if (!contextVersion) { setError(t("Không xác định được phiên bản quyền của hồ sơ. Vui lòng tải lại.")); return; }
    setSaving(true);
    try {
      const result = await saveProposalEvaluationSummary(proposalId, { summary: text, recommendation, contextVersion });
      setSummary(result.evaluationSummary);
      setMessage(t("Đã lưu bản nháp."));
      onChanged?.();
    } catch (thrown) {
      setError(thrown instanceof Error ? thrown.message : t("Không thể lưu bản nháp."));
    } finally {
      setSaving(false);
    }
  }

  const { progress } = data;
  return (
    <SectionCard title={t("Biên bản và dự thảo tổng hợp")} subtitle={t("Thư ký hội đồng soạn dự thảo; Trưởng phòng, Trưởng ban hoặc Chuyên viên phụ trách chốt và trình")}>
      <p className="record-meta" role="status">
        {tf("Đã gửi {submitted}/{total} phiếu · Còn chờ {pending} · Điểm trung bình: {average}", { submitted: progress.submittedCount, total: progress.scoringMemberCount, pending: progress.pendingCount, average: progress.averageTotalScore == null ? t("Chưa có") : progress.averageTotalScore })}
      </p>

      {data.reviews.length ? (
        <div className="timeline">
          {data.reviews.map((review) => (
            <article className="timeline-item" key={review.label}>
              <span className="timeline-dot" />
              <div>
                <p className="timeline-title">{tf("{label} · {score}/{max} điểm · {recommendation}", { label: review.label, score: review.totalScore ?? "—", max: review.maxTotalScore, recommendation: review.recommendationLabel })}</p>
                <p className="timeline-meta">{Object.entries(review.scoreData).map(([code, score]) => `${CRITERION_LABELS[code] ? t(CRITERION_LABELS[code]) : code}: ${score}`).join(" · ")}</p>
                {review.comment ? <p className="timeline-meta">{review.comment}</p> : null}
              </div>
            </article>
          ))}
        </div>
      ) : <EmptyState title={t("Chưa có phiếu nào được gửi")} message={t("Phiếu ẩn danh sẽ hiện ở đây khi thành viên hội đồng gửi phiếu.")} />}

      <form className="admin-form compact-form" onSubmit={(event) => void save(event)}>
        <label className="field">
          <span>{t("Nội dung tổng hợp/biên bản")}</span>
          <textarea rows={6} maxLength={5000} disabled={locked} value={text} onChange={(event) => setText(event.target.value)} />
        </label>
        <label className="field">
          <span>{t("Kết luận tổng hợp")}</span>
          <select disabled={locked} value={recommendation} onChange={(event) => setRecommendation(event.target.value)}>
            <option value="">{t("-- Chọn kết luận --")}</option>
            {options.map((option) => <option key={option.code} value={option.code}>{t(option.label)}</option>)}
          </select>
        </label>
        <p className="form-error" role="alert" aria-live="polite">{error}</p>
        {message ? <p className="state-message success" role="status">{message}</p> : null}
        {locked ? (
          <p className="record-meta">{tf("Trạng thái: {status}. Bản tổng hợp đã được {by} chốt, chỉ đọc.", { status: summary?.statusLabel ?? "", by: summary?.updatedByDisplayName || t("người có thẩm quyền") })}</p>
        ) : (
          <button className="button primary" type="submit" disabled={saving || !contextVersion} title={!contextVersion ? t("Tải lại hồ sơ để cập nhật quyền.") : undefined}>
            <Save size={16} aria-hidden="true" />
            {saving ? t("Đang lưu") : t("Lưu nháp")}
          </button>
        )}
      </form>

      {proposalStatus === "under_review" ? <EvaluationFileUpload proposalId={proposalId} contextVersion={contextVersion} purpose="COUNCIL_MINUTES" label={"Biên bản họp hội đồng"} onUploaded={onChanged} /> : null}
    </SectionCard>
  );
}

/** Story 5.6 — ô tải tệp hành chính khi hồ sơ đang đánh giá. Backend quyết định ai được tải mục đích nào; tệp đã tải không sửa/xóa được. */
export function EvaluationFileUpload({ proposalId, contextVersion, purpose, label, onUploaded }: { proposalId: string; contextVersion?: ViewerAuthorizationV1["contextVersion"]; purpose: "MEETING_MATERIAL" | "COUNCIL_MINUTES"; label: string; onUploaded?: () => void }) {
  const { t, tf } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [description, setDescription] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!file) { setError(t("Chọn tệp cần tải lên.")); return; }
    setUploading(true);
    try {
      await uploadProposalAttachment(proposalId, { contextVersion, requirementCode: purpose, description, file });
      setFile(null);
      setDescription("");
      setInputKey((key) => key + 1);
      setMessage(tf("Đã tải {label}. Tệp được giữ nguyên; muốn thay hãy tải phiên bản mới.", { label: t(label).toLowerCase() }));
      onUploaded?.();
    } catch (thrown) {
      setError(thrown instanceof Error ? thrown.message : t("Không thể tải tệp."));
    } finally {
      setUploading(false);
    }
  }

  return (
    <form className="document-upload-row" onSubmit={(event) => void upload(event)}>
      <label className="field">
        <span>{t(label)}</span>
        <input key={inputKey} type="file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
      </label>
      <label className="field">
        <span>{t("Mô tả")}</span>
        <input maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t("Mô tả ngắn cho tệp")} />
      </label>
      <button className="button" type="submit" disabled={uploading || !file}>
        <UploadCloud size={16} aria-hidden="true" />
        {uploading ? t("Đang tải") : t("Tải tệp")}
      </button>
      <p className="form-error" role="alert" aria-live="polite">{error}</p>
      {message ? <p className="state-message success" role="status">{message}</p> : null}
    </form>
  );
}
