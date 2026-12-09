"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { NotificationItem, useOpenNotification } from "@/components/layout/notification-bell";
import { useSession } from "@/components/auth/session-provider";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SectionCard } from "@/components/ui/section-card";
import { approvalSubmissionHref, loadApprovalQueue } from "@/lib/approval-routing-api";
import { listMyIrbSeats, type IrbCouncilSeat } from "@/lib/irb-council-api";
import { loadNotifications, type UserNotification } from "@/lib/notifications-api";
import { listProjects, type ProjectRecord } from "@/lib/projects-api";
import { proposalNextStep } from "@/lib/proposal-next-step";
import { loadMyReviewAssignments, type ReviewerQueueItem } from "@/lib/proposal-evaluations-api";
import { listRegistrationRequests } from "@/lib/registration-api";
import { loadDecisionQueue, loadResearchProposals, type ResearchProposal } from "@/lib/research-proposals-api";
import type { ViewerAuthorizationV1 } from "@rtms/permissions";

type WorkItem = { key: string; record: string; meta: string; vars?: Record<string, string>; waiting: string; due?: string | null; overdue?: boolean; href: string; action: string };

const RESEARCH_RELATIONSHIPS = ["PROPOSAL_PI", "TOPIC_PI", "TOPIC_SECRETARY", "TOPIC_MEMBER"];
const OFFICER_RELATIONSHIPS = ["PROPOSAL_MANAGEMENT_OFFICER", "PROJECT_MANAGEMENT_OFFICER"];

const hasRelationship = (authorization: ViewerAuthorizationV1 | undefined, types: string[]) =>
  !!authorization?.viewerRelationships?.some((item) => item.status === "ACTIVE" && types.includes(item.type));
const formatDate = (value: string, lang: string) => new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "vi-VN", { timeZone: "UTC" }).format(new Date(value));

function proposalItems(proposals: ResearchProposal[], queue: ResearchProposal[]): WorkItem[] {
  const waitingDecision = queue.filter((proposal) => proposal.status === "ready_for_approval");
  const rest = proposals.filter((proposal) => !waitingDecision.some((item) => item.id === proposal.id));
  return [...waitingDecision, ...rest].flatMap((proposal) => {
    // Hàng đợi quyết định đã được backend lọc theo thẩm quyền nên luôn là việc đang chờ người xem.
    const step = proposalNextStep(proposal) ?? (waitingDecision.includes(proposal) ? { waiting: "Chờ bạn quyết định phê duyệt", action: "Xem và quyết định" } : null);
    return step ? [{
      key: `proposal-${proposal.id}`, record: proposal.title, meta: "Hồ sơ đề xuất {code} · {status}", vars: { code: proposal.code, status: proposal.statusLabel ?? "" },
      waiting: step.waiting, href: `/proposals/${proposal.id}`, action: step.action
    }] : [];
  });
}

function reviewItems(assignments: ReviewerQueueItem[]): WorkItem[] {
  return assignments.flatMap((assignment) => {
    if (assignment.access === "preview") {
      return assignment.invitationStatus === "invited" ? [{
        key: `review-${assignment.id}`, record: assignment.proposal.title, meta: "Lời mời đánh giá · {role}", vars: { role: assignment.assignmentRoleLabel },
        waiting: "Trả lời lời mời tham gia đánh giá", due: assignment.dueDate, href: "/invitation-to-review", action: "Trả lời"
      }] : [];
    }
    if (assignment.assignmentRole === "council_secretary" || assignment.scoring === false || assignment.myReviewStatus === "submitted") return [];
    return [{
      key: `review-${assignment.id}`, record: assignment.proposal.title, meta: "Hồ sơ đề xuất {code} · {role}", vars: { code: assignment.proposal.code, role: assignment.assignmentRoleLabel },
      waiting: "Chấm và gửi phiếu đánh giá", due: assignment.dueDate, href: "/invitation-to-review", action: "Chấm phiếu"
    }];
  });
}

function irbSeatItems(seats: IrbCouncilSeat[]): WorkItem[] {
  return seats.flatMap((seat) => {
    if (seat.invitationStatus === "invited") {
      if (seat.canRespond === false) return [];
      return [{
        key: `irb-invite-${seat.memberId}`,
        record: seat.projectTitle,
        meta: "Hội đồng Đạo đức (IRB) · {role}",
        vars: { role: seat.councilRoleLabel },
        waiting: "Trả lời lời mời tham gia hội đồng IRB",
        due: seat.plannedMeetingDate,
        href: `/projects/${seat.projectId}/irb-council`,
        action: "Xem lời mời"
      }];
    }
    if (seat.councilStatus !== "established" || seat.latestConclusionStatus === "finalized") return [];
    if (seat.councilRole === "council_secretary") {
      return [{
        key: `irb-conclusion-${seat.memberId}`,
        record: seat.projectTitle,
        meta: "Hội đồng Đạo đức (IRB) · {role}",
        vars: { role: seat.councilRoleLabel },
        waiting: "Lập và chốt kết luận hội đồng IRB",
        due: seat.plannedMeetingDate,
        href: `/projects/${seat.projectId}/irb-council`,
        action: "Lập kết luận"
      }];
    }
    if (seat.reviewsLocked || seat.myReviewStatus === "submitted") return [];
    return [{
      key: `irb-review-${seat.memberId}`,
      record: seat.projectTitle,
      meta: "Hội đồng Đạo đức (IRB) · {role}",
      vars: { role: seat.councilRoleLabel },
      waiting: "Gửi nhận xét chuyên môn hội đồng IRB",
      due: seat.plannedMeetingDate,
      href: `/projects/${seat.projectId}/irb-council`,
      action: "Gửi nhận xét"
    }];
  });
}

