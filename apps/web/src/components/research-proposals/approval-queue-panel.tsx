"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useI18n } from "@/lib/i18n";
import { useUiTheme } from "@/lib/ui-theme";
import { approvalSubmissionHref, loadApprovalQueue, type ApprovalSubmission } from "@/lib/approval-routing-api";
import { loadDecisionQueue, type ResearchProposal } from "@/lib/research-proposals-api";

const DECIDED_STATUSES = ["approved", "rejected"];

function formatDate(value: string, none: string) {
  return value ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium" }).format(new Date(value)) : none;
}

export function ApprovalQueuePanel() {
  const { t, tf } = useI18n();
  const [proposals, setProposals] = useState<ResearchProposal[] | null>(null);
  const [submissions, setSubmissions] = useState<ApprovalSubmission[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadApprovalQueue(), loadDecisionQueue().catch(() => null)]).then(([queue, decisions]) => {
      if (cancelled) return;
      setSubmissions(queue.submissions);
      setProposals(decisions);
      setState("ready");
    }, () => { if (!cancelled) setState("error"); });
    return () => {
      cancelled = true;
    };
  }, []);

  const waiting = useMemo(() => (proposals ?? []).filter((proposal) => proposal.status === "ready_for_approval"), [proposals]);
  const decided = useMemo(() => (proposals ?? []).filter((proposal) => DECIDED_STATUSES.includes(proposal.status)), [proposals]);
  const documents = submissions.filter((item) => !(item.subjectType === "proposal" && waiting.some((proposal) => proposal.id === item.subjectId)));

  if (state === "loading") {
    return <p className="state-message">{t("Đang tải việc chờ bạn xử lý...")}</p>;
  }

  if (state === "error") {
    return <p className="state-message error">{t("Không thể tải danh sách tờ trình chờ xử lý.")}</p>;
  }

  return (
    <>
      {proposals ? (
        <SectionCard title={t("Chờ quyết định")} subtitle={tf("{count} hồ sơ đã được tổng hợp kết quả và đang chờ phê duyệt", { count: waiting.length })}>
          {waiting.length === 0 ? (
            <EmptyState
              title={t("Chưa có hồ sơ chờ phê duyệt")}
              message={t("Hồ sơ xuất hiện tại đây sau khi tờ trình đã qua Trưởng ban và Trưởng phòng.")}
            />
          ) : (
            <ProposalRows proposals={waiting} />
          )}
        </SectionCard>
      ) : null}

      <SectionCard title={t("Tờ trình chờ tôi xử lý")} subtitle={tf("{count} tờ trình đang ở bước của bạn", { count: documents.length })}>
        {documents.length === 0 ? (
          <EmptyState title={t("Không có tờ trình chờ bạn")} message={t("Tờ trình xuất hiện tại đây khi đến bước thuộc thẩm quyền của bạn.")} />
        ) : (
          <ul className="work-list">
            {documents.map((item) => {
              const href = approvalSubmissionHref(item);
              return (
                <li className="work-item" key={item.id}>
                  <div className="work-item-record">
                    <Link className="record-title" href={href}>{item.title}</Link>
                    <span className="record-meta">{tf("{kind} · {name} trình ngày {date}", { kind: t(item.kindLabel), name: item.submittedByName, date: formatDate(item.createdAt, t("Chưa có")) })}</span>
                  </div>
                  <div className="work-item-step">
                    <span className="work-item-label">{t("Bước hiện tại")}</span>
                    <strong>{t(item.stageLabel)}</strong>
                  </div>
                  <div className="work-item-step">
                    <span className="work-item-label">{t("Người ký")}</span>
                    <span>{t(item.signerLabel)}</span>
                  </div>
                  <Link className="button primary" href={href}>{item.actions.sign ? t("Xem và ký") : t("Mở hồ sơ")}</Link>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      {proposals ? (
        <SectionCard title={t("Đã quyết định")} subtitle={tf("{count} hồ sơ đã có quyết định phê duyệt hoặc từ chối", { count: decided.length })}>
          {decided.length === 0 ? (
            <EmptyState title={t("Chưa có quyết định")} message={t("Các hồ sơ đã phê duyệt hoặc từ chối sẽ được lưu lại ở đây.")} />
          ) : (
            <ProposalRows proposals={decided} />
          )}
        </SectionCard>
      ) : null}
    </>
  );
}

function ProposalRows({ proposals }: { proposals: ResearchProposal[] }) {
  const { t, tf } = useI18n();
  const isWorkbench = useUiTheme() === "workbench";
  const [showAll, setShowAll] = useState(false);
  if (isWorkbench) {
    // Hàng chờ luôn hiện đủ; hồ sơ đã quyết định chỉ hiện vài dòng gần nhất cho đến khi bấm "Xem tất cả".
    const isWaiting = proposals.some((proposal) => proposal.status === "ready_for_approval");
    const visible = isWaiting || showAll ? proposals : proposals.slice(0, 5);
    return (
      <>
        <ul className="inst-rows">
          {visible.map((proposal) => (
            <li className="inst-row" key={proposal.id}>
              <div>
                <Link className="record-title" href={`/proposals/${proposal.id}`}>{proposal.title}</Link>
                <span className="record-meta">{[proposal.code || t("Chưa cấp mã"), tf("{unit} · Nộp {date}", { unit: proposal.hostOrganizationUnitName || proposal.hostOrganizationUnitId, date: formatDate(proposal.submittedAt, t("Chưa có")) })].join(" · ")}</span>
              </div>
              <div className="button-row">
                <StatusBadge status={proposal.status} />
                <Link className={`button${isWaiting ? " primary" : ""}`} href={`/proposals/${proposal.id}`}>{isWaiting ? t("Xem và quyết định") : t("Mở hồ sơ")}</Link>
              </div>
            </li>
          ))}
        </ul>
        {visible.length < proposals.length ? <button className="button" type="button" onClick={() => setShowAll(true)}>{tf("Xem tất cả ({count})", { count: proposals.length })}</button> : null}
      </>
    );
  }
  return (
    <>
      <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách hồ sơ chờ quyết định")}>
        <table className="data-table">
          <thead>
            <tr>
              <th>{t("Hồ sơ")}</th>
              <th>{t("Đơn vị chủ trì")}</th>
              <th>{t("Ngày nộp")}</th>
              <th>{t("Trạng thái")}</th>
            </tr>
          </thead>
          <tbody>
            {proposals.map((proposal) => (
              <tr key={proposal.id}>
                <td>
                  <Link className="record-title" href={`/proposals/${proposal.id}`}>
                    {proposal.title}
                  </Link>
                  <span className="record-meta">{proposal.code || t("Chưa cấp mã")}</span>
                </td>
                <td>{proposal.hostOrganizationUnitName || proposal.hostOrganizationUnitId}</td>
                <td>{formatDate(proposal.submittedAt, t("Chưa có"))}</td>
                <td>
                  <StatusBadge status={proposal.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mobile-list">
        {proposals.map((proposal) => (
          <article className="list-card" key={proposal.id}>
            <div className="list-card-header">
              <Link className="record-title" href={`/proposals/${proposal.id}`}>
                {proposal.title}
              </Link>
              <StatusBadge status={proposal.status} />
            </div>
            <span className="record-meta">
              {tf("{unit} · Nộp {date}", { unit: proposal.hostOrganizationUnitName || proposal.hostOrganizationUnitId, date: formatDate(proposal.submittedAt, t("Chưa có")) })}
            </span>
          </article>
        ))}
      </div>
    </>
  );
}
