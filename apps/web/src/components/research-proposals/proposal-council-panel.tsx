"use client";

import { useEffect, useRef, useState } from "react";
import { FileDown, FileText, Send, UserMinus, UserPlus } from "lucide-react";
import { OfficialCouncilDecisionModal } from "@/components/research-proposals/official-council-decision-modal";
import { EmptyState } from "@/components/ui/empty-state";
import { Dialog } from "@/components/ui/dialog";
import { SectionCard } from "@/components/ui/section-card";
import { formatIntakeDate, intakeDateToIso } from "@/lib/intake-dates";
import { useI18n } from "@/lib/i18n";
import { exportCouncilMinutesWord } from "@/lib/word-export";
import {
  assignProposalReviewer,
  decideEvaluationCouncil,
  isNotEntitled,
  loadEvaluationCouncil,
  loadReviewerCandidates,
  revokeProposalReviewAssignment,
  submitEvaluationCouncil,
  type CouncilPosition,
  type CouncilStatus,
  type EvaluationApiError,
  type EvaluationCouncil,
  type ReviewerCandidates
} from "@/lib/proposal-evaluations-api";

const STATUS_TONE: Record<CouncilStatus, string> = { NOT_APPLICABLE: "neutral", FORMING: "warning", READY_TO_SUBMIT: "info", IN_APPROVAL: "info", ESTABLISHED: "success" };
const INVITATION_TONE = { invited: "warning", accepted: "success", declined: "danger" } as const;

/** Dialog xác nhận có (hoặc không) ô lý do và số quyết định tùy chọn; dùng cho thu hồi, ký, trả lại và từ chối lời mời. */
export function ReasonDialog({ title, description, reasonLabel, requireReason = true, decisionNumberLabel, confirmLabel, onConfirm, onClose }: { title: string; description?: string; reasonLabel?: string; requireReason?: boolean; decisionNumberLabel?: string; confirmLabel: string; onConfirm: (reason: string, decisionNumber?: string) => Promise<void>; onClose: () => void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  const [decisionNumber, setDecisionNumber] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const needsReason = Boolean(reasonLabel);
  const blocked = needsReason && requireReason && !reason.trim();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (blocked || busy) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm(reason.trim(), decisionNumber.trim() || undefined);
    } catch (thrown) {
      setError(thrown instanceof Error ? thrown.message : t("Không thể thực hiện thao tác."));
      setBusy(false);
    }
  }

  return (
    <Dialog className="form-dialog" label={title} onClose={() => { if (!busy) onClose(); }}>
      <SectionCard title={title} subtitle={description}>
        <form className="admin-form" onSubmit={(event) => void submit(event)}>
          {decisionNumberLabel ? (
            <label className="field">
              <span>{decisionNumberLabel}</span>
              <input maxLength={60} placeholder={t("Để trống để hệ thống tự động cấp")} value={decisionNumber} onChange={(event) => setDecisionNumber(event.target.value)} />
            </label>
          ) : null}
          {needsReason ? (
            <label className="field">
              <span>{reasonLabel}{requireReason ? " *" : ""}</span>
              <textarea autoFocus rows={3} maxLength={1000} required={requireReason} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
          ) : null}
          <p className="form-error" role="alert" aria-live="polite">{error}</p>
          <div className="button-row">
            <button className="button" type="button" disabled={busy} onClick={onClose}>{t("Hủy")}</button>
            <button className="button primary" type="submit" disabled={busy || blocked} title={blocked ? t("Nhập lý do để tiếp tục") : undefined}>{busy ? t("Đang xử lý") : confirmLabel}</button>
          </div>
        </form>
      </SectionCard>
    </Dialog>
  );
}

type DialogKind = { type: "revoke"; assignmentId: string; name: string } | { type: "sign" } | { type: "return" } | null;

export type CouncilProposalInfo = {
  code?: string | null;
  title: string;
  ownerDisplayName?: string | null;
  hostOrganizationUnitName?: string | null;
  proposalTypeCode?: string | null;
  startDate?: string | null;
};

/**
 * Hội đồng thẩm định (spec hội đồng §10 S2/S4/S5). Mọi nút do `viewer.*` của backend quyết định; nút bị khóa vẫn hiện
 * kèm lý do. 401/403 thì panel ẩn (người xem không thuộc nhóm lập/rà soát/ký).
 */
