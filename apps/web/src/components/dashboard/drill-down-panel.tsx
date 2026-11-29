"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CalendarRange, Download, List, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { Dialog } from "@/components/ui/dialog";
import { ProjectGantt } from "@/components/dashboard/project-gantt";
import {
  downloadDrillDownExcel,
  formatMoneyVnd,
  formatShortDate,
  loadDashboardDrillDown,
  type DashboardDrillDownResponse,
  type DrillDownMetric,
  type DrillDownParams,
  type DrillDownProductRow,
  type DrillDownProjectRow,
  type DrillDownProposalRow
} from "@/lib/dashboard-api";

export type DrillDownSelection = DrillDownParams & {
  title: string;
  subtitle?: string;
};

function supportsGantt(metric: DrillDownMetric): boolean {
  return metric === "projects" || metric === "overdue_projects" || metric === "funding";
}

export function DrillDownPanel({
  selection,
  onClose
}: {
  selection: DrillDownSelection | null;
  onClose: () => void;
}) {
  const { t, tf } = useI18n();
  const [viewMode, setViewMode] = useState<"table" | "gantt">("table");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DashboardDrillDownResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setPage(1);
    setViewMode("table");
    setData(null);
  }, [selection]);

  useEffect(() => {
    if (!selection) return;
    let cancelled = false;
    setIsLoading(true);
    setError("");

    const { title: _t, subtitle: _s, ...params } = selection;
    void loadDashboardDrillDown({ ...params, page, pageSize: 50 })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t("Không thể tải danh sách chi tiết."));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selection, page]);

  if (!selection) return null;

  const activeData = data && data.metric === selection.metric ? data : null;
  const canShowGantt = supportsGantt(selection.metric);
  const totalPages = activeData ? Math.max(1, Math.ceil(activeData.total / activeData.pageSize)) : 1;

  const handleExport = async () => {
    setIsExporting(true);
    setError("");
    try {
      const { title: _t, subtitle: _s, page: _p, pageSize: _ps, ...exportParams } = selection;
      await downloadDrillDownExcel(exportParams);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("Không thể tải tệp Excel."));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Dialog label={selection.title} onClose={onClose} className="drill-dialog">
      <div className="drill-panel">
        <header className="drill-head">
          <div>
            <h2 className="drill-title">{selection.title}</h2>
            <p className="drill-subtitle">
              {selection.subtitle ? `${selection.subtitle} · ` : ""}
              {activeData ? tf("{count} bản ghi khớp bộ lọc", { count: activeData.total }) : t("Đang tải dữ liệu...")}
              {activeData?.fundingRestricted ? ` · ${t("Chế độ giám sát: ẩn kinh phí từng dòng")}` : ""}
            </p>
          </div>

          <div className="drill-actions">
            {canShowGantt ? (
              <div className="drill-view-switch" role="group" aria-label={t("Chế độ hiển thị")}>
                <button
                  type="button"
                  className={`button ${viewMode === "table" ? "primary" : ""}`}
                  onClick={() => setViewMode("table")}
                >
                  <List size={15} aria-hidden="true" />
                  {t("Danh sách")}
                </button>
                <button
                  type="button"
                  className={`button ${viewMode === "gantt" ? "primary" : ""}`}
                  onClick={() => setViewMode("gantt")}
                >
                  <CalendarRange size={15} aria-hidden="true" />
                  Gantt
                </button>
              </div>
            ) : null}

            <button
              type="button"
              className="button"
              onClick={() => void handleExport()}
              disabled={isExporting || isLoading}
            >
              <Download size={15} aria-hidden="true" />
              {isExporting ? t("Đang xuất...") : t("Tải Excel (.xlsx)")}
            </button>

            <button type="button" className="button" onClick={onClose} aria-label={t("Đóng bảng chi tiết")}>
              <X size={16} aria-hidden="true" />
              {t("Đóng")}
            </button>
          </div>
        </header>

        {error ? (
          <div className="ops-dash-error" role="alert">
            <p>{error}</p>
          </div>
        ) : null}

        <div className="drill-body">
          {isLoading || (!activeData && !error) ? (
            <p className="record-meta" role="status">
              {t("Đang tải dữ liệu chi tiết...")}
            </p>
          ) : !activeData || activeData.items.length === 0 ? (
            <p className="viz-empty">{t("Không có bản ghi nào khớp với điều kiện lọc hiện tại.")}</p>
          ) : viewMode === "gantt" && canShowGantt ? (
            <ProjectGantt projects={activeData.items as DrillDownProjectRow[]} />
          ) : selection.metric === "proposals" ? (
            <ProposalsTable rows={activeData.items as DrillDownProposalRow[]} />
          ) : selection.metric === "products" ? (
            <ProductsTable rows={activeData.items as DrillDownProductRow[]} />
          ) : (
            <ProjectsTable rows={activeData.items as DrillDownProjectRow[]} />
          )}
        </div>

        {activeData && totalPages > 1 ? (
          <footer className="drill-foot">
            <span className="record-meta">
              {tf("Trang {page} / {pages} ({count} bản ghi)", { page: activeData.page, pages: totalPages, count: activeData.total })}
            </span>
            <div className="drill-pager">
              <button
                type="button"
                className="button"
                disabled={page <= 1 || isLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                {t("Trang trước")}
              </button>
              <button
                type="button"
                className="button"
                disabled={page >= totalPages || isLoading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                {t("Trang sau")}
              </button>
            </div>
          </footer>
        ) : null}
      </div>
    </Dialog>
  );
}

function ProjectsTable({ rows }: { rows: DrillDownProjectRow[] }) {
  const { t, tf } = useI18n();
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách đề tài chi tiết")}>
      <table className="data-table drill-table">
        <thead>
          <tr>
            <th>{t("Đề tài")}</th>
            <th>{t("Đơn vị / Chủ nhiệm")}</th>
            <th>{t("CV phụ trách")}</th>
            <th>{t("Sức khoẻ")}</th>
            <th>{t("Tiến độ (TT / KH)")}</th>
            <th>{t("Kinh phí cấp")}</th>
            <th>{t("Đã giải ngân")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <Link className="record-title" href={`/projects/${row.id}`}>
                  {row.code ? `${row.code} · ` : ""}
                  {row.title}
                </Link>
                <div className="record-meta">
                  {t(row.statusLabel)} · {t(row.scopeLabel)} · {formatShortDate(row.startDate)} → {formatShortDate(row.endDate)}
                </div>
              </td>
              <td>
                <div>{row.unitName}</div>
                <div className="record-meta">{row.piName}</div>
              </td>
              <td>{row.officerName}</td>
              <td>
                <span className={`drill-health-pill is-${row.health}`}>{t(row.healthLabel)}</span>
                {row.maxDaysOverdue > 0 ? (
                  <div className="record-meta is-alert">{tf("Trễ {days} ngày", { days: row.maxDaysOverdue })}</div>
                ) : null}
              </td>
              <td>
                <strong>
                  {row.actualPercent.toFixed(0)}% / {row.plannedPercent.toFixed(0)}%
                </strong>
                <div className="record-meta">SPI {row.spi.toFixed(2)}</div>
              </td>
              <td className="drill-num">{formatMoneyVnd(row.totalBudget)}</td>
              <td className="drill-num">{formatMoneyVnd(row.totalDisbursed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProposalsTable({ rows }: { rows: DrillDownProposalRow[] }) {
  const { t, tf } = useI18n();
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách hồ sơ đề xuất chi tiết")}>
      <table className="data-table drill-table">
        <thead>
          <tr>
            <th>{t("Hồ sơ đề xuất")}</th>
            <th>{t("Đơn vị / Chủ nhiệm")}</th>
            <th>{t("Phân loại")}</th>
            <th>{t("CV phụ trách")}</th>
            <th>{t("Trạng thái")}</th>
            <th>{t("Ngày nộp")}</th>
            <th>{t("Kinh phí")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <Link className="record-title" href={`/proposals/${row.id}`}>
                  {row.code ? `${row.code} · ` : ""}
                  {row.title}
                </Link>
                {row.intakeTitle ? <div className="record-meta">{row.intakeTitle}</div> : null}
              </td>
              <td>
                <div>{row.unitName}</div>
                <div className="record-meta">{row.piName}</div>
              </td>
              <td>
                <div>{t(row.levelLabel)}</div>
                <div className="record-meta">
                  {t(row.scopeLabel)} · {t(row.fieldLabel)}
                </div>
              </td>
              <td>{row.officerName}</td>
              <td>{t(row.statusLabel)}</td>
              <td>{formatShortDate(row.submittedAt)}</td>
              <td className="drill-num">{formatMoneyVnd(row.totalBudget)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProductsTable({ rows }: { rows: DrillDownProductRow[] }) {
  const { t, tf } = useI18n();
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách sản phẩm nghiệm thu")}>
      <table className="data-table drill-table">
        <thead>
          <tr>
            <th>{t("Sản phẩm")}</th>
            <th>{t("Loại sản phẩm")}</th>
            <th>{t("Trạng thái nghiệm thu")}</th>
            <th>{t("Đề tài nguồn")}</th>
            <th>{t("Đơn vị / Chủ nhiệm")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <td>
                <strong>{row.name}</strong>
                {row.description ? <div className="record-meta">{row.description}</div> : null}
              </td>
              <td>{t(row.typeLabel)}</td>
              <td>
                <span className={`drill-product-pill is-${row.productStatus}`}>{t(row.productStatusLabel)}</span>
              </td>
              <td>
                <Link className="record-title" href={`/projects/${row.projectId}/acceptance-dossier`}>
                  {row.projectCode ? `${row.projectCode} · ` : ""}
                  {row.projectTitle}
                </Link>
              </td>
              <td>
                <div>{row.unitName}</div>
                <div className="record-meta">{row.piName}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
