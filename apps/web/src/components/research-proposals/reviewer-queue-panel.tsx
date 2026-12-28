"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { ReasonDialog } from "@/components/research-proposals/proposal-council-panel";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useI18n } from "@/lib/i18n";
import { useUiTheme } from "@/lib/ui-theme";
import { loadMyReviewAssignments, respondToReviewInvitation, type ReviewInvitationPreview, type ReviewerGrantedItem, type ReviewerQueueItem } from "@/lib/proposal-evaluations-api";

function formatDate(value: string, none: string) {
  return value ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium" }).format(new Date(value)) : none;
}

function getDueMeta(t: (vi: string) => string, tf: (vi: string, vars: Record<string, string | number>) => string, dueDate?: string, isSubmitted = false) {
  if (isSubmitted) return { label: t("Đã gửi"), tone: "approved" as const };
  if (!dueDate) return { label: t("Không đặt hạn"), tone: "neutral" as const };
  const diffDays = Math.ceil((new Date(dueDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  if (Number.isNaN(diffDays)) return { label: dueDate, tone: "neutral" as const };
  if (diffDays < 0) return { label: tf("Quá hạn {days} ngày", { days: Math.abs(diffDays) }), tone: "blocked" as const };
  if (diffDays <= 3) return { label: tf("Còn {days} ngày", { days: diffDays }), tone: "pending" as const };
  return { label: tf("Còn {days} ngày", { days: diffDays }), tone: "info" as const };
}

export function ReviewerQueuePanel() {
  const { t, tf } = useI18n();
  const isWorkbench = useUiTheme() === "workbench";
  const noDue = t("Không đặt hạn");
  const [assignments, setAssignments] = useState<ReviewerQueueItem[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [responding, setResponding] = useState<{ invitation: ReviewInvitationPreview; decision: "accept" | "decline" } | null>(null);
  const [filterTab, setFilterTab] = useState<"all" | "pending" | "submitted">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    try {
      setAssignments(await loadMyReviewAssignments());
      setState("ready");
    } catch {
      setState("error");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function respond(reason: string) {
    if (!responding) return;
    const { invitation, decision } = responding;
    await respondToReviewInvitation(invitation.proposalId, invitation.id, decision, reason);
    setResponding(null);
    setNotice(
      decision === "decline"
        ? t("Đã từ chối lời mời. Chuyên viên quản lý khoa học đã được thông báo.")
        : t("Đã chấp nhận lời mời tham gia hội đồng. Bạn xem được hồ sơ sau khi Ban giám đốc ký thành lập hội đồng.")
    );
    await load();
  }

  const invitations = useMemo(
    () => assignments.filter((assignment): assignment is ReviewInvitationPreview => assignment.access === "preview"),
    [assignments]
  );
  const granted = useMemo(
    () => assignments.filter((assignment): assignment is ReviewerGrantedItem => assignment.access === "granted"),
    [assignments]
  );
  const isSecretary = (assignment: ReviewerGrantedItem) => assignment.assignmentRole === "council_secretary" || assignment.scoring === false;
  const pendingCount = useMemo(
    () => granted.filter((assignment) => !isSecretary(assignment) && assignment.myReviewStatus !== "submitted").length,
    [granted]
  );
  const openInviteCount = useMemo(
    () => invitations.filter((invitation) => invitation.invitationStatus === "invited").length,
    [invitations]
  );
  const submittedCount = useMemo(
    () => granted.filter((assignment) => assignment.myReviewStatus === "submitted").length,
    [granted]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleInvitations = useMemo(() => {
    if (filterTab === "submitted") return [];
    return invitations.filter((invitation) => {
      if (filterTab === "pending" && invitation.invitationStatus !== "invited") return false;
      if (!normalizedQuery) return true;
      return (
        invitation.proposal.title.toLowerCase().includes(normalizedQuery) ||
        invitation.assignmentRoleLabel.toLowerCase().includes(normalizedQuery) ||
        invitation.assignedByDisplayName.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [filterTab, invitations, normalizedQuery]);

  const visibleGranted = useMemo(() => {
    return granted.filter((assignment) => {
      if (filterTab === "pending" && (isSecretary(assignment) || assignment.myReviewStatus === "submitted")) return false;
      if (filterTab === "submitted" && assignment.myReviewStatus !== "submitted") return false;
      if (!normalizedQuery) return true;
      return (
        assignment.proposal.title.toLowerCase().includes(normalizedQuery) ||
        (assignment.proposal.code ?? "").toLowerCase().includes(normalizedQuery) ||
        assignment.assignmentRoleLabel.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [filterTab, granted, normalizedQuery]);

  if (state === "loading") {
    return <p className="state-message">{t("Đang tải danh sách hồ sơ được phân công...")}</p>;
  }

  if (state === "error") {
    return <p className="state-message error">{t("Không thể tải danh sách hồ sơ được phân công.")}</p>;
  }

  const replyCell = (invitation: ReviewInvitationPreview) => invitation.invitationStatus === "invited" ? (
    <>
      <button className="button primary" type="button" onClick={() => setResponding({ invitation, decision: "accept" })}>{t("Chấp nhận")}</button>{" "}
      <button className="button" type="button" onClick={() => setResponding({ invitation, decision: "decline" })}>{t("Từ chối")}</button>
    </>
  ) : (
    <span className="record-meta">{invitation.invitationStatus === "accepted" ? t("Đã chấp nhận · Chờ Ban giám đốc ký thành lập hội đồng") : invitation.invitationStatus === "declined" ? t("Đã từ chối") : invitation.invitationStatusLabel}</span>
  );
  const actionLabel = (assignment: ReviewerGrantedItem) => (isSecretary(assignment) ? t("Soạn biên bản") : assignment.myReviewStatus === "submitted" ? t("Xem phiếu đã gửi") : t("Chấm phiếu"));

  return (
    <SectionCard
      title={t("Hồ sơ được phân công")}
      subtitle={tf("{granted} hồ sơ · {pending} phiếu chưa gửi · {invites} lời mời", { granted: granted.length, pending: pendingCount, invites: invitations.length })}
    >
      {notice ? <p className="state-message success" role="status">{notice}</p> : null}
      {assignments.length > 0 ? (
        <div className="toolbar" style={{ display: "flex", flexWrap: "wrap", gap: "10px", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
          <div className="button-row" role="tablist" aria-label={t("Lọc nhiệm vụ phản biện")}>
            <button type="button" role="tab" aria-selected={filterTab === "all"} className={`button ${filterTab === "all" ? "primary" : ""}`} onClick={() => setFilterTab("all")}>
              {tf("Tất cả ({count})", { count: assignments.length })}
            </button>
            <button type="button" role="tab" aria-selected={filterTab === "pending"} className={`button ${filterTab === "pending" ? "primary" : ""}`} onClick={() => setFilterTab("pending")}>
              {tf("Chờ xử lý ({count})", { count: pendingCount + openInviteCount })}
            </button>
            <button type="button" role="tab" aria-selected={filterTab === "submitted"} className={`button ${filterTab === "submitted" ? "primary" : ""}`} onClick={() => setFilterTab("submitted")}>
              {tf("Đã gửi phiếu ({count})", { count: submittedCount })}
            </button>
          </div>
          <label className="field" style={{ minWidth: "240px", margin: 0 }}>
            <span className="sr-only">{t("Tìm kiếm hồ sơ phản biện")}</span>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={t("Tìm tên hồ sơ, mã, vai trò...")}
              />
            </div>
          </label>
        </div>
      ) : null}

      {isWorkbench && visibleInvitations.length ? (
        <>
          <h3 className="inst-rows-title">{t("Lời mời")}</h3>
          <ul className="inst-rows">
            {visibleInvitations.map((invitation) => (
              <li className="inst-row" key={invitation.id}>
                <div>
                  <span className="record-title">{invitation.proposal.title}</span>
                  <span className="record-meta">{[invitation.assignmentRoleLabel, invitation.dueDate ? tf("Hạn {date}", { date: formatDate(invitation.dueDate, noDue) }) : noDue, tf("Người mời: {name}", { name: invitation.assignedByDisplayName })].join(" · ")}</span>
                </div>
                <div className="button-row">{replyCell(invitation)}</div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {!isWorkbench && visibleInvitations.length ? (
        <>
        <div className="section-mini-heading">{t("Lời mời")}</div>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Lời mời đánh giá")}>
          <table className="data-table">
            <thead>
              <tr><th>{t("Hồ sơ")}</th><th>{t("Vai trò")}</th><th>{t("Hạn")}</th><th>{t("Người mời")}</th><th>{t("Trả lời")}</th></tr>
            </thead>
            <tbody>
              {visibleInvitations.map((invitation) => (
                <tr key={invitation.id}>
                  <td><span className="record-title">{invitation.proposal.title}</span></td>
                  <td>{invitation.assignmentRoleLabel}</td>
                  <td>{formatDate(invitation.dueDate, noDue)}</td>
                  <td>{invitation.assignedByDisplayName}</td>
                  <td>
                    {replyCell(invitation)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mobile-list">
          {visibleInvitations.map((invitation) => (
            <article className="list-card" key={invitation.id}>
              <span className="record-title">{invitation.proposal.title}</span>
              <span className="record-meta">{invitation.assignmentRoleLabel} · {invitation.dueDate ? tf("Hạn {date}", { date: formatDate(invitation.dueDate, noDue) }) : noDue}</span>
              <span className="record-meta">{tf("Người mời: {name}", { name: invitation.assignedByDisplayName })}</span>
              <div>{replyCell(invitation)}</div>
            </article>
          ))}
        </div>
        </>
      ) : null}
      {visibleGranted.length === 0 && visibleInvitations.length === 0 ? (
        <EmptyState
          title={assignments.length === 0 ? t("Chưa có hồ sơ được phân công") : t("Không có hồ sơ phù hợp")}
          message={
            assignments.length === 0
              ? t("Khi chuyên viên quản lý khoa học phân công đánh giá, hồ sơ sẽ xuất hiện ở đây.")
              : t("Đổi bộ lọc hoặc từ khóa tìm kiếm để xem các nhiệm vụ khác.")
          }
        />
      ) : visibleGranted.length === 0 ? null : isWorkbench ? (
        <>
          <h3 className="inst-rows-title">{t("Hồ sơ đã được mở quyền")}</h3>
          <ul className="inst-rows">
            {visibleGranted.map((assignment) => {
              const submitted = assignment.myReviewStatus === "submitted";
              const reviewText = submitted
                ? tf("Đã gửi phiếu {date}", { date: formatDate(assignment.myReviewSubmittedAt, noDue) })
                : isSecretary(assignment) ? t("Thư ký: không chấm phiếu") : t("Chưa gửi phiếu");
              const dueText = assignment.dueDate
                ? `${tf("Hạn {date}", { date: formatDate(assignment.dueDate, noDue) })}${submitted ? "" : ` (${getDueMeta(t, tf, assignment.dueDate).label})`}`
                : noDue;
              return (
                <li className="inst-row" key={assignment.id}>
                  <div>
                    <Link className="record-title" href={`/proposals/${assignment.proposal.id}`}>{assignment.proposal.title}</Link>
                    <span className="record-meta">{[assignment.proposal.code || t("Chưa cấp mã"), assignment.assignmentRoleLabel, dueText, reviewText].join(" · ")}</span>
                  </div>
                  <div className="button-row">
                    <StatusBadge status={assignment.proposal.status} />
                    <Link className={`button${submitted || isSecretary(assignment) ? "" : " primary"}`} href={`/proposals/${assignment.proposal.id}`}>{actionLabel(assignment)}</Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <>
          <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách phân công đánh giá")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Hồ sơ")}</th>
                  <th>{t("Vai trò")}</th>
                  <th>{t("Hạn đánh giá")}</th>
                  <th>{t("Trạng thái hồ sơ")}</th>
                  <th>{t("Phiếu của tôi")}</th>
                  <th>{t("Thao tác")}</th>
                </tr>
              </thead>
              <tbody>
                {visibleGranted.map((assignment) => {
                  const due = getDueMeta(t, tf, assignment.dueDate, assignment.myReviewStatus === "submitted");
                  return (
                  <tr key={assignment.id}>
                    <td>
                      <Link className="record-title" href={`/proposals/${assignment.proposal.id}`}>
                        {assignment.proposal.title}
                      </Link>
                      <span className="record-meta">{assignment.proposal.code || t("Chưa cấp mã")}</span>
                    </td>
                    <td>{assignment.assignmentRoleLabel}</td>
                    <td>
                      <span>{formatDate(assignment.dueDate, noDue)}</span>
                      {assignment.dueDate && assignment.myReviewStatus !== "submitted" ? (
                        <span className="record-meta" style={{ display: "block" }}>{due.label}</span>
                      ) : null}
                    </td>
                    <td>
                      <StatusBadge status={assignment.proposal.status} />
                    </td>
                    <td>
                      {assignment.myReviewStatus === "submitted" ? (
                        <>
                          <span className="record-title">{t("Đã gửi")}</span>
                          <span className="record-meta">{formatDate(assignment.myReviewSubmittedAt, noDue)}</span>
                        </>
                      ) : isSecretary(assignment) ? (
                        <span className="record-meta">{t("Thư ký: không chấm phiếu")}</span>
                      ) : (
                        <span className="record-meta">{t("Chưa gửi phiếu")}</span>
                      )}
                    </td>
                    <td><Link className="button" href={`/proposals/${assignment.proposal.id}`}>{actionLabel(assignment)}</Link></td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mobile-list">
            {visibleGranted.map((assignment) => (
              <article className="list-card" key={assignment.id}>
                <div className="list-card-header">
                  <Link className="record-title" href={`/proposals/${assignment.proposal.id}`}>
                    {assignment.proposal.title}
                  </Link>
                  <StatusBadge status={assignment.proposal.status} />
                </div>
                <span className="record-meta">
                  {assignment.assignmentRoleLabel}
                  {assignment.dueDate ? ` · ${tf("Hạn {date}", { date: formatDate(assignment.dueDate, noDue) })}` : ` · ${noDue}`}
                </span>
                <span className="record-meta">
                  {isSecretary(assignment) ? t("Thư ký: không chấm phiếu") : tf("Phiếu của tôi: {status}", { status: assignment.myReviewStatus === "submitted" ? t("Đã gửi") : t("Chưa gửi") })}
                </span>
                <Link className="button" href={`/proposals/${assignment.proposal.id}`}>{actionLabel(assignment)}</Link>
              </article>
            ))}
          </div>
        </>
      )}
      {responding?.decision === "decline" ? (
        <ReasonDialog title={t("Từ chối lời mời")} description={responding.invitation.proposal.title} reasonLabel={t("Lý do từ chối")} confirmLabel={t("Gửi từ chối")} onConfirm={respond} onClose={() => setResponding(null)} />
      ) : null}
      {responding?.decision === "accept" ? (
        <ReasonDialog title={t("Chấp nhận lời mời")} description={tf("{role} · {title}. Sau khi Ban giám đốc ký thành lập hội đồng, bạn được đọc hồ sơ.", { role: responding.invitation.assignmentRoleLabel, title: responding.invitation.proposal.title })} confirmLabel={t("Chấp nhận")} onConfirm={respond} onClose={() => setResponding(null)} />
      ) : null}
    </SectionCard>
  );
}