function projectItems(projects: ProjectRecord[]): WorkItem[] {
  return projects.flatMap((project) => {
    const items: WorkItem[] = [];
    const report = project.reports.find((item) => item.awaitingAction && item.allowedActions.length > 0);
    const mine = hasRelationship(project.viewerAuthorization, [...RESEARCH_RELATIONSHIPS, ...OFFICER_RELATIONSHIPS]);
    const waiting = report
      ? report.awaitingAction === "officer" ? "Xem xét báo cáo tiến độ" : "Bổ sung báo cáo tiến độ"
      : mine && project.overdue ? "Có mốc đã quá hạn" : mine && project.approaching ? "Có mốc sắp đến hạn" : "";
    if (waiting) {
      items.push({
        key: `project-${project.id}`, record: project.title, meta: "Đề tài đang thực hiện", waiting,
        due: report ? report.responseDeadline ?? project.reports.find((item) => item.responseDeadline)?.responseDeadline : project.nearestDeadline, overdue: report ? report.responseOverdue : project.overdue, href: `/projects/${project.id}`, action: report ? report.awaitingAction === "officer" ? "Xét báo cáo" : "Mở bản cần bổ sung" : "Mở đề tài"
      });
    }
    const ethicsAllowed = project.viewerAuthorization?.allowedActions ?? [];
    if (project.ethicsDossier?.status === "supplement_requested" && (ethicsAllowed.includes("ethics-dossier.submit") || ethicsAllowed.includes("ethics-dossier.edit"))) {
      const deadline = project.ethicsDossier.supplementDeadline ?? null;
      items.push({
        key: `ethics-supplement-${project.id}`,
        record: project.title,
        meta: "Hồ sơ đạo đức (IRB)",
        waiting: "Bổ sung và nộp lại hồ sơ y đức",
        due: deadline,
        overdue: !!deadline && !Number.isNaN(Date.parse(deadline)) && Date.parse(deadline) + 86_400_000 <= Date.now(),
        href: `/projects/${project.id}/ethics-dossier`,
        action: "Bổ sung hồ sơ"
      });
    }
    return items;
  });
}

type HomeData = { items: WorkItem[]; proposals: ResearchProposal[] | null; projects: ProjectRecord[] | null; notifications: UserNotification[] };

