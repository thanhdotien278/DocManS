"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Clock, Eye, FolderKanban, RefreshCw } from "lucide-react";
import { useSession } from "@/components/auth/session-provider";
import { useI18n } from "@/lib/i18n";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { EmptyState } from "@/components/ui/empty-state";
import { RankedBars, dateTime, fullDate, number } from "@/components/ui/ops-dash";
import { PageHeader } from "@/components/ui/page-header";
import { SectionCard } from "@/components/ui/section-card";
import { approvalSubmissionHref, loadApprovalQueue, type ApprovalSubmission } from "@/lib/approval-routing-api";
import { listMyIrbSeats, type IrbCouncilSeat } from "@/lib/irb-council-api";
import { summarizeManagement, type ManagementSummary } from "@/lib/management-dashboard";
import { listProjects } from "@/lib/projects-api";
import { loadProposalIntakePeriods } from "@/lib/proposal-intake-periods-api";
import { proposalNextStep } from "@/lib/proposal-next-step";
import { listRegistrationRequests } from "@/lib/registration-api";
import { loadProposalCatalogs, loadResearchProposals, type ResearchProposal } from "@/lib/research-proposals-api";

const phaseTone: Record<string, string> = { intake: "waiting", review: "pending", decision: "dormant", approved: "active", rejected: "blocked" };
const phaseFilterHref: Record<string, string> = {
  intake: "/proposals?status=submitted",
  review: "/proposals?status=under_review",
  decision: "/proposals?status=ready_for_approval",
  approved: "/proposals?status=approved",
  rejected: "/proposals?status=rejected"
};
const intakeStatusLabel: Record<string, string> = { open: "Đang mở", draft: "Chưa mở" };

const APPROVAL_STAGES = [
  { key: "BOARD_REVIEW", label: "Trưởng ban rà soát" },
  { key: "HEAD_REVIEW", label: "Trưởng phòng duyệt" },
  { key: "LEADERSHIP", label: "Chờ BGĐ ký" }
] as const;

type Variant = "staff" | "lead";
type ApprovalQueue = { submissions: ApprovalSubmission[]; pendingByStage: Partial<Record<string, number>> };
type Loaded = { variant: Variant; role: string | null; approvals: ApprovalQueue | null; irbSeats: IrbCouncilSeat[]; summary: ManagementSummary; tasks: Array<{ proposal: ResearchProposal; waiting: string; action: string }>; natureLabels: Map<string, string>; registrations: number; generatedAt: string; failed: string[] };