export function ProposalCouncilPanel({ proposalId, proposalInfo, onChanged }: { proposalId: string; proposalInfo?: CouncilProposalInfo; onChanged: () => void }) {
  const { t, tf } = useI18n();
  const [council, setCouncil] = useState<EvaluationCouncil | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "hidden" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [blockers, setBlockers] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [showCouncilDocModal, setShowCouncilDocModal] = useState(false);
  const [submitNote, setSubmitNote] = useState("");

  const [position, setPosition] = useState("");
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<ReviewerCandidates["users"]>([]);
  const [candidateState, setCandidateState] = useState<"idle" | "loading" | "error">("idle");
  const [reviewerUserId, setReviewerUserId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const requestSeq = useRef(0);

  async function refresh() {
    try {
      setCouncil(await loadEvaluationCouncil(proposalId));
      setState("ready");
    } catch (thrown) {
      if (isNotEntitled(thrown)) { setState("hidden"); return; }
      setLoadError(thrown instanceof Error ? thrown.message : t("Không tải được hội đồng thẩm định."));
      setState("error");
    }
  }

  useEffect(() => {
    void refresh();
  }, [proposalId]);

  const openSlots = council?.slots.filter((slot) => slot.filled < slot.required) ?? [];
  const canInvite = Boolean(council?.viewer.canInvite) && council?.status !== "IN_APPROVAL";
  const activePosition = openSlots.some((slot) => slot.position === position) ? position : "";

  // Tìm ứng viên theo vị trí, debounce 300 ms; bỏ kết quả của request cũ.
  useEffect(() => {
    if (!canInvite || !activePosition) { setCandidates([]); setCandidateState("idle"); return; }
    const seq = ++requestSeq.current;
    setCandidateState("loading");
    const timer = window.setTimeout(() => {
      loadReviewerCandidates(proposalId, query.trim(), activePosition as CouncilPosition)
        .then((data) => { if (seq === requestSeq.current) { setCandidates(data.users); setCandidateState("idle"); } })
        .catch(() => { if (seq === requestSeq.current) { setCandidates([]); setCandidateState("error"); } });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [proposalId, canInvite, activePosition, query, council?.members.length]);

  if (state === "loading") return <p className="state-message">{t("Đang tải hội đồng thẩm định...")}</p>;
  if (state === "hidden") return null;
  if (state === "error" || !council) return (
    <p className="state-message error" role="alert">{loadError || t("Không tải được hội đồng thẩm định.")} <button className="button" type="button" onClick={() => { setState("loading"); void refresh(); }}>{t("Thử lại")}</button></p>
  );

  const { viewer, approval } = council;

  function fail(thrown: unknown) {
    const apiError = thrown as EvaluationApiError;
    setError(apiError?.message ?? t("Không thể thực hiện thao tác."));
    setBlockers(apiError?.blockers ?? []);
    if (apiError?.code === "CONTEXT_VERSION_MISMATCH") void refresh();
  }

  async function run(work: () => Promise<unknown>, success: string) {
    setError("");
    setBlockers([]);
    setMessage("");
    setBusy(true);
    try {
      await work();
      setMessage(success);
      await refresh();
      onChanged();
    } catch (thrown) {
      fail(thrown);
    } finally {
      setBusy(false);
    }
  }

  function invite(event: React.FormEvent) {
    event.preventDefault();
    if (!activePosition) { setError(t("Chọn vị trí trong hội đồng.")); return; }
    if (!reviewerUserId) { setError(t("Chọn người được mời.")); return; }
    void run(async () => {
      await assignProposalReviewer(proposalId, { reviewerUserId, assignmentRole: activePosition as CouncilPosition, dueDate: dueDate ? intakeDateToIso(dueDate, true) : undefined, contextVersion: council!.contextVersion });
      setReviewerUserId("");
      setDueDate("");
      setQuery("");
    }, t("Đã gửi lời mời."));
  }

  async function dialogAction(reason: string, decisionNumber?: string) {
    if (!dialog) return;
    const version = council!.contextVersion;
    try {
      if (dialog.type === "revoke") await revokeProposalReviewAssignment(proposalId, dialog.assignmentId, reason, version);
      else await decideEvaluationCouncil(proposalId, dialog.type === "sign" ? "sign" : "return", reason, version, dialog.type === "sign" ? decisionNumber : undefined);
    } catch (thrown) {
      if ((thrown as EvaluationApiError)?.code === "CONTEXT_VERSION_MISMATCH") void refresh();
      throw thrown;
    }
    setMessage(dialog.type === "revoke" ? t("Đã thu hồi lời mời.") : dialog.type === "sign" ? t("Đã ký thành lập hội đồng.") : t("Đã trả lại tờ trình."));
    setDialog(null);
    await refresh();
    onChanged();
  }

  const showSignControls = council.status === "IN_APPROVAL" && (viewer.canSign || viewer.canReturn || Boolean(viewer.signBlockedReason));
  const subtitleBase = council.status === "ESTABLISHED"
    ? (council.establishedAt ? tf("Đã thành lập ngày {date}", { date: formatIntakeDate(council.establishedAt) }) : t("Đã thành lập"))
    : council.status === "IN_APPROVAL" && approval ? `${council.statusLabel} · ${approval.stageLabel}` : council.statusLabel;
  const subtitle = council.decisionNumber ? `${subtitleBase} · ${tf("Số QĐ: {number}", { number: council.decisionNumber })}` : subtitleBase;

  return (
    <SectionCard
      title={t("Hội đồng thẩm định")}
      subtitle={subtitle}
      action={<span className={`status-badge ${STATUS_TONE[council.status]}`}>{council.statusLabel}</span>}
    >
      {council.legacyRound ? <p className="record-meta">{t("Hội đồng theo quy tắc cũ (vòng trước khi áp dụng cơ cấu Chủ tịch/Thư ký).")}</p> : null}

      <p className="record-meta" aria-label={t("Tiến độ nhận lời theo vị trí")}>
        {council.slots.map((slot, index) => (
          <span key={slot.position} title={tf("Đã mời {invited}, đã nhận lời {accepted}", { invited: slot.filled, accepted: slot.accepted })}>{index ? " · " : ""}{slot.positionLabel} {slot.accepted}/{slot.required}</span>
        ))}
        {` · ${tf("Tổng số thành viên cấu hình: {count}", { count: council.config.memberCount })}`}
      </p>

      <p className="form-error" role="alert" aria-live="polite">{error}</p>
      {blockers.length ? <ul className="plain-list form-error">{blockers.map((item) => <li key={item}>{item}</li>)}</ul> : null}
      {message ? <p className="state-message success" role="status">{message}</p> : null}

      {council.members.length ? (
        <>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách thành viên hội đồng")}>
          <table className="data-table">
            <thead>
              <tr><th>{t("Họ tên")}</th><th>{t("Đơn vị")}</th><th>{t("Vị trí")}</th><th>{t("Lời mời")}</th><th>{t("Lý do từ chối")}</th><th>{t("Hạn")}</th><th>{t("Người mời")}</th>{viewer.canRevoke ? <th>{t("Thao tác")}</th> : null}</tr>
            </thead>
            <tbody>
              {council.members.map((member) => (
                <tr key={member.assignmentId}>
                  <td><span className="record-title">{member.displayName}</span><span className="record-meta">{member.username}</span></td>
                  <td>{member.unit}</td>
                  <td>{member.assignmentRoleLabel}{member.scoring ? "" : <span className="record-meta">{t("Không chấm phiếu")}</span>}</td>
                  <td><span className={`status-badge ${INVITATION_TONE[member.invitationStatus]}`}>{member.invitationStatusLabel}</span></td>
                  <td>{member.declineReason || "—"}</td>
                  <td>{member.dueDate ? formatIntakeDate(member.dueDate) : t("Không đặt hạn")}</td>
                  <td>{member.assignedByDisplayName}</td>
                  {viewer.canRevoke ? (
                    <td>
                      <button className="button icon-button danger" type="button" title={t("Thu hồi lời mời")} aria-label={tf("Thu hồi lời mời của {name}", { name: member.displayName })} disabled={busy} onClick={() => setDialog({ type: "revoke", assignmentId: member.assignmentId, name: member.displayName })}>
                        <UserMinus size={16} aria-hidden="true" />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mobile-list">
          {council.members.map((member) => (
            <article className="list-card" key={member.assignmentId}>
              <div className="list-card-header">
                <span className="record-title">{member.displayName}</span>
                <span className={`status-badge ${INVITATION_TONE[member.invitationStatus]}`}>{member.invitationStatusLabel}</span>
              </div>
              <span className="record-meta">{member.assignmentRoleLabel}{member.scoring ? "" : ` · ${t("Không chấm phiếu")}`} · {member.unit}</span>
              <span className="record-meta">{member.dueDate ? tf("Hạn {date}", { date: formatIntakeDate(member.dueDate) }) : t("Không đặt hạn")} · {tf("Người mời: {name}", { name: member.assignedByDisplayName })}</span>
              {member.declineReason ? <span className="record-meta">{tf("Lý do từ chối: {reason}", { reason: member.declineReason })}</span> : null}
              {viewer.canRevoke ? (
                <button className="button danger" type="button" aria-label={tf("Thu hồi lời mời của {name}", { name: member.displayName })} disabled={busy} onClick={() => setDialog({ type: "revoke", assignmentId: member.assignmentId, name: member.displayName })}>{t("Thu hồi")}</button>
              ) : null}
            </article>
          ))}
        </div>
        </>
      ) : (
        <EmptyState title={t("Chưa có thành viên được mời")} message={canInvite ? t("Chọn vị trí và mời người đầu tiên để lập hội đồng.") : t("Danh sách thành viên chưa có hoặc không được hiển thị cho tài khoản này.")} />
      )}

      {council.status === "IN_APPROVAL" ? (
        <p className="state-message warning" role="status">{t("Danh sách bị khóa trong khi trình ký. Trả lại tờ trình để thay đổi.")}</p>
      ) : canInvite ? (
        <form className="admin-form compact-form" onSubmit={invite} aria-label={t("Mời thành viên hội đồng")}>
          <div className="section-mini-heading">{t("Mời thành viên")}</div>
          {openSlots.length ? (
            <>
              <div className="form-grid two">
                <label className="field">
                  <span>{t("Vị trí")} *</span>
                  <select required value={activePosition} onChange={(event) => { setPosition(event.target.value); setReviewerUserId(""); }}>
                    <option value="">{t("Chọn vị trí còn trống")}</option>
                    {openSlots.map((slot) => <option key={slot.position} value={slot.position}>{tf("{position} (còn {count})", { position: slot.positionLabel, count: slot.required - slot.filled })}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>{t("Hạn đánh giá (tùy chọn)")}</span>
                  <input type="date" lang="vi" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
                </label>
              </div>
              <label className="field">
                <span>{t("Tìm người được mời (tên hoặc tài khoản)")}</span>
                <input value={query} disabled={!activePosition} onChange={(event) => setQuery(event.target.value)} />
              </label>
              <label className="field">
                <span>{t("Người được mời")} *</span>
                <select required disabled={!activePosition} value={reviewerUserId} onChange={(event) => setReviewerUserId(event.target.value)}>
                  <option value="">{candidateState === "loading" ? t("Đang tìm...") : t("Chọn người đủ điều kiện")}</option>
                  {candidates.map((user) => <option key={user.id} value={user.id}>{user.displayName} ({user.username ?? t("Chưa có tên đăng nhập")})</option>)}
                </select>
              </label>
              {activePosition && candidateState === "error" ? <p className="form-error" role="alert">{t("Không tải được danh sách người được mời.")}</p> : null}
              {activePosition && candidateState === "idle" && !candidates.length ? <p className="record-meta">{t("Không có tài khoản phù hợp. Chủ nhiệm, thành viên đề tài, chuyên viên phụ trách và người đã có vị trí không xuất hiện.")}</p> : null}
              <button className="button primary" type="submit" disabled={busy || !activePosition || !reviewerUserId}>
                <UserPlus size={16} aria-hidden="true" />
                {busy ? t("Đang gửi") : t("Gửi lời mời")}
              </button>
            </>
          ) : <p className="record-meta">{tf("Đã đủ thành viên cho mọi vị trí theo cấu hình ({count} người).", { count: council.config.memberCount })}</p>}
        </form>
      ) : viewer.inviteBlockedReason ? (
        <p className="record-meta">{viewer.inviteBlockedReason}</p>
      ) : null}

      {council.status === "FORMING" || council.status === "READY_TO_SUBMIT" ? (
        <div className="form-section-inline">
          <div className="section-mini-heading">{t("Điều kiện trình")}</div>
          {council.blockers.length ? (
            <ul className="plain-list">{council.blockers.map((item) => <li key={item} className="record-meta">{item}</li>)}</ul>
          ) : <p className="record-meta">{t("Đủ thành viên, mọi người đã chấp nhận.")}</p>}
        </div>
      ) : null}

      {viewer.canSubmit || (council.status === "READY_TO_SUBMIT" || council.status === "FORMING") && viewer.submitBlockedReason ? (
        <div className="admin-form compact-form">
          {viewer.canSubmit ? (
            <label className="field">
              <span>{t("Ghi chú trình (tùy chọn)")}</span>
              <textarea rows={2} maxLength={1000} value={submitNote} onChange={(event) => setSubmitNote(event.target.value)} />
            </label>
          ) : null}
          <button
            className="button primary"
            type="button"
            disabled={busy || !viewer.canSubmit}
            title={viewer.canSubmit ? undefined : viewer.submitBlockedReason}
            onClick={() => void run(async () => { await submitEvaluationCouncil(proposalId, council.contextVersion, submitNote.trim()); setSubmitNote(""); }, t("Đã lập tờ trình thành lập hội đồng."))}
          >
            <Send size={16} aria-hidden="true" />
            {t("Lập tờ trình thành lập hội đồng")}
          </button>
          {!viewer.canSubmit && viewer.submitBlockedReason ? <p className="record-meta">{viewer.submitBlockedReason}</p> : null}
        </div>
      ) : null}

      {approval?.lastNote && council.status !== "ESTABLISHED" ? <p className="record-meta">{tf("Ghi chú gần nhất ({stage}): {note}", { stage: approval.stageLabel, note: approval.lastNote })}</p> : null}

      {showSignControls ? (
        <div className="button-row">
          <button className="button primary" type="button" disabled={busy || !viewer.canSign} title={viewer.canSign ? undefined : viewer.signBlockedReason} onClick={() => setDialog({ type: "sign" })}>{t("Ký thành lập hội đồng")}</button>
          {viewer.canReturn ? <button className="button" type="button" disabled={busy} onClick={() => setDialog({ type: "return" })}>{t("Trả lại")}</button> : null}
        </div>
      ) : null}
      {showSignControls && !viewer.canSign && viewer.signBlockedReason ? <p className="record-meta">{viewer.signBlockedReason}</p> : null}

      {council.members.length > 0 && proposalInfo ? (
        <div className="button-row" style={{ marginTop: 12 }}>
          <button className="button secondary" type="button" onClick={() => setShowCouncilDocModal(true)}>
            <FileText size={16} aria-hidden="true" />
            {t("Xem & Xuất QĐ Hội đồng (QĐ 1273)")}
          </button>
          <button
            className="button secondary"
            type="button"
            onClick={() => void exportCouncilMinutesWord({
              code: proposalInfo.code,
              title: proposalInfo.title,
              ownerDisplayName: proposalInfo.ownerDisplayName,
              councilMetadata: { decisionNumber: council.decisionNumber, members: council.members }
            })}
          >
            <FileDown size={16} aria-hidden="true" />
            {t("Xuất Biên bản họp HĐ (.docx)")}
          </button>
        </div>
      ) : null}

      {dialog?.type === "revoke" ? (
        <ReasonDialog title={tf("Thu hồi lời mời của {name}", { name: dialog.name })} description={t("Lịch sử lời mời vẫn được giữ lại.")} reasonLabel={t("Lý do thu hồi")} confirmLabel={t("Thu hồi")} onConfirm={dialogAction} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.type === "sign" ? (
        <ReasonDialog title={t("Ký thành lập hội đồng")} description={t("Sau khi ký, thành viên được đọc hồ sơ. Không hoàn tác.")} decisionNumberLabel={t("Số quyết định (tùy chọn)")} confirmLabel={t("Ký thành lập")} onConfirm={dialogAction} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.type === "return" ? (
        <ReasonDialog title={t("Trả lại tờ trình")} description={t("Hội đồng quay về trạng thái sẵn sàng trình để chỉnh sửa.")} reasonLabel={t("Lý do trả lại")} confirmLabel={t("Trả lại")} onConfirm={dialogAction} onClose={() => setDialog(null)} />
      ) : null}
      {proposalInfo ? (
        <OfficialCouncilDecisionModal
          isOpen={showCouncilDocModal}
          onClose={() => setShowCouncilDocModal(false)}
          proposal={{
            ...proposalInfo,
            councilMetadata: {
              decisionNumber: council.decisionNumber,
              decidedAt: council.decidedAt,
              decidedByName: council.decidedByName,
              decidedByRole: council.decidedByRole,
              members: council.members
            }
          }}
        />
      ) : null}
    </SectionCard>
  );
}
