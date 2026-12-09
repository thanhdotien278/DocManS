"use client";

import { useState } from "react";
import { Award, FileDown, Send } from "lucide-react";
import { OfficialDocumentDialog } from "@/components/research-proposals/official-document-dialog";
import { ReasonDialog } from "@/components/research-proposals/proposal-council-panel";
import { SectionCard } from "@/components/ui/section-card";
import { buildIrbCertificateHtml, type IrbCertificateDocumentInput } from "@/lib/decision-templates";
import { useI18n } from "@/lib/i18n";
import { INSTITUTION_NAME } from "@/lib/institution";
import {
  decideIrbCertificate,
  submitIrbCertificate,
  type IrbApiError,
  type IrbCouncilView
} from "@/lib/irb-council-api";
import { exportIrbCertificateWord } from "@/lib/word-export";

type CertDialogKind = "approve" | "return" | null;

function formatDate(value?: string | null) {
  return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(value)) : "—";
}

function formatUtcDate(value?: string | null) {
  return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC" }).format(new Date(value)) : "—";
}

type Props = {
  projectId: string;
  view: IrbCouncilView;
  busy: boolean;
  onUpdated: (next: IrbCouncilView, message: string) => void;
};

/**
 * Story 22.5: Tờ trình cấp Giấy chứng nhận đạo đức (IRB_CERTIFICATE),
 * Ban giám đốc ký cấp / trả lại Thư ký sửa và xem trước / xuất file Word (.docx).
 */
