"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Calendar, FileText, Send, UserMinus, UserPlus } from "lucide-react";
import { RoutingStatus } from "@/components/approvals/routing-status";
import { useSession } from "@/components/auth/session-provider";
import { IrbCertificateSection } from "@/components/projects/irb-certificate-section";
import { IrbCouncilReviewSection } from "@/components/projects/irb-council-review-section";
import { OfficialDocumentDialog } from "@/components/research-proposals/official-document-dialog";
import { ReasonDialog } from "@/components/research-proposals/proposal-council-panel";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { buildDecisionHtml } from "@/lib/decision-document";
import { irbCouncilDecisionDocument } from "@/lib/decision-templates";
import { useI18n } from "@/lib/i18n";
import { INSTITUTION_NAME } from "@/lib/institution";
import {
  IRB_COUNCIL_ROLES,
  IRB_COUNCIL_ROLE_LABELS,
  decideIrbCouncil,
  getIrbCouncil,
  inviteIrbMember,
  irbCouncilCandidates,
  respondIrbInvitation,
  revokeIrbMember,
  saveIrbCouncilDraft,
  submitIrbCouncil,
  type IrbApiError,
  type IrbCandidate,
  type IrbCouncilMember,
  type IrbCouncilRole,
  type IrbCouncilView
} from "@/lib/irb-council-api";
import { INVITATION_STATUS_LABELS, projectStatusLabel } from "@/lib/projects-api";
import { exportIrbCouncilDecisionWord } from "@/lib/word-export";

const INVITATION_TONE: Record<string, string> = {
  invited: "warning",
  accepted: "success",
  declined: "danger",
  revoked: "neutral"
};

type DialogKind =
  | { type: "revoke"; memberId: string; name: string }
  | { type: "decline"; memberId: string }
  | { type: "sign" }
  | { type: "return" }
  | { type: "reject" }
  | null;

function formatDate(value?: string | null) {
  return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(value)) : "—";
}

function formatUtcDate(value?: string | null) {
  return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC" }).format(new Date(value)) : "—";
}

/**
 * Hội đồng Đạo đức (IRB) — Story 22.2.
 * Người có `project.read` thấy đầy đủ cơ cấu, lưu nháp ngày họp dự kiến và mời/thu hồi thành viên.
 * Người chỉ có ghế IRB (trước khi thành lập) chỉ thấy tên đề tài, mã, ngày họp dự kiến và thông tin lời mời của mình.
 */