/** Trang đầu của theme "Không gian làm việc": việc cần xử lý, hạn và bước tiếp theo, lấy từ các API nghiệp vụ theo quyền. */
export function WorkspaceHome() {
  const { account } = useSession();
  const { t, tf, lang } = useI18n();
  const openNotification = useOpenNotification();
  const [data, setData] = useState<HomeData | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Nguồn nào backend từ chối (403) thì bỏ qua phần đó; không suy diễn quyền ở trình duyệt.
    const optional = <T,>(request: Promise<T>) => request.catch(() => null);
    void Promise.all([
      optional(loadResearchProposals()), optional(loadDecisionQueue()), optional(loadMyReviewAssignments()),
      optional(listProjects()), optional(listRegistrationRequests()), optional(loadNotifications(20)), optional(loadApprovalQueue()), optional(listMyIrbSeats())
    ]).then(([proposals, queue, reviews, projects, registrations, notifications, approvals, irbSeats]) => {
      if (cancelled) return;
      const pendingAccounts = registrations?.requests.length ?? 0;
      const recordItems = [...proposalItems(proposals ?? [], queue ?? []), ...reviewItems(reviews ?? []), ...irbSeatItems(irbSeats ?? []), ...projectItems(projects ?? [])];
      // Tờ trình đang ở bước của người xem; bỏ qua khi đề xuất đó đã nằm ở hàng chờ quyết định.
      const routingItems = (approvals?.submissions ?? [])
        .filter((item) => !(item.kind === "DECISION_PACKAGE" && recordItems.some((row) => row.key === `proposal-${item.subjectId}`)))
        .map((item) => ({
          key: `submission-${item.id}`,
          record: item.title,
          meta: "{kind} · {name} trình",
          vars: { kind: item.kindLabel, name: item.submittedByName },
          waiting: item.stageLabel,
          href: approvalSubmissionHref(item),
          action: item.actions.sign ? "Xem và ký" : "Mở tờ trình"
        }));
      setData({
        proposals, projects,
        notifications: notifications?.notifications.filter((item) => !item.readAt).slice(0, 5) ?? [],
        items: [
          ...recordItems, ...routingItems,
          ...(pendingAccounts ? [{ key: "registrations", record: "{count} yêu cầu đăng ký tài khoản", vars: { count: String(pendingAccounts) }, meta: "Tài khoản nhà nghiên cứu", waiting: "Duyệt hoặc từ chối yêu cầu", href: "/registration-requests", action: "Xem yêu cầu" }] : [])
        ]
      });
    });
    return () => { cancelled = true; };
  }, []);

  const count = (records: Array<{ viewerAuthorization?: ViewerAuthorizationV1 }> | null, types: string[]) => records?.filter((record) => hasRelationship(record.viewerAuthorization, types)).length ?? 0;
  // Giá trị biến (nhãn từ API) được dịch nếu có bản dịch, còn lại giữ nguyên.
  const fill = (text: string, vars: Record<string, string> = {}) => tf(text, Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, t(v)])));
  const isResearcherOnly = account?.systemRole === "RESEARCHER_INTERNAL_USER" || account?.systemRole === "EXTERNAL_RESEARCHER_USER";
  const summary = data ? [
    { label: "Hồ sơ đề xuất", href: isResearcherOnly ? "/my-proposals" : "/proposals", records: data.proposals },
    { label: "Đề tài đang thực hiện", href: isResearcherOnly ? "/my-projects" : "/projects", records: data.projects }
  ].filter((row) => row.records?.length) : [];

  return (
    <>
      <PageHeader eyebrow={account?.systemRoleLabel ?? "Trang đầu"} title="Việc cần xử lý" description="Các việc đang chờ bạn, hạn xử lý và bước tiếp theo trên từng hồ sơ." />
      <SectionCard title="Việc cần tôi xử lý" subtitle={data ? tf("{count} việc đang chờ", { count: data.items.length }) : undefined}>
        {!data ? <p className="state-message" role="status">{t("Đang tải việc cần xử lý...")}</p> : data.items.length === 0 ? (
          <EmptyState title="Không có việc đang chờ bạn" message="Khi có hồ sơ, đề tài hoặc lời mời cần bạn xử lý, việc đó sẽ xuất hiện tại đây." />
        ) : (
          <ul className="work-list">
            {data.items.map((item) => (
              <li className="work-item" key={item.key}>
                <div className="work-item-record">
                  <Link className="record-title" href={item.href}>{fill(item.record, item.vars)}</Link>
                  <span className="record-meta">{fill(item.meta, item.vars)}</span>
                </div>
                <div className="work-item-step">
                  <span className="work-item-label">{t("Việc cần làm")}</span>
                  <strong>{t(item.waiting)}</strong>
                </div>
                <div className="work-item-step">
                  <span className="work-item-label">{t("Hạn")}</span>
                  <span className={item.overdue ? "work-item-overdue" : undefined}>{item.overdue && !item.due ? t("Quá hạn") : `${item.due ? formatDate(item.due, lang) : t("Chưa đặt hạn")}${item.overdue ? ` · ${t("Quá hạn")}` : ""}`}</span>
                </div>
                <Link className="button primary" href={item.href}>{t(item.action)}</Link>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {summary.length ? (
        <SectionCard title="Hồ sơ và đề tài của tôi" subtitle="Số lượng theo quan hệ của bạn với từng hồ sơ">
          <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Hồ sơ và đề tài của tôi")}>
            <table className="data-table">
              <thead><tr><th>{t("Loại")}</th><th>{t("Tôi phụ trách")}</th><th>{t("Tôi tham gia nghiên cứu")}</th><th>{t("Trong phạm vi được xem")}</th></tr></thead>
              <tbody>
                {summary.map((row) => (
                  <tr key={row.href}>
                    <td><Link className="record-title" href={row.href}>{t(row.label)}</Link></td>
                    <td>{count(row.records, OFFICER_RELATIONSHIPS)}</td>
                    <td>{count(row.records, RESEARCH_RELATIONSHIPS)}</td>
                    <td>{row.records?.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      ) : null}

      {data?.notifications.length ? (
        <SectionCard title="Thông báo chưa đọc" subtitle="Tờ trình, hồ sơ và lời mời liên quan đến bạn" action={<Link className="button" href="/notifications">{t("Xem tất cả")}</Link>}>
          <ul className="notification-list">
            {data.notifications.map((item) => <li key={item.id}><NotificationItem item={item} onOpen={openNotification} /></li>)}
          </ul>
        </SectionCard>
      ) : null}
    </>
  );
}
