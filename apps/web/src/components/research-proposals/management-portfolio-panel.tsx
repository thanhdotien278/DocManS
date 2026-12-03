"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, RefreshCw, UserCheck, X } from "lucide-react";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import {
  assignUnassignedProposals,
  createManagementPortfolio,
  loadManagementPortfolios,
  revokeManagementPortfolio,
  type ManagementPortfolioItem,
  type ManagementPortfolioOfficerSummary,
  type ManagementPortfoliosResponse
} from "@/lib/management-portfolios-api";

type LoadState = "loading" | "ready" | "error";

export function ManagementPortfolioPanel() {
  const { t, tf } = useI18n();
  const confirm = useConfirm();

  const [state, setState] = useState<LoadState>("loading");
  const [data, setData] = useState<ManagementPortfoliosResponse | null>(null);
  const [loadError, setLoadError] = useState("");
  const [officerUserId, setOfficerUserId] = useState("");
  const [proposalTypeCode, setProposalTypeCode] = useState("");
  const [proposalNatureCode, setProposalNatureCode] = useState("");
  const [formError, setFormError] = useState("");
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isAssigning, setIsAssigning] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setState("loading");
    setLoadError("");
    try {
      const result = await loadManagementPortfolios();
      setData(result);
      setState("ready");
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : t("Không thể tải danh sách mảng phụ trách."));
      setState("error");
    }
  }, [t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function formatPortfolioLabel(portfolio: ManagementPortfolioItem) {
    const levelLabel = portfolio.proposalTypeLabel || portfolio.proposalTypeCode;
    const natureLabel = portfolio.proposalNatureLabel || portfolio.proposalNatureCode;
    if (levelLabel && natureLabel) return `${levelLabel} · ${natureLabel}`;
    if (levelLabel) return `${levelLabel} · ${t("Tất cả tính chất")}`;
    return `${t("Tất cả cấp")} · ${natureLabel ?? ""}`;
  }

  async function handleAddPortfolio(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    setFeedback(null);

    if (!officerUserId) {
      setFormError(t("Chọn chuyên viên cần cấu hình mảng phụ trách."));
      return;
    }
    if (!proposalTypeCode && !proposalNatureCode) {
      setFormError(t("Phải chọn ít nhất một tiêu chí: cấp đề tài hoặc tính chất đề tài."));
      return;
    }

    setIsSaving(true);
    try {
      await createManagementPortfolio({
        officerUserId,
        proposalTypeCode: proposalTypeCode || null,
        proposalNatureCode: proposalNatureCode || null
      });
      setOfficerUserId("");
      setProposalTypeCode("");
      setProposalNatureCode("");
      setFeedback({ tone: "success", text: t("Đã thêm mảng phụ trách cho chuyên viên.") });
      await refresh();
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : t("Không thể thêm mảng phụ trách."));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleRevokePortfolio(officerName: string, portfolio: ManagementPortfolioItem) {
    const label = formatPortfolioLabel(portfolio);
    const accepted = await confirm(
      tf("Gỡ mảng phụ trách \"{label}\" của chuyên viên {name}?", { label, name: officerName }),
      { title: "Gỡ mảng phụ trách", confirmLabel: "Gỡ mảng", tone: "danger" }
    );
    if (!accepted) return;

    setRevokingId(portfolio.id);
    setFeedback(null);
    try {
      await revokeManagementPortfolio(portfolio.id);
      setFeedback({ tone: "success", text: t("Đã gỡ mảng phụ trách.") });
      await refresh();
    } catch (cause) {
      setFeedback({
        tone: "error",
        text: cause instanceof Error ? cause.message : t("Không thể gỡ mảng phụ trách.")
      });
    } finally {
      setRevokingId(null);
    }
  }

  async function handleAssignUnassigned() {
    if (!data || data.unassignedCount === 0) return;
    const accepted = await confirm(
      tf("Tự động giao {count} hồ sơ chưa có người phụ trách theo mảng đã cấu hình?", { count: data.unassignedCount }),
      { title: "Giao các hồ sơ chưa có người phụ trách", confirmLabel: "Giao hồ sơ" }
    );
    if (!accepted) return;

    setIsAssigning(true);
    setFeedback(null);
    try {
      const result = await assignUnassignedProposals();
      setFeedback({
        tone: "success",
        text: tf("Đã giao {assigned} hồ sơ cho chuyên viên phụ trách; bỏ qua {skipped} hồ sơ chưa khớp mảng phụ trách.", {
          assigned: result.assignedCount,
          skipped: result.skippedCount
        })
      });
      await refresh();
    } catch (cause) {
      setFeedback({
        tone: "error",
        text: cause instanceof Error ? cause.message : t("Không thể giao các hồ sơ chưa có người phụ trách.")
      });
    } finally {
      setIsAssigning(false);
    }
  }

  const officers = data?.officers ?? [];
  const unassignedCount = data?.unassignedCount ?? 0;
  const levels = data?.catalogs.levels ?? [];
  const natures = data?.catalogs.natures ?? [];
  const busy = isSaving || isAssigning || revokingId !== null;

  function renderPortfolioChips(officer: ManagementPortfolioOfficerSummary) {
    if (officer.portfolios.length === 0) {
      return <span className="record-meta">{t("Chưa cấu hình mảng phụ trách")}</span>;
    }
    return (
      <div className="multi-select-chips">
        {officer.portfolios.map((portfolio) => {
          const label = formatPortfolioLabel(portfolio);
          return (
            <span className="multi-select-chip" key={portfolio.id}>
              <span>{label}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRevokePortfolio(officer.displayName, portfolio)}
                aria-label={tf("Gỡ mảng {label} của {name}", { label, name: officer.displayName })}
                title={t("Gỡ mảng")}
                style={{
                  border: 0,
                  background: "transparent",
                  padding: "2px",
                  display: "inline-flex",
                  alignItems: "center",
                  color: "var(--danger)",
                  cursor: busy ? "not-allowed" : "pointer"
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </span>
          );
        })}
      </div>
    );
  }

  return (
    <div className="page-stack">
      <SectionCard
        title="Mảng phụ trách của chuyên viên"
        subtitle="Cấu hình cấp đề tài và tính chất đề tài mỗi chuyên viên QLKH phụ trách để tự động phân công khi nộp hồ sơ."
        action={
          <div className="row-actions">
            <button
              type="button"
              className="button primary"
              disabled={state !== "ready" || unassignedCount === 0 || busy}
              onClick={() => void handleAssignUnassigned()}
            >
              <UserCheck size={16} aria-hidden="true" />
              <span>
                {isAssigning
                  ? t("Đang xử lý")
                  : `${t("Giao các hồ sơ chưa có người phụ trách")} (${unassignedCount})`}
              </span>
            </button>
            <button
              type="button"
              className="button"
              disabled={state === "loading" || busy}
              onClick={() => void refresh()}
              aria-label={t("Làm mới")}
            >
              <RefreshCw size={16} aria-hidden="true" />
              <span>{t("Làm mới")}</span>
            </button>
          </div>
        }
      >
        {feedback ? (
          <p className={`state-message ${feedback.tone}`} role={feedback.tone === "error" ? "alert" : "status"}>
            {feedback.text}
          </p>
        ) : null}

        {state === "loading" && !data ? (
          <p className="state-message" role="status">{t("Đang tải cấu hình mảng phụ trách...")}</p>
        ) : null}

        {state === "error" && !data ? (
          <p className="state-message error" role="alert">
            {loadError || t("Không thể tải danh sách mảng phụ trách.")}{" "}
            <button type="button" className="button" onClick={() => void refresh()}>
              {t("Thử lại")}
            </button>
          </p>
        ) : null}

        {data ? (
          <>
            <form className="form-section-inline" onSubmit={(event) => void handleAddPortfolio(event)}>
              <div className="section-mini-heading">
                <Plus size={16} aria-hidden="true" />
                {t("Thêm mảng phụ trách mới")}
              </div>
              <div className="form-grid two">
                <label className="field">
                  <span>{t("Chuyên viên")} *</span>
                  <select
                    value={officerUserId}
                    onChange={(event) => {
                      setOfficerUserId(event.target.value);
                      setFormError("");
                    }}
                    disabled={busy || officers.length === 0}
                  >
                    <option value="">{t("Chọn chuyên viên")}</option>
                    {officers.map((officer) => (
                      <option key={officer.userId} value={officer.userId}>
                        {officer.displayName} ({officer.username}) — {officer.unit}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{t("Cấp đề tài")}</span>
                  <select
                    value={proposalTypeCode}
                    onChange={(event) => {
                      setProposalTypeCode(event.target.value);
                      setFormError("");
                    }}
                    disabled={busy}
                  >
                    <option value="">{t("-- Không giới hạn cấp --")}</option>
                    {levels.map((level) => (
                      <option key={level.code} value={level.code}>
                        {level.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{t("Tính chất đề tài")}</span>
                  <select
                    value={proposalNatureCode}
                    onChange={(event) => {
                      setProposalNatureCode(event.target.value);
                      setFormError("");
                    }}
                    disabled={busy}
                  >
                    <option value="">{t("-- Không giới hạn tính chất --")}</option>
                    {natures.map((nature) => (
                      <option key={nature.code} value={nature.code}>
                        {nature.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {formError ? <p className="form-error" role="alert">{formError}</p> : null}
              <div className="row-actions">
                <button type="submit" className="button primary" disabled={busy || officers.length === 0}>
                  <Plus size={16} aria-hidden="true" />
                  <span>{isSaving ? t("Đang lưu") : t("Thêm mảng phụ trách")}</span>
                </button>
              </div>
            </form>

            {officers.length === 0 ? (
              <EmptyState
                title="Chưa có chuyên viên QLKH"
                message="Chưa tìm thấy chuyên viên quản lý khoa học hoạt động trong phạm vi đơn vị của bạn."
              />
            ) : (
              <>
                <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Bảng mảng phụ trách của chuyên viên")}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t("Chuyên viên")}</th>
                        <th>{t("Đơn vị")}</th>
                        <th>{t("Các mảng phụ trách")}</th>
                        <th>{t("Số hồ sơ đang phụ trách")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {officers.map((officer) => (
                        <tr key={officer.userId}>
                          <td>
                            <span className="record-title">{officer.displayName}</span>
                            <span className="record-meta">{officer.username}</span>
                          </td>
                          <td>{officer.unit}</td>
                          <td>{renderPortfolioChips(officer)}</td>
                          <td>
                            <span className="record-title">{officer.activeProposalCount}</span>
                            <span className="record-meta">
                              {tf("{count} đề tài đang theo dõi", { count: officer.activeProjectCount })}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mobile-list">
                  {officers.map((officer) => (
                    <article className="list-card" key={officer.userId}>
                      <div className="list-card-header">
                        <div>
                          <span className="record-title">{officer.displayName}</span>
                          <span className="record-meta">{officer.username} · {officer.unit}</span>
                        </div>
                        <span className="status-badge info">
                          {tf("{count} hồ sơ", { count: officer.activeProposalCount })}
                        </span>
                      </div>
                      <span className="record-meta">
                        {tf("{count} đề tài đang theo dõi", { count: officer.activeProjectCount })}
                      </span>
                      {renderPortfolioChips(officer)}
                    </article>
                  ))}
                </div>
              </>
            )}
          </>
        ) : null}
      </SectionCard>
    </div>
  );
}