export function IrbCouncilPanel({ projectId }: { projectId: string }) {
  const { account } = useSession();
  const { t, tf } = useI18n();
  const [view, setView] = useState<IrbCouncilView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "hidden" | "error" | "declined">("loading");
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [details, setDetails] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [docModal, setDocModal] = useState(false);
  const [submitNote, setSubmitNote] = useState("");

  const [meetingDate, setMeetingDate] = useState("");
  const [role, setRole] = useState<IrbCouncilRole | "">("");
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<IrbCandidate[]>([]);
  const [candidateState, setCandidateState] = useState<"idle" | "loading" | "error">("idle");
  const [userId, setUserId] = useState("");
  const requestSeq = useRef(0);
  const statusRef = useRef<HTMLParagraphElement>(null);

  const can = (action: string) => !!view?.allowedActions.includes(`irb-council.${action}`);
  const lockedReason = (action: string) =>
    view?.blockedActions.find((item) => item.action === `irb-council.${action}` && item.code !== "ACTION_NOT_GRANTED")?.reason ?? "";

  async function refresh() {
    try {
      const next = await getIrbCouncil(projectId);
      setView(next);
      setMeetingDate(next.plannedMeetingDate ? next.plannedMeetingDate.slice(0, 10) : "");
      setStale(false);
      setState("ready");
    } catch (thrown) {
      const status = (thrown as IrbApiError).status;
      if (status === 401 || status === 403) {
        setState("hidden");
        return;
      }
      setLoadError(thrown instanceof Error ? thrown.message : t("Không tải được hội đồng đạo đức (IRB)."));
      setState("error");
    }
  }

  useEffect(() => {
    void refresh();
  }, [projectId]);

  const live = view?.members.filter((row) => row.invitationStatus !== "revoked") ?? [];
  const structure = view?.config?.structure;
  const openRoles = structure
    ? IRB_COUNCIL_ROLES.filter((item) => live.filter((row) => row.councilRole === item).length < structure[item])
    : [];
  const approval = view?.approval ?? null;
  const pending = approval?.status === "PENDING" || view?.status === "in_approval";
  const forming = !!view && view.readsProject && view.ethicsDossierStatus === "submitted" && !view.establishedAt && !pending;
  const canInvite = forming && can("invite");
  const activeRole = openRoles.includes(role as IrbCouncilRole) ? role : "";
  const inviteBlocked = !activeRole ? t("Chọn vị trí còn trống để mời.") : !userId ? t("Chọn người được mời.") : "";

  // Tìm ứng viên đủ điều kiện, debounce 300ms.
  useEffect(() => {
    if (!canInvite || !activeRole) {
      setCandidates([]);
      setCandidateState("idle");
      return;
    }
    const seq = ++requestSeq.current;
    setCandidates([]);
    setCandidateState("loading");
    const timer = window.setTimeout(() => {
      irbCouncilCandidates(projectId, query.trim())
        .then((users) => {
          if (seq === requestSeq.current) {
            setCandidates(users);
            setUserId((current) => (users.some((user) => user.id === current) ? current : ""));
            setCandidateState("idle");
          }
        })
        .catch(() => {
          if (seq === requestSeq.current) {
            setCandidates([]);
            setCandidateState("error");
          }
        });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [projectId, canInvite, activeRole, query, live.length]);

  useEffect(() => {
    if ((message || state === "declined") && document.activeElement === document.body) {
      statusRef.current?.focus();
    }
  }, [message, state, view]);

  if (state === "loading") return <p className="state-message">{t("Đang tải hội đồng đạo đức (IRB)...")}</p>;
  if (state === "hidden") {
    return (
      <p className="state-message error" role="alert">
        {t("Bạn không có quyền xem hội đồng đạo đức (IRB) của đề tài này.")}
      </p>
    );
  }
  if (state === "declined") {
    return (
      <SectionCard title="Hội đồng Đạo đức (IRB)">
        <p className="state-message success" role="status" ref={statusRef} tabIndex={-1}>
          {t("Bạn đã từ chối lời mời tham gia hội đồng đạo đức (IRB). Người mời đã được thông báo.")}
        </p>
        <div className="button-row">
          <Link className="button" href="/invitation-to-review">
            {t("Về trang Được mời phản biện")}
          </Link>
        </div>
      </SectionCard>
    );
  }
  if (state === "error" || !view) {
    return (
      <p className="state-message error" role="alert">
        {loadError || t("Không tải được hội đồng đạo đức (IRB).")}{" "}
        <button
          className="button"
          type="button"
          onClick={() => {
            setState("loading");
            void refresh();
          }}
        >
          {t("Thử lại")}
        </button>
      </p>
    );
  }

  function fail(thrown: unknown) {
    const apiError = thrown as IrbApiError;
    setError(apiError?.message ?? t("Không thể thực hiện thao tác."));
    setStale(apiError?.code === "CONTEXT_VERSION_MISMATCH");
    setDetails(apiError?.code === "COUNCIL_NOT_READY" ? apiError.blockers ?? [] : []);
  }

  async function run(work: () => Promise<unknown>, success: string) {
    setError("");
    setDetails([]);
    setMessage("");
    setStale(false);
    setBusy(true);
    try {
      await work();
      setMessage(success);
      await refresh();
    } catch (thrown) {
      fail(thrown);
    } finally {
      setBusy(false);
    }
  }

  function saveDraft(event: React.FormEvent) {
    event.preventDefault();
    void run(
      () => saveIrbCouncilDraft(projectId, meetingDate || null, view!.contextVersion),
      t("Đã lưu nháp thông tin hội đồng IRB.")
    );
  }

  function invite(event: React.FormEvent) {
    event.preventDefault();
    if (!activeRole || !userId) {
      setError(activeRole ? t("Chọn người được mời.") : t("Chọn vị trí trong hội đồng IRB."));
      return;
    }
    void run(async () => {
      await inviteIrbMember(projectId, userId, activeRole, view!.contextVersion);
      setUserId("");
      setQuery("");
    }, t("Đã gửi lời mời tham gia hội đồng IRB."));
  }

  async function dialogAction(reason: string, decisionNumber?: string) {
    if (!dialog) return;
    const version = view!.contextVersion;
    const done = {
      revoke: t("Đã thu hồi lời mời."),
      decline: "",
      sign: t("Đã ký quyết định thành lập hội đồng IRB."),
      return: t("Đã trả lại tờ trình thành lập hội đồng IRB."),
      reject: t("Đã từ chối tờ trình thành lập hội đồng IRB.")
    }[dialog.type];
    try {
      if (dialog.type === "revoke") {
        await revokeIrbMember(projectId, dialog.memberId, reason, version);
      } else if (dialog.type === "decline") {
        await respondIrbInvitation(projectId, dialog.memberId, "decline", reason);
      } else {
        const decision = dialog.type === "sign" ? "approve" : dialog.type;
        await decideIrbCouncil(
          projectId,
          decision,
          reason,
          version,
          dialog.type === "sign" ? decisionNumber : undefined
        );
      }
    } catch (thrown) {
      const code = (thrown as IrbApiError)?.code;
      if (code === "CONTEXT_VERSION_MISMATCH" || code === "COUNCIL_NOT_READY") {
        setDialog(null);
        fail(thrown);
        return;
      }
      throw thrown;
    }
    const kind = dialog.type;
    setDialog(null);
    if (kind === "decline") {
      setState("declined");
      return;
    }
    setError("");
    setDetails([]);
    setStale(false);
    setMessage(done);
    await refresh();
  }

  const ownSeat = view.members.find((row) => row.userId === account?.id && row.invitationStatus !== "revoked") ?? null;
  const ownInvitation = can("respond") && ownSeat?.invitationStatus === "invited" ? ownSeat : null;

  // Trước khi thành lập: người chỉ có ghế IRB (không có project.read) chỉ thấy thông tin tối giản + lời mời của mình.
  if (!view.readsProject && !view.establishedAt) {
    const seatTone = ownSeat ? INVITATION_TONE[ownSeat.invitationStatus] ?? "neutral" : "neutral";
    return (
      <div className="form-section-inline">
        <SectionCard
          title={view.projectTitle || t("Lời mời hội đồng đạo đức (IRB)")}
          subtitle={t("Thông tin lời mời tham gia hội đồng đạo đức (IRB)")}
          action={
            ownSeat ? (
              <span className={`status-badge ${seatTone}`}>
                {t(INVITATION_STATUS_LABELS[ownSeat.invitationStatus] ?? ownSeat.invitationStatus)}
              </span>
            ) : null
          }
        >
          <p className="form-error" role="alert" aria-live="polite">
            {error}
          </p>
          {message ? (
            <p className="state-message success" role="status" ref={statusRef} tabIndex={-1}>
              {message}
            </p>
          ) : null}

          <div className="meta-grid">
            <div className="meta-item">
              <span className="meta-label">{t("Tên đề tài")}</span>
              <span>{view.projectTitle || "—"}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">{t("Mã đề tài")}</span>
              <span>{view.projectCode || "—"}</span>
            </div>
            <div className="meta-item">
              <span className="meta-label">{t("Ngày họp dự kiến")}</span>
              <span>{view.plannedMeetingDate ? formatUtcDate(view.plannedMeetingDate) : t("Chưa ấn định")}</span>
            </div>
            {ownSeat ? (
              <>
                <div className="meta-item">
                  <span className="meta-label">{t("Vai trò được mời")}</span>
                  <span>{t(ownSeat.councilRoleLabel)}</span>
                </div>
                <div className="meta-item">
                  <span className="meta-label">{t("Người mời")}</span>
                  <span>{ownSeat.invitedByName || "—"}</span>
                </div>
                <div className="meta-item">
                  <span className="meta-label">{t("Ngày mời")}</span>
                  <span>{formatDate(ownSeat.invitedAt)}</span>
                </div>
              </>
            ) : null}
          </div>

          <p className="state-message info" role="status">
            {t("Hồ sơ đạo đức và danh sách hội đồng đầy đủ chỉ được mở sau khi hội đồng được Ban giám đốc ký thành lập.")}
          </p>

          {ownInvitation ? (
            <div className="button-row">
              <button
                className="button primary"
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => respondIrbInvitation(projectId, ownInvitation.id, "accept"),
                    t("Đã nhận lời tham gia hội đồng đạo đức (IRB).")
                  )
                }
              >
                {t("Đồng ý tham gia")}
              </button>
              <button
                className="button danger"
                type="button"
                disabled={busy}
                onClick={() => setDialog({ type: "decline", memberId: ownInvitation.id })}
              >
                {t("Từ chối")}
              </button>
            </div>
          ) : null}
        </SectionCard>

        {dialog?.type === "decline" ? (
          <ReasonDialog
            title={t("Từ chối lời mời hội đồng đạo đức (IRB)")}
            description={t("Sau khi từ chối, bạn không còn xem được hội đồng này.")}
            reasonLabel={t("Lý do từ chối")}
            confirmLabel={t("Từ chối lời mời")}
            onConfirm={dialogAction}
            onClose={() => setDialog(null)}
          />
        ) : null}
      </div>
    );
  }

  const showRevoke = forming && can("revoke");
  const submitVisible = forming && (can("submit") || !!lockedReason("submit"));
  const submitBlocked = !can("submit")
    ? lockedReason("submit")
    : view.blockers.length
      ? t("Chưa đủ điều kiện trình: xem danh sách điều kiện.")
      : "";
  const signVisible = pending && (can("sign") || !!lockedReason("sign"));
  const subtitleBase = view.establishedAt
    ? tf("Đã thành lập ngày {date}", { date: formatDate(view.establishedAt) })
    : pending
      ? approval
        ? tf("Đang trình · {stage}", { stage: t(approval.stageLabel) })
        : t("Đang trình ký thành lập")
      : t("Đang lập hội đồng");
  const subtitleWithDecision = view.establishmentDecisionNumber
    ? tf("{base} · Số QĐ: {number}", { base: subtitleBase, number: view.establishmentDecisionNumber })
    : subtitleBase;
  const subtitle = [
    tf("Vòng {round}", { round: view.roundNumber }),
    subtitleWithDecision,
    view.projectCode ? tf("Mã: {code}", { code: view.projectCode }) : null,
    view.projectStatus ? tf("Đề tài: {status}", { status: t(projectStatusLabel(view.projectStatus)) }) : null
  ]
    .filter(Boolean)
    .join(" · ");

  const decisionMembers = live.filter((member) => member.invitationStatus !== "declined");
  const irbDecisionInput = {
    project: {
      code: view.projectCode,
      title: view.projectTitle || "Đề tài nghiên cứu",
      piName: view.piName,
      unitName: view.hostOrganizationUnitName,
      startDate: view.startDate,
      endDate: view.endDate
    },
    decisionNumber: view.establishmentDecisionNumber,
    decidedAt: view.decidedAt ?? view.establishedAt,
    decidedByName: view.decidedByName,
    decidedByRole: view.decidedByRole,
    plannedMeetingDate: view.plannedMeetingDate,
    members: decisionMembers.map((member) => ({
      displayName: member.displayName,
      militaryRank: member.militaryRank,
      academicTitle: member.academicTitle,
      unit: member.unit,
      councilRole: member.councilRole,
      councilRoleLabel: member.councilRoleLabel
    }))
  };

  const badge = view.establishedAt ? (
    <span className="status-badge success">{t("Đã thành lập")}</span>
  ) : pending ? (
    <span className="status-badge info">{t("Đang trình ký")}</span>
  ) : (
    <span className="status-badge warning">{t("Đang lập")}</span>
  );

  const revokeButton = (member: IrbCouncilMember, mobile = false) =>
    member.invitationStatus === "revoked" ? null : mobile ? (
      <button
        className="button danger"
        type="button"
        disabled={busy}
        onClick={() => setDialog({ type: "revoke", memberId: member.id, name: member.displayName })}
      >
        {t("Thu hồi")}
      </button>
    ) : (
      <button
        className="button icon-button danger"
        type="button"
        title={t("Thu hồi lời mời")}
        aria-label={tf("Thu hồi lời mời của {name}", { name: member.displayName })}
        disabled={busy}
        onClick={() => setDialog({ type: "revoke", memberId: member.id, name: member.displayName })}
      >
        <UserMinus size={16} aria-hidden="true" />
      </button>
    );

  const reasonText = (member: IrbCouncilMember) =>
    member.invitationStatus === "revoked" ? member.revokeReason : member.declineReason;

  return (
    <div className="form-section-inline">
      <div className="button-row">
        {view.readsProject ? (
          <Link className="button" href={`/projects/${projectId}`}>
            {t("Quay lại đề tài")}
          </Link>
        ) : null}
        {view.readsEthicsDossier ? (
          <Link className="button" href={`/projects/${projectId}/ethics-dossier`}>
            {t("Mở hồ sơ đạo đức")}
          </Link>
        ) : null}
        {view.readsProject && decisionMembers.length > 0 ? (
          <button className="button secondary" type="button" onClick={() => setDocModal(true)}>
            <FileText size={16} aria-hidden="true" />
            {t("Xem & Xuất QĐ thành lập HĐ IRB")}
          </button>
        ) : null}
      </div>

      <SectionCard title={view.projectTitle || t("Hội đồng Đạo đức (IRB)")} subtitle={subtitle} action={badge}>
        {view.config ? (
          <p className="record-meta" aria-label={t("Tiến độ nhận lời theo vị trí")}>
            {IRB_COUNCIL_ROLES.map((item, index) => {
              const rows = live.filter((row) => row.councilRole === item);
              const accepted = rows.filter((row) => row.invitationStatus === "accepted").length;
              return (
                <span
                  key={item}
                  title={tf("Đã mời {invited}, đã nhận lời {accepted}", { invited: rows.length, accepted })}
                >
                  {index ? " · " : ""}
                  {t(IRB_COUNCIL_ROLE_LABELS[item])} {accepted}/{view.config!.structure[item]}
                </span>
              );
            })}
            {tf(" · Tổng số thành viên cấu hình: {count}", { count: view.config.memberCount })}
          </p>
        ) : null}

        {view.ethicsDossierStatus !== "submitted" && !view.establishedAt ? (
          <p className="state-message warning" role="status">
            {t("Hồ sơ đạo đức cần ở trạng thái Đã nộp trước khi lập thành phần và gửi lời mời hội đồng IRB.")}
          </p>
        ) : null}

        <p className="form-error" role="alert" aria-live="polite">
          {error}
          {stale ? (
            <>
              {" "}
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setStale(false);
                  void refresh();
                }}
              >
                {t("Tải lại")}
              </button>
            </>
          ) : null}
        </p>
        {details.length ? (
          <ul className="plain-list form-error">
            {details.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        {message ? (
          <p className="state-message success" role="status" ref={statusRef} tabIndex={-1}>
            {message}
          </p>
        ) : null}

        {ownInvitation ? (
          <div className="form-section-inline">
            <div className="section-mini-heading">{t("Lời mời của bạn")}</div>
            <p>
              {tf("Bạn được mời làm {role} hội đồng đạo đức (IRB) cho đề tài này (mời ngày {date}).", {
                role: t(ownInvitation.councilRoleLabel),
                date: formatDate(ownInvitation.invitedAt)
              })}
            </p>
            <div className="button-row">
              <button
                className="button primary"
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => respondIrbInvitation(projectId, ownInvitation.id, "accept"),
                    t("Đã nhận lời tham gia hội đồng đạo đức (IRB).")
                  )
                }
              >
                {t("Đồng ý tham gia")}
              </button>
              <button
                className="button danger"
                type="button"
                disabled={busy}
                onClick={() => setDialog({ type: "decline", memberId: ownInvitation.id })}
              >
                {t("Từ chối")}
              </button>
            </div>
          </div>
        ) : null}

        {pending && view.readsProject && approval ? (
          <p className="state-message warning" role="status">
            {tf(
              "Danh sách bị khóa khi trình ký ({stage}). Trưởng ban, Trưởng phòng chuyển bước ở mục \"Tờ trình qua Phòng KHQS\" bên dưới.",
              { stage: t(approval.stageLabel) }
            )}
          </p>
        ) : null}

        {canInvite ? (
          <form className="admin-form compact-form" onSubmit={saveDraft} aria-label={t("Thông tin nháp hội đồng IRB")}>
            <div className="section-mini-heading">{t("Thông tin nháp hội đồng")}</div>
            <div className="form-grid two">
              <label className="field">
                <span>{t("Ngày họp dự kiến")}</span>
                <input type="date" value={meetingDate} disabled={busy} onChange={(event) => setMeetingDate(event.target.value)} />
              </label>
            </div>
            <div className="button-row">
              <button className="button" type="submit" disabled={busy}>
                <Calendar size={16} aria-hidden="true" />
                {t("Lưu nháp ngày họp")}
              </button>
            </div>
          </form>
        ) : (
          <p className="record-meta">
            {tf("Ngày họp dự kiến: {date}", {
              date: view.plannedMeetingDate ? formatUtcDate(view.plannedMeetingDate) : t("Chưa ấn định")
            })}
          </p>
        )}

        {view.members.length ? (
          <>
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách thành viên hội đồng IRB")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Họ tên")}</th>
                    <th>{t("Đơn vị")}</th>
                    <th>{t("Vai trò")}</th>
                    <th>{t("Lời mời")}</th>
                    <th>{t("Lý do")}</th>
                    <th>{t("Ngày mời")}</th>
                    <th>{t("Người mời")}</th>
                    {showRevoke ? <th>{t("Thao tác")}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {view.members.map((member) => (
                    <tr key={member.id}>
                      <td>
                        <span className="record-title">{member.displayName}</span>
                        <span className="record-meta">{member.username}</span>
                      </td>
                      <td>{member.unit || "—"}</td>
                      <td>{t(member.councilRoleLabel)}</td>
                      <td>
                        <span className={`status-badge ${INVITATION_TONE[member.invitationStatus] ?? "neutral"}`}>
                          {t(INVITATION_STATUS_LABELS[member.invitationStatus] ?? member.invitationStatus)}
                        </span>
                      </td>
                      <td>{reasonText(member) || "—"}</td>
                      <td>{formatDate(member.invitedAt)}</td>
                      <td>{member.invitedByName || "—"}</td>
                      {showRevoke ? <td>{revokeButton(member)}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-list">
              {view.members.map((member) => (
                <article className="list-card" key={member.id}>
                  <div className="list-card-header">
                    <span className="record-title">{member.displayName}</span>
                    <span className={`status-badge ${INVITATION_TONE[member.invitationStatus] ?? "neutral"}`}>
                      {t(INVITATION_STATUS_LABELS[member.invitationStatus] ?? member.invitationStatus)}
                    </span>
                  </div>
                  <span className="record-meta">
                    {t(member.councilRoleLabel)} · {member.unit || "—"} · {tf("Mời ngày {date}", { date: formatDate(member.invitedAt) })}
                  </span>
                  {member.invitedByName ? (
                    <span className="record-meta">{tf("Người mời: {name}", { name: member.invitedByName })}</span>
                  ) : null}
                  {reasonText(member) ? (
                    <span className="record-meta">{tf("Lý do: {reason}", { reason: reasonText(member) ?? "" })}</span>
                  ) : null}
                  {showRevoke ? revokeButton(member, true) : null}
                </article>
              ))}
            </div>
          </>
        ) : (
          <EmptyState
            title="Chưa có thành viên được mời"
            message={
              canInvite
                ? t("Chọn vị trí và mời thành viên đầu tiên hoặc lưu ngày họp dự kiến cho bản nháp hội đồng IRB.")
                : t("Danh sách thành viên chưa có hoặc không được hiển thị cho tài khoản này.")
            }
          />
        )}

        {pending && view.readsProject && approval ? (
          <p className="state-message warning" role="status">
            {tf(
              "Danh sách bị khóa khi trình ký ({stage}). Trưởng ban, Trưởng phòng chuyển bước ở mục \"Tờ trình qua Phòng KHQS\" bên dưới.",
              { stage: t(approval.stageLabel) }
            )}
          </p>
        ) : null}

        {canInvite ? (
          <form className="admin-form compact-form" onSubmit={invite} aria-label={t("Mời thành viên hội đồng IRB")}>
            <div className="section-mini-heading">{t("Mời thành viên")}</div>
            {openRoles.length ? (
              <>
                <label className="field">
                  <span>{t("Vị trí *")}</span>
                  <select
                    required
                    value={activeRole}
                    onChange={(event) => {
                      setRole(event.target.value as IrbCouncilRole);
                      setUserId("");
                    }}
                  >
                    <option value="">{t("Chọn vị trí còn trống")}</option>
                    {openRoles.map((item) => (
                      <option key={item} value={item}>
                        {tf("{role} (còn {left})", {
                          role: t(IRB_COUNCIL_ROLE_LABELS[item]),
                          left: view.config!.structure[item] - live.filter((row) => row.councilRole === item).length
                        })}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{t("Tìm người được mời (tên hoặc tài khoản)")}</span>
                  <input value={query} disabled={!activeRole} onChange={(event) => setQuery(event.target.value)} />
                </label>
                <label className="field">
                  <span>{t("Người được mời *")}</span>
                  <select required disabled={!activeRole} value={userId} onChange={(event) => setUserId(event.target.value)}>
                    <option value="">{candidateState === "loading" ? t("Đang tìm...") : t("Chọn người đủ điều kiện")}</option>
                    {candidates.map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.displayName} ({user.username}){user.unit ? ` · ${user.unit}` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {activeRole && candidateState === "error" ? (
                  <p className="form-error" role="alert">
                    {t("Không tải được danh sách người được mời.")}
                  </p>
                ) : null}
                {activeRole && candidateState === "idle" && candidates.length >= 50 ? (
                  <p className="record-meta">{t("Chỉ hiện 50 người đầu tiên. Nhập thêm tên hoặc tài khoản để thu hẹp.")}</p>
                ) : null}
                {activeRole && candidateState === "idle" && !candidates.length ? (
                  <p className="record-meta">
                    {t(
                      "Không có tài khoản phù hợp. Thành viên đề tài, Quản trị hệ thống, người chưa có lý lịch khoa học và người đã có vị trí không xuất hiện."
                    )}
                  </p>
                ) : null}
                <button
                  className="button primary"
                  type="submit"
                  disabled={busy || !activeRole || !userId}
                  title={inviteBlocked || undefined}
                  aria-describedby={inviteBlocked ? "irb-invite-blocked" : undefined}
                >
                  <UserPlus size={16} aria-hidden="true" />
                  {busy ? t("Đang gửi") : t("Gửi lời mời")}
                </button>
                {inviteBlocked ? (
                  <p className="record-meta" id="irb-invite-blocked">
                    {inviteBlocked}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="record-meta">
                {tf("Đã đủ thành viên cho mọi vị trí theo cấu hình ({count} người).", { count: view.config?.memberCount ?? 0 })}
              </p>
            )}
          </form>
        ) : lockedReason("invite") ? (
          <p className="record-meta">{lockedReason("invite")}</p>
        ) : null}

        {forming && view.readsProject ? (
          <div className="form-section-inline">
            <div className="section-mini-heading">{t("Điều kiện hoàn thiện thành phần")}</div>
            {view.blockers.length ? (
              <ul className="plain-list">
                {view.blockers.map((item) => (
                  <li key={item} className="record-meta">
                    {item}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="record-meta">{t("Đủ cơ cấu, mọi thành viên đã nhận lời.")}</p>
            )}
          </div>
        ) : null}

        {submitVisible ? (
          <div className="admin-form compact-form">
            {can("submit") ? (
              <label className="field">
                <span>{t("Ghi chú trình (tùy chọn)")}</span>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={submitNote}
                  disabled={busy}
                  onChange={(event) => setSubmitNote(event.target.value)}
                />
              </label>
            ) : null}
            <button
              className="button primary"
              type="button"
              disabled={busy || !!submitBlocked}
              title={submitBlocked || undefined}
              onClick={() =>
                void run(async () => {
                  await submitIrbCouncil(projectId, submitNote.trim(), view.contextVersion);
                  setSubmitNote("");
                }, t("Đã lập tờ trình thành lập hội đồng IRB."))
              }
            >
              <Send size={16} aria-hidden="true" />
              {t("Lập tờ trình thành lập hội đồng IRB")}
            </button>
            {submitBlocked ? <p className="record-meta">{submitBlocked}</p> : null}
          </div>
        ) : null}

        {approval?.lastNote && !view.establishedAt ? (
          <p className="record-meta">
            {tf("Ghi chú gần nhất ({stage} · {status}): {note}", {
              stage: t(approval.stageLabel),
              status: t(approval.statusLabel),
              note: approval.lastNote
            })}
          </p>
        ) : null}

        {signVisible ? (
          <>
            <div className="button-row">
              <button
                className="button primary"
                type="button"
                disabled={busy || !can("sign")}
                title={can("sign") ? undefined : lockedReason("sign")}
                onClick={() => setDialog({ type: "sign" })}
              >
                {t("Ký thành lập")}
              </button>
              <button
                className="button secondary"
                type="button"
                disabled={busy || !can("sign")}
                onClick={() => setDialog({ type: "return" })}
              >
                {t("Trả lại")}
              </button>
              <button
                className="button danger"
                type="button"
                disabled={busy || !can("sign")}
                onClick={() => setDialog({ type: "reject" })}
              >
                {t("Từ chối")}
              </button>
            </div>
            {!can("sign") ? <p className="record-meta">{lockedReason("sign")}</p> : null}
          </>
        ) : null}
      </SectionCard>

      {view.establishedAt ? (
        <>
          <IrbCouncilReviewSection
            projectId={projectId}
            view={view}
            ownSeat={ownSeat}
            busy={busy}
            onRefresh={() => void refresh()}
            onUpdated={(next, nextMessage) => {
              setError("");
              setDetails([]);
              setStale(false);
              setView(next);
              setMessage(nextMessage);
            }}
          />
          <IrbCertificateSection
            projectId={projectId}
            view={view}
            busy={busy}
            onUpdated={(next, nextMessage) => {
              setError("");
              setDetails([]);
              setStale(false);
              setView(next);
              setMessage(nextMessage);
            }}
          />
        </>
      ) : null}

      {(approval || view.certificateApproval) && view.readsApproval ? (
        <RoutingStatus
          subjectType="project"
          subjectId={projectId}
          refreshKey={`${approval?.id ?? ""}:${approval?.stage ?? ""}:${approval?.status ?? ""}:${view.certificateApproval?.id ?? ""}:${view.certificateApproval?.stage ?? ""}:${view.certificateApproval?.status ?? ""}`}
          onChanged={() => void refresh()}
        />
      ) : null}

      {view.previousRounds?.length ? (
        <SectionCard title="Lịch sử các vòng xét IRB trước">
          <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Lịch sử các vòng xét IRB trước")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Vòng")}</th>
                  <th>{t("Phiên bản hồ sơ")}</th>
                  <th>{t("Số QĐ thành lập")}</th>
                  <th>{t("Kết luận")}</th>
                  <th>{t("Ý kiến kết luận")}</th>
                </tr>
              </thead>
              <tbody>
                {view.previousRounds.map((round) => (
                  <tr key={round.councilId}>
                    <td>{tf("Vòng {round}", { round: round.roundNumber })}</td>
                    <td>{tf("Phiên bản {version}", { version: round.dossierVersion })}</td>
                    <td>{round.establishmentDecisionNumber || "—"}</td>
                    <td>{round.decisionLabel ? t(round.decisionLabel) : "—"}</td>
                    <td>{round.summaryComment || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      ) : null}

      {dialog?.type === "revoke" ? (
        <ReasonDialog
          title={tf("Thu hồi lời mời của {name}", { name: dialog.name })}
          description={t("Lịch sử lời mời vẫn được giữ lại.")}
          reasonLabel={t("Lý do thu hồi")}
          confirmLabel={t("Thu hồi")}
          onConfirm={dialogAction}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.type === "decline" ? (
        <ReasonDialog
          title={t("Từ chối lời mời hội đồng đạo đức (IRB)")}
          description={t("Sau khi từ chối, bạn không còn xem được hội đồng này.")}
          reasonLabel={t("Lý do từ chối")}
          confirmLabel={t("Từ chối lời mời")}
          onConfirm={dialogAction}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.type === "sign" ? (
        <ReasonDialog
          title={t("Ký thành lập hội đồng đạo đức (IRB)")}
          description={t("Sau khi ký, hội đồng chính thức có hiệu lực và thành viên được phép đọc hồ sơ đạo đức.")}
          decisionNumberLabel={t("Số quyết định (tùy chọn)")}
          confirmLabel={t("Ký thành lập")}
          onConfirm={dialogAction}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.type === "return" ? (
        <ReasonDialog
          title={t("Trả lại tờ trình thành lập hội đồng IRB")}
          description={t("Hội đồng quay về bản nháp, giữ nguyên danh sách thành viên để chỉnh sửa và trình lại.")}
          reasonLabel={t("Lý do trả lại")}
          confirmLabel={t("Trả lại")}
          onConfirm={dialogAction}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.type === "reject" ? (
        <ReasonDialog
          title={t("Từ chối tờ trình thành lập hội đồng IRB")}
          description={t("Hội đồng quay về bản nháp, giữ nguyên danh sách thành viên để chỉnh sửa và trình lại.")}
          reasonLabel={t("Lý do từ chối")}
          confirmLabel={t("Từ chối")}
          onConfirm={dialogAction}
          onClose={() => setDialog(null)}
        />
      ) : null}
      <OfficialDocumentDialog
        isOpen={docModal}
        onClose={() => setDocModal(false)}
        title={t("Quyết định thành lập Hội đồng Đạo đức trong nghiên cứu Y sinh học (IRB)")}
        subtitle={tf("Quyết định thành lập Hội đồng IRB - {name}", { name: INSTITUTION_NAME })}
        html={docModal ? buildDecisionHtml(irbCouncilDecisionDocument(irbDecisionInput)) : ""}
        onDownloadWord={() => exportIrbCouncilDecisionWord(irbDecisionInput)}
      />
    </div>
  );
}