export function ManagementDashboardPanel({ variant = "staff" }: { variant?: Variant }) {
  const { t } = useI18n();
  const { account } = useSession();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    setError("");
    const failed: string[] = [];
    const optional = <T,>(label: string, request: Promise<T>, fallback: T) =>
      request.catch(() => {
        failed.push(label);
        return fallback;
      });
    const [proposals, projects, intakePeriods, catalogs, registrations, approvals, irbSeats] = await Promise.all([
      optional("hồ sơ đề xuất", loadResearchProposals(), []),
      optional("đề tài", listProjects(), []),
      optional("đợt tiếp nhận", loadProposalIntakePeriods(), []),
      optional("danh mục", loadProposalCatalogs(), []),
      listRegistrationRequests().catch(() => null),
      variant === "lead" ? optional("tờ trình", loadApprovalQueue(), null) : Promise.resolve(null),
      listMyIrbSeats().catch(() => [])
    ]);
    if (failed.length >= 4) {
      setError(t("Không tải được số liệu. Vui lòng kiểm tra kết nối hoặc thử lại."));
    } else {
      const now = new Date();
      setData({
        variant,
        role: account?.systemRole ?? null,
        approvals,
        irbSeats,
        summary: summarizeManagement({ proposals, projects, intakePeriods, now }),
        tasks: proposals.flatMap((proposal) => {
          const step = proposalNextStep(proposal);
          return step ? [{ proposal, ...step }] : [];
        }),
        natureLabels: new Map(catalogs.filter((item) => item.type === "proposal-nature").map((item) => [item.code, item.name])),
        registrations: registrations?.requests.length ?? 0,
        generatedAt: now.toISOString(),
        failed
      });
    }
    setIsLoading(false);
  }, [variant, account?.systemRole]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <>
      <Breadcrumb items={[{ label: t("Dashboard") }]} />
      <PageHeader
        eyebrow={account?.systemRoleLabel ?? t("Điều hành nghiệp vụ")}
        title={variant === "lead" ? t("Dashboard điều hành Phòng KHQS") : t("Dashboard chuyên viên quản lý khoa học")}
        description={
          variant === "lead"
            ? t("Tờ trình chờ bạn xử lý, phân bổ hồ sơ theo CV phụ trách, tiến độ đánh giá và hạn sắp tới trong phạm vi quản lý.")
            : t("Hồ sơ, đợt tiếp nhận và đề tài bạn được giao phụ trách: việc cần làm, tiến độ đánh giá và hạn sắp tới.")
        }
        actions={
          <>
            <button className="button" type="button" onClick={() => void refresh()} disabled={isLoading}>
              <RefreshCw size={16} aria-hidden="true" className={isLoading ? "spin" : undefined} />
              {isLoading ? t("Đang tải") : t("Làm mới")}
            </button>
            <Link className="button primary" href="/proposals">
              {t("Mở danh sách hồ sơ")}
            </Link>
          </>
        }
      />

      {error ? (
        <div className="ops-dash-error" role="alert">
          <p>{error}</p>
          <button className="button" type="button" onClick={() => void refresh()}>
            {t("Thử lại")}
          </button>
        </div>
      ) : null}
      {!data && isLoading ? <p className="record-meta" role="status">{t("Đang tải số liệu…")}</p> : null}
      {data ? <ManagementDashboardBody data={data} /> : null}
    </>
  );
}