export function IrbCertificateSection({ projectId, view, busy, onUpdated }: Props) {
  const { t, tf } = useI18n();
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<CertDialogKind>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  if (!view.establishedAt || (!view.readsProject && !view.readsReviewEvidence)) return null;

  const cert = view.certificate;
  const certApproval = view.certificateApproval;
  const conclusion = view.latestConclusion;
  const can = (action: string) => view.allowedActions.includes(`irb-council.${action}`);
  const lockedReason = (action: string) =>
    view.blockedActions.find((item) => item.action === `irb-council.${action}` && item.code !== "ACTION_NOT_GRANTED")?.reason ?? "";

  const pendingCert = certApproval?.status === "PENDING";
  const canSubmit = can("submit-certificate");
  const submitBlockedReason = !canSubmit ? lockedReason("submit-certificate") : !view.endDate ? t("Đề tài chưa có ngày kết thúc; cần xác định hạn hiệu lực trước khi trình cấp Giấy chứng nhận.") : "";
  const submitVisible = !cert && (canSubmit || (!!lockedReason("submit-certificate") && conclusion?.status === "finalized" && conclusion.decision === "approved" && !pendingCert));
  const signVisible = !cert && pendingCert && (can("sign-certificate") || !!lockedReason("sign-certificate"));

  const shouldRender = Boolean(
    cert ||
      view.conclusionInRevision ||
      certApproval ||
      (conclusion?.status === "finalized" && conclusion.decision === "approved") ||
      submitVisible ||
      signVisible
  );
  if (!shouldRender) return null;

  const isBusy = busy || submitting;

  async function handleSubmit() {
    setError("");
    setSubmitting(true);
    try {
      const next = await submitIrbCertificate(projectId, note.trim(), view.contextVersion);
      setNote("");
      onUpdated(next, t("Đã lập tờ trình cấp Giấy chứng nhận đạo đức (IRB)."));
    } catch (thrown) {
      setError((thrown as IrbApiError)?.message ?? t("Không thể lập tờ trình cấp Giấy chứng nhận."));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDialogConfirm(reason: string) {
    if (!dialog) return;
    setError("");
    const next = await decideIrbCertificate(projectId, dialog, reason, view.contextVersion);
    const msg = dialog === "approve" ? t("Đã ký cấp Giấy chứng nhận đạo đức (IRB).") : t("Đã trả lại kết luận cho Thư ký hội đồng IRB chỉnh sửa.");
    setDialog(null);
    onUpdated(next, msg);
  }

  const documentInput: IrbCertificateDocumentInput | null = cert
    ? {
        certificateNumber: cert.certificateNumber,
        project: {
          code: cert.snapshot.projectCode ?? view.projectCode,
          title: cert.snapshot.projectTitle || view.projectTitle || "Đề tài nghiên cứu",
          piName: cert.snapshot.piName ?? view.piName,
          unitName: cert.snapshot.hostOrganizationUnitName || view.hostOrganizationUnitName
        },
        establishmentDecisionNumber: cert.snapshot.establishmentDecisionNumber ?? view.establishmentDecisionNumber,
        dossierVersion: cert.snapshot.dossierVersion ?? cert.dossierVersion,
        researchSubjects: cert.snapshot.researchSubjects,
        riskLevelLabel: cert.snapshot.riskLevelLabel,
        meetingDate: cert.snapshot.meetingDate,
        decisionLabel: cert.snapshot.decisionLabel,
        summaryComment: cert.snapshot.summaryComment,
        conditionsOrRequirements: cert.snapshot.conditionsOrRequirements,
        issuedAt: cert.issuedAt,
        validFrom: cert.validFrom,
        validUntil: cert.validUntil,
        issuedByName: cert.issuedByName || cert.snapshot.issuedByName,
        issuedByRole: cert.issuedByRole ?? cert.snapshot.issuedByRole
      }
    : null;

  const badge = cert ? (
    <span className="status-badge success">{t("Đã cấp giấy")}</span>
  ) : pendingCert ? (
    <span className="status-badge info">{t("Đang trình cấp giấy")}</span>
  ) : view.conclusionInRevision ? (
    <span className="status-badge warning">{t("Chờ Thư ký chỉnh sửa")}</span>
  ) : (
    <span className="status-badge neutral">{t("Chưa trình cấp giấy")}</span>
  );

  return (
    <div className="form-section-inline">
      <SectionCard
        title="Giấy chứng nhận đạo đức trong nghiên cứu Y sinh học (IRB)"
        subtitle={
          cert
            ? tf("Số: {number} · Cấp ngày {date}", {
                number: cert.certificateNumber,
                date: formatDate(cert.issuedAt)
              })
            : certApproval
              ? tf("{stage} · {status}", {
                  stage: t(certApproval.stageLabel),
                  status: t(certApproval.statusLabel)
                })
              : t("Trình kết luận chấp thuận qua tờ trình IRB_CERTIFICATE 4 bước")
        }
        action={badge}
      >
        <p className="form-error" role="alert" aria-live="polite">
          {error}
        </p>

        {cert && documentInput ? (
          <div className="form-section-inline">
            <p className="state-message success" role="status">
              <Award size={16} aria-hidden="true" />{" "}
              {tf("Giấy chứng nhận số {number} có hiệu lực từ {from} đến {until}.", {
                number: cert.certificateNumber,
                from: formatDate(cert.validFrom),
                until: formatDate(cert.validUntil)
              })}
            </p>
            <div className="meta-grid">
              <div className="meta-item">
                <span className="meta-label">{t("Số Giấy chứng nhận")}</span>
                <strong>{cert.certificateNumber}</strong>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Tên đề tài")}</span>
                <span>{cert.snapshot.projectTitle || view.projectTitle}</span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Mã đề tài")}</span>
                <span>{cert.snapshot.projectCode || view.projectCode || "—"}</span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Chủ nhiệm đề tài")}</span>
                <span>{cert.snapshot.piName || view.piName || "—"}</span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Đơn vị chủ trì")}</span>
                <span>{cert.snapshot.hostOrganizationUnitName || view.hostOrganizationUnitName || "—"}</span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Mức độ rủi ro")}</span>
                <span>{t(cert.snapshot.riskLevelLabel)}</span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Ngày họp hội đồng")}</span>
                <span>{formatUtcDate(cert.snapshot.meetingDate)}</span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Người ký cấp")}</span>
                <span>
                  {cert.issuedByName} ({t(cert.signerTitle)})
                </span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Ngày ký")}</span>
                <span>{formatDate(cert.issuedAt)}</span>
              </div>
              <div className="meta-item">
                <span className="meta-label">{t("Hiệu lực từ – đến")}</span>
                <span>
                  {formatDate(cert.validFrom)} – {formatDate(cert.validUntil)}
                </span>
              </div>
            </div>
            <div>
              <p className="meta-label">{t("Đối tượng nghiên cứu")}</p>
              <p>{cert.snapshot.researchSubjects}</p>
            </div>
            <div>
              <p className="meta-label">{t("Ý kiến kết luận hội đồng")}</p>
              <p>{cert.snapshot.summaryComment}</p>
            </div>
            <div className="button-row">
              <button className="button primary" type="button" onClick={() => setPreviewOpen(true)}>
                <FileDown size={16} aria-hidden="true" />
                {t("Xem trước & Xuất Giấy chứng nhận (.docx)")}
              </button>
            </div>
          </div>
        ) : (
          <>
            {view.conclusionInRevision ? (
              <p className="state-message warning" role="status">
                {certApproval?.lastNote
                  ? tf("Tờ trình Giấy chứng nhận đã bị trả lại ({reason}). Thư ký hội đồng cần sửa, chốt lại kết luận mới để trình lại.", {
                      reason: certApproval.lastNote
                    })
                  : t("Tờ trình Giấy chứng nhận đã bị trả lại. Thư ký hội đồng cần sửa, chốt lại kết luận mới để trình lại.")}
              </p>
            ) : null}

            {pendingCert && view.readsProject && certApproval ? (
              <p className="state-message info" role="status">
                {tf("Đang trình cấp Giấy chứng nhận đạo đức ({stage}).", {
                  stage: t(certApproval.stageLabel)
                })}
              </p>
            ) : null}

            {submitVisible ? (
              <div className="admin-form compact-form">
                {!view.endDate ? (
                  <p className="state-message warning" role="status">
                    {t("Đề tài chưa có ngày kết thúc; cần xác định hạn hiệu lực trước khi trình cấp Giấy chứng nhận.")}
                  </p>
                ) : null}
                {canSubmit ? (
                  <label className="field">
                    <span>{t("Ghi chú trình cấp Giấy chứng nhận (tùy chọn)")}</span>
                    <textarea
                      rows={2}
                      maxLength={2000}
                      value={note}
                      disabled={isBusy}
                      onChange={(event) => setNote(event.target.value)}
                    />
                  </label>
                ) : null}
                <button
                  className="button primary"
                  type="button"
                  disabled={isBusy || !canSubmit || !view.endDate}
                  title={submitBlockedReason || undefined}
                  onClick={() => void handleSubmit()}
                >
                  <Send size={16} aria-hidden="true" />
                  {t("Lập tờ trình cấp Giấy chứng nhận đạo đức")}
                </button>
                {submitBlockedReason ? <p className="record-meta">{submitBlockedReason}</p> : null}
              </div>
            ) : null}

            {signVisible ? (
              <div className="form-section-inline">
                <div className="button-row">
                  <button
                    className="button primary"
                    type="button"
                    disabled={isBusy || !can("sign-certificate")}
                    title={can("sign-certificate") ? undefined : lockedReason("sign-certificate")}
                    onClick={() => setDialog("approve")}
                  >
                    <Award size={16} aria-hidden="true" />
                    {t("Ký cấp Giấy chứng nhận")}
                  </button>
                  <button
                    className="button secondary"
                    type="button"
                    disabled={isBusy || !can("sign-certificate")}
                    onClick={() => setDialog("return")}
                  >
                    {t("Trả lại Thư ký sửa")}
                  </button>
                </div>
                {!can("sign-certificate") ? <p className="record-meta">{lockedReason("sign-certificate")}</p> : null}
              </div>
            ) : null}
          </>
        )}
      </SectionCard>

      {dialog === "approve" ? (
        <ReasonDialog
          title={t("Ký cấp Giấy chứng nhận đạo đức (IRB)")}
          description={t("Hệ thống sẽ tự động cấp số Giấy chứng nhận duy nhất và lưu hiệu lực đến ngày kết thúc đề tài.")}
          reasonLabel={t("Ghi chú (tùy chọn)")}
          requireReason={false}
          confirmLabel={t("Ký cấp Giấy chứng nhận")}
          onConfirm={handleDialogConfirm}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "return" ? (
        <ReasonDialog
          title={t("Trả lại kết luận cho Thư ký IRB")}
          description={t("Hệ thống sẽ tạo bản nháp kết luận mới (giữ nguyên bản cũ) để Thư ký hội đồng chỉnh sửa và trình lại.")}
          reasonLabel={t("Lý do trả lại")}
          requireReason={true}
          confirmLabel={t("Trả lại Thư ký sửa")}
          onConfirm={handleDialogConfirm}
          onClose={() => setDialog(null)}
        />
      ) : null}

      {documentInput ? (
        <OfficialDocumentDialog
          isOpen={previewOpen}
          onClose={() => setPreviewOpen(false)}
          title={t("Giấy chứng nhận chấp thuận về đạo đức trong nghiên cứu Y sinh học (IRB)")}
          subtitle={tf("Số {number} - {name}", {
            number: documentInput.certificateNumber,
            name: INSTITUTION_NAME
          })}
          html={previewOpen ? buildIrbCertificateHtml(documentInput) : ""}
          onDownloadWord={() => exportIrbCertificateWord(documentInput)}
        />
      ) : null}
    </div>
  );
}
