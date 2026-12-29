"use client";

import { RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiCard } from "@/components/ui/kpi-card";
import { SectionCard } from "@/components/ui/section-card";
import { T, useI18n } from "@/lib/i18n";
import { loadMyTasks, type MyTask, type MyTasks } from "@/lib/my-tasks-api";

const formatDate = (value: string) => value.split("-").reverse().join("/");

export function MyTasksPanel() {
  const { t, tf } = useI18n();
  // Tiêu đề từ API có dạng "Loại việc" hoặc "Loại việc: tên mốc"; chỉ dịch phần cố định.
  const title = (value: string) => {
    const split = value.indexOf(": ");
    return split < 0 ? t(value) : `${t(value.slice(0, split))}${value.slice(split)}`;
  };
  const [data, setData] = useState<MyTasks | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await loadMyTasks());
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const due = (task: MyTask) => {
    if (!task.dueDate) return <span className="record-meta"><T>{"Không có hạn"}</T></span>;
    const label = task.isOverdue ? tf("Quá hạn {n} ngày", { n: task.overdueDays ?? 0 }) : tf("Còn {n} ngày", { n: task.remainingDays ?? 0 });
    return (
      <>
        <span className={`status-badge ${task.isOverdue ? "danger" : "info"}`} style={{ whiteSpace: "nowrap" }}>{label}</span>
        <span className="record-meta">{formatDate(task.dueDate)}</span>
      </>
    );
  };
  const open = (task: MyTask) => (
    <Link className="button" href={task.href} aria-label={`${t("Mở")}: ${title(task.title)} - ${task.recordTitle}`}>
      <T>{"Mở"}</T>
    </Link>
  );

  return (
    <>
      {data ? (
        <div className="kpi-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 14, marginBottom: 16 }}>
          <KpiCard label="Đang chờ bạn" value={String(data.summary.pending)} meta={`${t("Cập nhật lúc")} ${new Date(data.summary.updatedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`} />
          <KpiCard label="Quá hạn" value={String(data.summary.overdue)} meta="Cần xử lý trước" tone="danger" />
          <KpiCard label="Đến hạn trong 7 ngày" value={String(data.summary.dueIn7Days)} meta="Chưa quá hạn" tone="warning" />
        </div>
      ) : null}

      <SectionCard title="Danh sách việc" subtitle="Việc quá hạn xếp trước, sau đó theo hạn gần nhất">
        <button className="button" type="button" style={{ marginBottom: 12 }} onClick={() => void reload()} disabled={loading}>
          <RefreshCw size={16} aria-hidden="true" />
          <T>{loading ? "Đang tải" : "Tải lại"}</T>
        </button>

        {error ? <p className="form-error" role="alert">{t(error)}</p> : null}
        {data && !data.items.length ? <EmptyState title="Không có việc đang chờ" message="Khi có hồ sơ, báo cáo hoặc tờ trình cần bạn xử lý, việc sẽ hiện ở đây." /> : null}

        {data?.items.length ? (
          <>
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách việc")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th><T>{"Việc"}</T></th>
                    <th><T>{"Loại"}</T></th>
                    <th><T>{"Đề tài / hồ sơ"}</T></th>
                    <th><T>{"Hạn"}</T></th>
                    <th><T>{"Thao tác"}</T></th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((task) => (
                    <tr key={task.id}>
                      <td><Link className="record-title" href={task.href}>{title(task.title)}</Link></td>
                      <td>{t(task.categoryLabel)}</td>
                      <td>{task.recordTitle}</td>
                      <td>{due(task)}</td>
                      <td>{open(task)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mobile-list">
              {data.items.map((task) => (
                <article className="list-card" key={task.id}>
                  <span className="record-title">{title(task.title)}</span>
                  <span className="record-meta">{t(task.categoryLabel)} - {task.recordTitle}</span>
                  <div>{due(task)}</div>
                  {open(task)}
                </article>
              ))}
            </div>
          </>
        ) : null}
      </SectionCard>
    </>
  );
}