function ManagementDashboardBody({ data }: { data: Loaded }) {
  const { t, tf } = useI18n();
  const { summary } = data;
  const lead = data.variant === "lead";
  const approvals = data.approvals?.submissions ?? [];
  const nearestOpen = summary.openIntakes[0];
  const irbSeatTasks = data.irbSeats.flatMap((seat) => {
    if (seat.invitationStatus === "invited") {
      if (seat.canRespond === false) return [];
      return [{ key: `irb-seat-${seat.memberId}`, projectId: seat.projectId, title: seat.projectTitle, role: seat.councilRoleLabel, waiting: "Trả lời lời mời hội đồng IRB", action: "Xem lời mời" }];
    }
    if (seat.councilStatus !== "established" || seat.latestConclusionStatus === "finalized") return [];
    if (seat.councilRole === "council_secretary") {
      return [{ key: `irb-seat-${seat.memberId}`, projectId: seat.projectId, title: seat.projectTitle, role: seat.councilRoleLabel, waiting: "Lập kết luận hội đồng IRB", action: "Lập kết luận" }];
    }
    if (seat.reviewsLocked || seat.myReviewStatus === "submitted") return [];
    return [{ key: `irb-seat-${seat.memberId}`, projectId: seat.projectId, title: seat.projectTitle, role: seat.councilRoleLabel, waiting: "Gửi nhận xét hội đồng IRB", action: "Gửi nhận xét" }];
  });
  const actionCount = approvals.length + data.tasks.length + summary.projectTasks.length + irbSeatTasks.length + (data.registrations ? 1 : 0);
  const irbActiveTotal = summary.irb.pendingFormation + summary.irb.inProgress + summary.irb.supplementRequested;
  const scopeLabel = lead ? t("trong phạm vi quản lý của bạn") : t("bạn được giao");
  const myStage = data.role === "RESEARCH_BOARD_HEAD" ? "BOARD_REVIEW" : data.role === "RESEARCH_MANAGEMENT_HEAD" ? "HEAD_REVIEW" : null;
  const blockedAtMyStage = myStage ? Math.max(0, (data.approvals?.pendingByStage[myStage] ?? 0) - approvals.filter((item) => item.stage === myStage).length) : 0;
  const watchRows = summary.reviewProgress.filter((row) => row.pending > 0 || row.overdue > 0 || row.unaccepted > 0 || row.readyForSynthesis);

  return (
    <div className="ops-dash">
      <p className="record-meta ops-dash-stamp">
        {tf("Số liệu lúc {time} ngày {date}, chỉ gồm hồ sơ và đề tài {scope}.", { time: dateTime.format(new Date(data.generatedAt)).slice(6), date: fullDate.format(new Date(data.generatedAt)), scope: scopeLabel })}
        {data.failed.length ? <strong className="is-alert"> {tf("Không tải được: {items}.", { items: data.failed.map((item) => t(item)).join(", ") })}</strong> : null}
      </p>

      {(summary.overdueReviews > 0 || (nearestOpen && nearestOpen.daysLeft <= 7) || (lead && summary.unassigned > 0)) ? (
        <section className="inst-only inst-attention-grid" aria-label={t("Cảnh báo ưu tiên")}>
          {summary.overdueReviews > 0 ? (
            <div className="inst-attention-item is-danger">
              <div className="inst-attention-left">
                <div className="inst-attention-icon" aria-hidden="true">
                  <AlertCircle size={18} />
                </div>
                <div>
                  <p className="inst-attention-title">{tf("{count} phiếu đánh giá đã quá hạn", { count: summary.overdueReviews })}</p>
                  <p className="inst-attention-desc">{t("Cần đôn đốc thành viên hội đồng hoàn tất phiếu chấm điểm.")}</p>
                </div>
              </div>
              <Link className="button" href="/proposals?reviewQueue=overdue">{t("Xem hồ sơ quá hạn")} →</Link>
            </div>
          ) : null}
          {nearestOpen && nearestOpen.daysLeft <= 7 ? (
            <div className="inst-attention-item is-warning">
              <div className="inst-attention-left">
                <div className="inst-attention-icon" aria-hidden="true">
                  <Clock size={18} />
                </div>
                <div>
                  <p className="inst-attention-title">
                    {nearestOpen.daysLeft > 0
                      ? tf("Đợt \"{title}\" đóng sau {days} ngày", { title: nearestOpen.title, days: nearestOpen.daysLeft })
                      : tf("Đợt \"{title}\" đến hạn đóng hôm nay", { title: nearestOpen.title })}
                  </p>
                  <p className="inst-attention-desc">{tf("Hạn chốt {date} · {count} hồ sơ đã tiếp nhận.", { date: fullDate.format(new Date(nearestOpen.endsAt)), count: nearestOpen.proposals })}</p>
                </div>
              </div>
              <Link className="button" href="/proposal-intake-periods">{t("Mở đợt tiếp nhận")} →</Link>
            </div>
          ) : null}
          {lead && summary.unassigned > 0 ? (
            <div className="inst-attention-item is-warning">
              <div className="inst-attention-left">
                <div className="inst-attention-icon" aria-hidden="true">
                  <Clock size={18} />
                </div>
                <div>
                  <p className="inst-attention-title">{tf("{count} hồ sơ chưa có CV phụ trách", { count: summary.unassigned })}</p>
                  <p className="inst-attention-desc">{t("Hồ sơ đang xử lý cần được phân công chuyên viên quản lý.")}</p>
                </div>
              </div>
              <Link className="button" href="/proposals?officer=unassigned">{t("Phân công ngay")} →</Link>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="section-card ops-dash-ledger" aria-label={t("Hồ sơ đề xuất theo giai đoạn")}>
        <div className="ops-dash-ledger-main">
          <div className="ops-dash-figure">
            <span className="ops-dash-figure-value">{number.format(summary.total)}</span>
            <span className="ops-dash-figure-label">{lead ? t("hồ sơ đề xuất trong phạm vi quản lý") : t("hồ sơ đề xuất bạn phụ trách")}</span>
          </div>
          <div className="inst-only inst-pipeline" aria-label={t("Lọc nhanh theo giai đoạn")}>
            {summary.phases.map((phase) => (
              <Link key={phase.key} className="inst-pipe-step" href={phaseFilterHref[phase.key] ?? "/proposals"}>
                <span className="inst-pipe-label">{t(phase.label)}</span>
                <span className={`inst-pipe-count tone-${phaseTone[phase.key]}`}>{number.format(phase.count)}</span>
              </Link>
            ))}
          </div>
          <div className="ops-dash-status-bar" role="img" aria-label={summary.phases.map((phase) => `${t(phase.label)}: ${phase.count}`).join(", ")}>
            {summary.phases.map((phase) => (phase.count ? <span key={phase.key} className={`tone-${phaseTone[phase.key]}`} style={{ flexGrow: phase.count }} title={`${t(phase.label)}: ${phase.count}`} /> : null))}
          </div>
          <ul className="ops-dash-legend">
            {summary.phases.map((phase) => (
              <li key={phase.key} className={phase.count ? undefined : "is-zero"}>
                <span className={`ops-dash-swatch tone-${phaseTone[phase.key]}`} aria-hidden="true" />
                {t(phase.label)} <strong>{phase.count}</strong>
              </li>
            ))}
          </ul>
        </div>
        <dl className="ops-dash-facts">
          <div>
            <dt>{t("Việc chờ bạn xử lý")}</dt>
            <dd>{actionCount}</dd>
            <p>{!actionCount ? t("Không có việc tồn") : approvals.length ? tf("gồm {count} tờ trình", { count: approvals.length }) : t("hồ sơ, đề tài và tài khoản")}</p>
          </div>
          {lead ? (
            <div>
              <dt>{t("Hồ sơ chưa có CV phụ trách")}</dt>
              <dd>{summary.unassigned}</dd>
              <p className={summary.unassigned ? "is-alert" : undefined}>{summary.unassigned ? t("đang xử lý, cần giao CV") : t("Mọi hồ sơ đang xử lý đã có CV")}</p>
            </div>
          ) : null}
          <div>
            <dt>{t("Phiếu đánh giá chưa nộp")}</dt>
            <dd>{summary.pendingReviews}</dd>
            <p className={summary.overdueReviews ? "is-alert" : undefined}>{summary.overdueReviews ? tf("{count} phiếu quá hạn", { count: summary.overdueReviews }) : t("Không có phiếu quá hạn")}</p>
          </div>
          <div>
            <dt>{t("Đợt tiếp nhận đang mở")}</dt>
            <dd>{summary.openIntakes.length}</dd>
            <p className={nearestOpen && nearestOpen.daysLeft <= 7 ? "is-alert" : undefined}>
              {nearestOpen ? (nearestOpen.daysLeft > 0 ? tf("Gần nhất đóng sau {days} ngày", { days: nearestOpen.daysLeft }) : t("Đến hạn đóng hôm nay")) : t("Không có đợt đang mở")}
            </p>
          </div>
          {(irbActiveTotal > 0 || summary.irb.certified > 0) ? (
            <div>
              <dt>{t("Hội đồng Đạo đức (IRB)")}</dt>
              <dd>{irbActiveTotal}</dd>
              <p>{tf("{certified} đã cấp giấy · {forming} chờ lập · {inProgress} đang xét · {supplement} cần bổ sung", { certified: summary.irb.certified, forming: summary.irb.pendingFormation, inProgress: summary.irb.inProgress, supplement: summary.irb.supplementRequested })}</p>
            </div>
          ) : null}
        </dl>
      </section>

      <div className="grid two-column">
        <SectionCard title={t("Việc cần xử lý")} subtitle={t("Việc đang chờ bạn thao tác, sau đó là các hồ sơ cần theo dõi")}>
          {actionCount ? (
            <ol className="ops-dash-queue">
              {approvals.map((submission) => {
                const href = approvalSubmissionHref(submission);
                return (
                  <li key={submission.id}>
                    <div className="ops-dash-queue-who">
                      <Link className="record-title" href={href}>
                        {submission.title}
                      </Link>
                      <span className="record-meta">
                        {tf("{kind} · lập bởi {name}", { kind: t(submission.kindLabel), name: submission.submittedByName || t("không rõ") })}
                      </span>
                    </div>
                    <div className="ops-dash-queue-state">
                      <span className="ops-dash-pill tone-pending">{t(submission.stageLabel)}</span>
                      <span className="ops-dash-wait">{tf("Trình từ {date}", { date: fullDate.format(new Date(submission.updatedAt)) })}</span>
                    </div>
                    <div className="ops-dash-queue-next">
                      <Link href={href}>{submission.actions.sign ? t("Xem và ký") : t("Xem tờ trình")}</Link>
                    </div>
                  </li>
                );
              })}
              {data.tasks.map((task) => (
                <li key={task.proposal.id}>
                  <div className="ops-dash-queue-who">
                    <Link className="record-title" href={`/proposals/${task.proposal.id}`}>
                      {task.proposal.title}
                    </Link>
                    <span className="record-meta">
                      {[task.proposal.code, task.proposal.statusLabel, task.proposal.ownerDisplayName].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                  <div className="ops-dash-queue-state">
                    <span className="ops-dash-pill tone-pending">{t(task.waiting)}</span>
                  </div>
                  <div className="ops-dash-queue-next">
                    <Link href={`/proposals/${task.proposal.id}`}>{t(task.action)}</Link>
                  </div>
                </li>
              ))}
              {data.registrations ? (
                <li>
                  <div className="ops-dash-queue-who">
                    <Link className="record-title" href="/registration-requests">
                      {tf("{count} yêu cầu đăng ký tài khoản", { count: data.registrations })}
                    </Link>
                    <span className="record-meta">{t("Tài khoản nhà nghiên cứu")}</span>
                  </div>
                  <div className="ops-dash-queue-state">
                    <span className="ops-dash-pill tone-pending">{t("Duyệt hoặc từ chối yêu cầu")}</span>
                  </div>
                  <div className="ops-dash-queue-next">
                    <Link href="/registration-requests">{t("Xem yêu cầu")}</Link>
                  </div>
                </li>
              ) : null}
              {summary.projectTasks.map((task) => {
                const href = task.href ?? `/projects/${task.projectId}`;
                return (
                  <li key={task.key}>
                    <div className="ops-dash-queue-who">
                      <Link className="record-title" href={href}>
                        {task.title}
                      </Link>
                      <span className="record-meta">{t("Đề tài đang thực hiện")}</span>
                    </div>
                    <div className="ops-dash-queue-state">
                      <span className="ops-dash-pill tone-pending">{t(task.waiting)}</span>
                      {task.due ? <span className={task.overdue ? "ops-dash-wait is-late" : "ops-dash-wait"}>{task.overdue ? tf("Quá hạn {date}", { date: fullDate.format(new Date(task.due)) }) : tf("Hạn {date}", { date: fullDate.format(new Date(task.due)) })}</span> : null}
                    </div>
                    <div className="ops-dash-queue-next">
                      <Link href={href}>{t(task.action ?? "Mở đề tài")}</Link>
                    </div>
                  </li>
                );
              })}
              {irbSeatTasks.map((seat) => (
                <li key={seat.key}>
                  <div className="ops-dash-queue-who">
                    <Link className="record-title" href={`/projects/${seat.projectId}/irb-council`}>
                      {seat.title}
                    </Link>
                    <span className="record-meta">{tf("Hội đồng Đạo đức (IRB) · {role}", { role: t(seat.role) })}</span>
                  </div>
                  <div className="ops-dash-queue-state">
                    <span className="ops-dash-pill tone-pending">{t(seat.waiting)}</span>
                  </div>
                  <div className="ops-dash-queue-next">
                    <Link href={`/projects/${seat.projectId}/irb-council`}>{t(seat.action)}</Link>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="ops-dash-clear">{t("Không có hồ sơ hay đề tài nào đang chờ bạn thao tác.")}</p>
          )}

          <h3 className="ops-dash-subhead">
            <Eye size={15} aria-hidden="true" /> {t("Theo dõi đánh giá")}
          </h3>
          {watchRows.length ? (
            <ul className="ops-dash-review">
              {watchRows.map((row) => {
                const total = row.submitted + row.pending;
                return (
                  <li key={row.id}>
                    <div className="ops-dash-review-head">
                      <Link className="record-title" href={`/proposals/${row.id}`}>
                        {row.title}
                      </Link>
                      <span className={row.overdue ? "ops-dash-wait is-late" : "ops-dash-wait"}>
                        {row.readyForSynthesis ? t("Đủ phiếu, sẵn sàng tổng hợp") : row.overdue ? tf("{count} phiếu quá hạn", { count: row.overdue }) : row.pending ? tf("Còn {count} phiếu chưa nộp", { count: row.pending }) : tf("{count} người chấm chưa nhận lời hoặc đã từ chối", { count: row.unaccepted })}
                      </span>
                    </div>
                    <div
                      className="ops-dash-status-bar thin"
                      role="img"
                      aria-label={tf("{submitted} phiếu đã nộp, {pending} phiếu chưa nộp, trong đó {overdue} quá hạn", { submitted: row.submitted, pending: row.pending, overdue: row.overdue })}
                    >
                      {row.submitted ? <span className="tone-active" style={{ flexGrow: row.submitted }} /> : null}
                      {row.pending - row.overdue > 0 ? <span className="tone-track" style={{ flexGrow: row.pending - row.overdue }} /> : null}
                      {row.overdue ? <span className="tone-blocked" style={{ flexGrow: row.overdue }} /> : null}
                    </div>
                    <span className="record-meta">
                      {tf("Đã nộp {submitted}/{total} phiếu chấm điểm", { submitted: row.submitted, total })}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="record-meta">{t("Không có hồ sơ nào đang chờ phiếu đánh giá.")}</p>
          )}
        </SectionCard>

        <SectionCard
          title={t("Đợt tiếp nhận")}
          subtitle={tf("Đợt đang mở và chuẩn bị mở; số hồ sơ là hồ sơ {scope}", { scope: scopeLabel })}
          action={
            <Link className="button" href="/proposal-intake-periods">
              {t("Mở đợt tiếp nhận")}
            </Link>
          }
        >
          {summary.intakes.length ? (
            <ul className="ops-dash-intakes">
              {summary.intakes.map((intake) => (
                <li key={intake.id}>
                  <div className="ops-dash-review-head">
                    <span className="record-title">{intake.title}</span>
                    <span className={`ops-dash-pill tone-${intake.status === "open" ? "active-soft" : "dormant"}`}>{t(intakeStatusLabel[intake.status] ?? "")}</span>
                  </div>
                  {intake.status === "open" ? (
                    <div className="ops-dash-timeline" role="img" aria-label={tf("Đã qua {percent}% thời gian tiếp nhận", { percent: Math.round(intake.elapsed * 100) })}>
                      <span style={{ width: `${intake.elapsed * 100}%` }} className={intake.daysLeft <= 7 ? "is-late" : undefined} />
                    </div>
                  ) : null}
                  <span className="record-meta">
                    {fullDate.format(new Date(intake.startsAt))} – {fullDate.format(new Date(intake.endsAt))}
                    {intake.status === "open" ? ` · ${intake.daysLeft > 0 ? tf("còn {days} ngày", { days: intake.daysLeft }) : t("đến hạn đóng")}` : ""} · {tf("{count} hồ sơ", { count: intake.proposals })}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={t("Không có đợt đang mở")} message={t("Các đợt tiếp nhận đang mở hoặc chuẩn bị mở sẽ hiện tại đây.")} />
          )}
        </SectionCard>
      </div>

      {lead ? (
        <div className="grid two-column">
          <SectionCard title={t("Phân bổ theo CV phụ trách")} subtitle={t("Số hồ sơ đang xử lý (chưa có kết quả duyệt) của từng CV; tổng gồm cả hồ sơ đã có kết quả")}>
            <RankedBars
              title={t("Hồ sơ đang xử lý")}
              rows={summary.officers.map((officer) => ({ key: officer.key, label: `${t(officer.name)} · ${tf("tổng {count}", { count: officer.total })}`, value: officer.inProgress }))}
            />
          </SectionCard>
          <SectionCard title={t("Luồng tờ trình")} subtitle={t("Tờ trình đang chờ ở từng bước, CV → TB → TP → BGĐ")}>
            <ol className="ops-dash-flow">
              {APPROVAL_STAGES.map((stage) => {
                const count = data.approvals?.pendingByStage[stage.key] ?? 0;
                return (
                  <li key={stage.key} className={count ? undefined : "is-zero"}>
                    <strong>{count}</strong>
                    <span>{t(stage.label)}</span>
                  </li>
                );
              })}
            </ol>
            <p className="record-meta">{data.approvals ? tf("{count} tờ trình đang chờ chính bạn xử lý.", { count: approvals.length }) : t("Không tải được số liệu tờ trình.")}</p>
            {blockedAtMyStage > 0 ? (
              <p className="record-meta">
                {tf("{count} tờ trình ở bước của bạn không thuộc quyền xử lý của bạn (do bạn lập hoặc có xung đột lợi ích với hồ sơ).", { count: blockedAtMyStage })}
              </p>
            ) : null}
          </SectionCard>
        </div>
      ) : null}

      <div className="grid two-column">
        <SectionCard title={lead ? t("Cơ cấu hồ sơ trong phạm vi") : t("Cơ cấu hồ sơ phụ trách")} subtitle={t("Theo tính chất đề tài và theo đợt tiếp nhận, không tính hồ sơ nháp")}>
          <div className="ops-dash-split">
            <RankedBars
              title={t("Theo tính chất")}
              rows={summary.natures.map((nature) => ({ key: nature.code || "none", label: nature.code ? data.natureLabels.get(nature.code) ?? nature.code : t("Chưa phân loại"), value: nature.count }))}
            />
            <RankedBars
              title={t("Theo đợt tiếp nhận")}
              rows={summary.byIntake.slice(0, 6).map((intake) => ({ key: intake.id, label: t(intake.title), value: intake.count }))}
              footer={summary.byIntake.length > 6 ? tf("và {count} đợt khác", { count: summary.byIntake.length - 6 }) : undefined}
            />
          </div>
        </SectionCard>

        <SectionCard
          title={t("Đề tài đang theo dõi")}
          subtitle={summary.projects.total ? tf("{total} đề tài · {overdue} có mốc quá hạn · {approaching} sắp đến hạn", { total: summary.projects.total, overdue: summary.projects.overdue, approaching: summary.projects.approaching }) : tf("Đề tài {scope}", { scope: scopeLabel })}
          action={
            <Link className="button" href="/projects">
              <FolderKanban size={16} aria-hidden="true" />
              {t("Mở đề tài")}
            </Link>
          }
        >
          {summary.projects.upcoming.length ? (
            <ol className="ops-dash-changes">
              {summary.projects.upcoming.map((project) => (
                <li key={project.id}>
                  <time dateTime={project.nearestDeadline!} className={project.overdue ? "is-alert" : undefined}>
                    {fullDate.format(new Date(project.nearestDeadline!))}
                  </time>
                  <div>
                    <Link className="record-title" href={`/projects/${project.id}`}>
                      {project.title}
                    </Link>
                    <span className="record-meta">{project.overdue ? t("Có mốc đã quá hạn") : project.approaching ? t("Mốc sắp đến hạn") : t("Mốc gần nhất")}</span>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState title={t("Chưa có đề tài được giao")} message={t("Khi bạn được phân công theo dõi đề tài, hạn mốc gần nhất sẽ hiện tại đây.")} />
          )}
        </SectionCard>
      </div>
    </div>
  );
}
