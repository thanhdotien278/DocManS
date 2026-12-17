"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import {
  createHistoricalProject,
  commitHistoricalExcel,
  getHistoricalImportMeta,
  getProject,
  historicalExcelTemplateUrl,
  previewHistoricalExcel,
  projectStatusLabel,
  searchHistoricalResearchers,
  uploadProjectFile,
  vnd,
  type HistoricalExcelCommitResponse,
  type HistoricalExcelPreviewResponse,
  type HistoricalImportMeta
} from "@/lib/projects-api";

type MemberDraft = {
  userId: string;
  name: string;
  participationRole: "TOPIC_MEMBER" | "TOPIC_SECRETARY";
};

export function HistoricalProjectImportPanel() {
  const { t, tf } = useI18n();
  const [meta, setMeta] = useState<HistoricalImportMeta | null>(null);
  const [metaError, setMetaError] = useState("");
  const [tab, setTab] = useState<"excel" | "single">("excel");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<HistoricalExcelPreviewResponse | null>(null);
  const [mode, setMode] = useState<"all_or_nothing" | "skip_errors">("all_or_nothing");
  const [commitResult, setCommitResult] = useState<HistoricalExcelCommitResponse | null>(null);

  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [historicalYear, setHistoricalYear] = useState("");
  const [hostOrganizationUnitId, setHostOrganizationUnitId] = useState("");
  const [status, setStatus] = useState("closed");
  const [proposalTypeCode, setProposalTypeCode] = useState("");
  const [researchFieldCode, setResearchFieldCode] = useState("");
  const [proposalNatureCode, setProposalNatureCode] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [approvalDecisionNumber, setApprovalDecisionNumber] = useState("");
  const [acceptanceResult, setAcceptanceResult] = useState("");
  const [piSearch, setPiSearch] = useState("");
  const [researchers, setResearchers] = useState<Array<{ id: string; username: string; displayName: string; unit: string | null }>>([]);
  const [selectedUsers, setSelectedUsers] = useState<Record<string, { id: string; username: string; displayName: string; unit: string | null }>>({});
  const [piUserId, setPiUserId] = useState("");
  const [piName, setPiName] = useState("");
  const [members, setMembers] = useState<MemberDraft[]>([]);
  const [approvedBudget, setApprovedBudget] = useState("");
  const [disbursedAmount, setDisbursedAmount] = useState("");
  const [settledAmount, setSettledAmount] = useState("");
  const [summary, setSummary] = useState("");
  const [objectives, setObjectives] = useState("");
  const [archiveNote, setArchiveNote] = useState("");
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const archiveInputRef = useRef<HTMLInputElement>(null);

  const researcherOptions = [
    ...Object.values(selectedUsers).filter((saved) => !researchers.some((item) => item.id === saved.id)),
    ...researchers
  ];

  async function loadMeta() {
    setMetaError("");
    try {
      const data = await getHistoricalImportMeta();
      setMeta(data);
      setHistoricalYear((prev) => prev || String(data.currentYear - 1));
      setHostOrganizationUnitId((prev) => prev || (data.organizationUnits[0]?.id ?? ""));
    } catch (cause) {
      setMetaError(cause instanceof Error ? cause.message : t("Không thể tải cấu hình nhập đề tài các năm trước."));
    }
  }

  useEffect(() => {
    void loadMeta();
  }, []);

  useEffect(() => {
    if (!meta) return;
    let active = true;
    const timer = setTimeout(() => {
      void searchHistoricalResearchers(piSearch).then(
        (list) => {
          if (active) setResearchers(list);
        },
        () => {
          if (active) setResearchers([]);
        }
      );
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [meta, piSearch]);

  async function handlePreviewExcel() {
    if (!excelFile) return;
    setBusy(true);
    setError("");
    setNotice("");
    setCommitResult(null);
    try {
      const result = await previewHistoricalExcel(excelFile);
      setPreview(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Không thể kiểm tra tệp Excel."));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleCommitExcel() {
    if (!excelFile) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await commitHistoricalExcel(excelFile, mode);
      setCommitResult(result);
      setExcelFile(null);
      setPreview(null);
      if (excelInputRef.current) excelInputRef.current.value = "";
      setNotice(tf("Đã nhập thành công {count} đề tài các năm trước.", { count: result.importedCount }));
      await loadMeta();
    } catch (cause) {
      const maybeBody = (cause as { body?: { rows?: HistoricalExcelPreviewResponse["rows"] } })?.body;
      if (Array.isArray(maybeBody?.rows) && excelFile) {
        const rows = maybeBody.rows;
        setPreview((prev) => ({
          fileName: prev?.fileName ?? excelFile.name,
          totalRows: prev?.totalRows ?? rows.length,
          validCount: prev?.validCount ?? 0,
          errorCount: rows.length,
          rows
        }));
      }
      setError(cause instanceof Error ? cause.message : t("Không thể nhập danh sách đề tài."));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSingle() {
    setBusy(true);
    setError("");
    setNotice("");
    setCreatedId(null);
    try {
      const payload: Record<string, unknown> = {
        code: code.trim(),
        title: title.trim(),
        historicalYear: Number(historicalYear),
        hostOrganizationUnitId,
        status,
        piUserId: piUserId || undefined,
        piName: piName.trim() || undefined,
        members: members
          .filter((item) => item.name.trim() || item.userId)
          .map((item) => ({
            userId: item.userId || undefined,
            name: item.name.trim(),
            participationRole: item.participationRole
          })),
        proposalTypeCode: proposalTypeCode || undefined,
        researchFieldCode: researchFieldCode || undefined,
        proposalNatureCode: proposalNatureCode || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        approvalDecisionNumber: approvalDecisionNumber.trim() || undefined,
        acceptanceResult: acceptanceResult.trim() || undefined,
        summary: summary.trim() || undefined,
        objectives: objectives.trim() || undefined,
        archiveNote: archiveNote.trim() || undefined,
        approvedBudget: approvedBudget.trim() !== "" ? Number(approvedBudget) : undefined,
        disbursedAmount: disbursedAmount.trim() !== "" ? Number(disbursedAmount) : undefined,
        settledAmount: settledAmount.trim() !== "" ? Number(settledAmount) : undefined
      };
      const result = await createHistoricalProject(payload);
      let archiveNotice = "";
      if (archiveFile) {
        try {
          const project = await getProject(result.project.id);
          await uploadProjectFile(project, archiveFile, "HISTORICAL_ARCHIVE", archiveNote.trim().slice(0, 500) || undefined);
          archiveNotice = ` ${t("Đã đính kèm tệp hồ sơ lưu trữ.")}`;
        } catch (uploadCause) {
          setError(`${t("Đề tài đã lưu nhưng chưa tải được tệp đính kèm:")} ${uploadCause instanceof Error ? uploadCause.message : ""}`);
        }
      }
      setCreatedId(result.project.id);
      setNotice(`${tf("Đã lưu đề tài \"{title}\".", { title: result.project.title })}${archiveNotice}`);
      setCode("");
      setTitle("");
      setStatus("closed");
      setProposalTypeCode("");
      setResearchFieldCode("");
      setProposalNatureCode("");
      setStartDate("");
      setEndDate("");
      setApprovalDecisionNumber("");
      setAcceptanceResult("");
      setPiSearch("");
      setPiUserId("");
      setPiName("");
      setMembers([]);
      setApprovedBudget("");
      setDisbursedAmount("");
      setSettledAmount("");
      setSummary("");
      setObjectives("");
      setArchiveNote("");
      setArchiveFile(null);
      if (archiveInputRef.current) archiveInputRef.current.value = "";
      await loadMeta();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Không thể lưu đề tài các năm trước."));
    } finally {
      setBusy(false);
    }
  }

  if (metaError) {
    return (
      <SectionCard title="Không có quyền truy cập" subtitle="Chức năng nhập đề tài các năm trước">
        <p role="alert" className="form-error">{metaError}</p>
        <div className="button-row">
          <Link className="button" href="/projects">{t("Quay lại danh sách đề tài")}</Link>
        </div>
      </SectionCard>
    );
  }

  if (!meta) {
    return <p>{t("Đang tải cấu hình nhập đề tài…")}</p>;
  }

  return (
    <div className="form-section-inline">
      <div className="button-row">
        <button
          type="button"
          className={tab === "excel" ? "button primary" : "button"}
          onClick={() => setTab("excel")}
        >
          {t("Nhập hàng loạt từ tệp Excel (.xlsx)")}
        </button>
        <button
          type="button"
          className={tab === "single" ? "button primary" : "button"}
          onClick={() => setTab("single")}
        >
          {t("Nhập từng đề tài lẻ")}
        </button>
        <Link className="button" href="/projects">{t("Về danh sách đề tài")}</Link>
      </div>

      {notice ? <p role="status" className="state-message success">{notice}</p> : null}
      {error ? <p role="alert" className="form-error">{error}</p> : null}
      {createdId ? (
        <p><Link className="button primary" href={`/projects/${createdId}`}>{t("Mở đề tài vừa nhập")}</Link></p>
      ) : null}

      {tab === "excel" ? (
        <SectionCard
          title="Nhập hàng loạt từ tệp Excel (.xlsx)"
          subtitle="Tải tệp mẫu, kiểm tra dữ liệu từng dòng trước khi xác nhận lưu vào hệ thống"
        >
          <div className="button-row">
            <a className="button" href={historicalExcelTemplateUrl()} download="mau-nhap-de-tai-cac-nam-truoc.xlsx">
              {t("Tải tệp mẫu Excel (.xlsx)")}
            </a>
          </div>
          <div className="form-grid two">
            <label className="field">
              <span>{t("Chọn tệp Excel (.xlsx)")}</span>
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx"
                disabled={busy}
                onChange={(event) => {
                  const picked = event.target.files?.[0] ?? null;
                  setExcelFile(picked);
                  setPreview(null);
                  setCommitResult(null);
                  setError("");
                }}
              />
            </label>
            <label className="field">
              <span>{t("Chế độ xử lý khi có dòng lỗi")}</span>
              <select value={mode} disabled={busy} onChange={(event) => setMode(event.target.value as "all_or_nothing" | "skip_errors")}>
                <option value="all_or_nothing">{t("Chỉ nhập khi tất cả dòng đều hợp lệ")}</option>
                <option value="skip_errors">{t("Bỏ qua dòng lỗi, nhập các dòng hợp lệ")}</option>
              </select>
            </label>
          </div>
          <div className="button-row">
            <button type="button" className="button" disabled={busy || !excelFile} onClick={() => void handlePreviewExcel()}>
              {t("Kiểm tra dữ liệu")}
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy || !excelFile || !preview || preview.validCount === 0 || (mode === "all_or_nothing" && preview.errorCount > 0)}
              onClick={() => void handleCommitExcel()}
            >
              {t("Xác nhận nhập lên hệ thống")}
            </button>
          </div>

          {preview ? (
            <div className="form-section-inline">
              <p>
                {tf("Kết quả kiểm tra {file}: Tổng {total} dòng · Hợp lệ: {valid} · Có lỗi: {errors}", {
                  file: preview.fileName,
                  total: preview.totalRows,
                  valid: preview.validCount,
                  errors: preview.errorCount
                })}
              </p>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t("Dòng")}</th>
                      <th>{t("Mã đề tài")}</th>
                      <th>{t("Tên đề tài")}</th>
                      <th>{t("Năm")}</th>
                      <th>{t("Đơn vị")}</th>
                      <th>{t("Chủ nhiệm")}</th>
                      <th>{t("Trạng thái")}</th>
                      <th>{t("Kết quả kiểm tra")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((row) => (
                      <tr key={row.rowNumber}>
                        <td>{row.rowNumber}</td>
                        <td>{row.parsed.code || "—"}</td>
                        <td>{row.parsed.title || "—"}</td>
                        <td>{row.parsed.historicalYear ?? "—"}</td>
                        <td>{row.parsed.hostOrganizationUnitName || row.parsed.hostOrganizationUnitCode || "—"}</td>
                        <td>{row.parsed.piName || row.parsed.piUsername || "—"}</td>
                        <td>{t(projectStatusLabel(row.parsed.status))}</td>
                        <td>
                          {row.status === "valid"
                            ? t("Hợp lệ")
                            : row.errors.join("; ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {commitResult ? (
            <div className="form-section-inline">
              <p>
                {tf("Mã lô nhập: {batch} · Đã nhập: {imported} · Bỏ qua: {skipped}", {
                  batch: commitResult.importBatchId,
                  imported: commitResult.importedCount,
                  skipped: commitResult.skippedCount
                })}
              </p>
              <ul>
                {commitResult.projects.map((item) => (
                  <li key={item.id}>
                    <Link href={`/projects/${item.id}`}>{item.code ?? item.id} — {item.title}</Link> ({item.historicalYear})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </SectionCard>
      ) : (
        <SectionCard title="Nhập từng đề tài các năm trước" subtitle="Điền thông tin đề tài lưu trữ và đính kèm hồ sơ gốc nếu có">
          <div className="form-grid two">
            <label className="field">
              <span>{t("Mã đề tài (*)")}</span>
              <input value={code} maxLength={60} onChange={(event) => setCode(event.target.value)} placeholder="VD: DT-2022-015" />
            </label>
            <label className="field">
              <span>{t("Năm thực hiện (*)")}</span>
              <input type="number" min={meta.minYear} max={meta.currentYear} value={historicalYear} onChange={(event) => setHistoricalYear(event.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>{t("Tên đề tài (*)")}</span>
            <input value={title} maxLength={500} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <div className="form-grid two">
            <label className="field">
              <span>{t("Đơn vị chủ trì (*)")}</span>
              <select value={hostOrganizationUnitId} onChange={(event) => setHostOrganizationUnitId(event.target.value)}>
                {meta.organizationUnits.map((unit) => (
                  <option key={unit.id} value={unit.id}>{unit.name} ({unit.code})</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("Trạng thái đề tài")}</span>
              <select value={status} onChange={(event) => setStatus(event.target.value)}>
                {meta.allowedStatuses.map((item) => (
                  <option key={item.value} value={item.value}>{t(item.label)}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("Cấp / loại đề tài")}</span>
              <select value={proposalTypeCode} onChange={(event) => setProposalTypeCode(event.target.value)}>
                <option value="">{t("Chưa phân loại")}</option>
                {meta.catalogs.proposalTypes.map((item) => (
                  <option key={item.code} value={item.code}>{item.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("Lĩnh vực nghiên cứu")}</span>
              <select value={researchFieldCode} onChange={(event) => setResearchFieldCode(event.target.value)}>
                <option value="">{t("Chưa phân loại")}</option>
                {meta.catalogs.researchFields.map((item) => (
                  <option key={item.code} value={item.code}>{item.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("Tính chất đề tài")}</span>
              <select value={proposalNatureCode} onChange={(event) => setProposalNatureCode(event.target.value)}>
                <option value="">{t("Chưa phân loại")}</option>
                {meta.catalogs.proposalNatures.map((item) => (
                  <option key={item.code} value={item.code}>{item.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("Số quyết định giao / nghiệm thu")}</span>
              <input value={approvalDecisionNumber} maxLength={120} onChange={(event) => setApprovalDecisionNumber(event.target.value)} />
            </label>
            <label className="field">
              <span>{t("Ngày bắt đầu")}</span>
              <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
            </label>
            <label className="field">
              <span>{t("Ngày kết thúc")}</span>
              <input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
            </label>
          </div>

          <h3>{t("Chủ nhiệm và thành viên đề tài")}</h3>
          <div className="form-grid two">
            <label className="field">
              <span>{t("Tìm tài khoản Chủ nhiệm trong hệ thống")}</span>
              <input value={piSearch} onChange={(event) => setPiSearch(event.target.value)} placeholder={t("Nhập tên hoặc username để lọc")} />
            </label>
            <label className="field">
              <span>{t("Chọn tài khoản Chủ nhiệm (nếu có)")}</span>
              <select
                value={piUserId}
                onChange={(event) => {
                  const selectedId = event.target.value;
                  setPiUserId(selectedId);
                  const found = researcherOptions.find((item) => item.id === selectedId);
                  if (found) {
                    setSelectedUsers((prev) => ({ ...prev, [found.id]: found }));
                    if (!piName.trim()) setPiName(found.displayName);
                  }
                }}
              >
                <option value="">{t("Không liên kết tài khoản (nhập tên tự do)")}</option>
                {researcherOptions.map((user) => (
                  <option key={user.id} value={user.id}>{user.displayName} ({user.username})</option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            <span>{t("Họ tên Chủ nhiệm đề tài (*)")}</span>
            <input value={piName} maxLength={200} onChange={(event) => setPiName(event.target.value)} placeholder={t("Bắt buộc nếu không chọn tài khoản")} />
          </label>

          <div className="form-section-inline">
            <div className="button-row">
              <button
                type="button"
                className="button"
                onClick={() => setMembers((prev) => [...prev, { userId: "", name: "", participationRole: "TOPIC_MEMBER" }])}
              >
                {t("Thêm thành viên")}
              </button>
            </div>
            {members.map((member, index) => (
              <div className="form-grid two" key={index}>
                <label className="field">
                  <span>{t("Họ tên thành viên")}</span>
                  <input
                    value={member.name}
                    maxLength={200}
                    onChange={(event) =>
                      setMembers((prev) => prev.map((row, idx) => (idx === index ? { ...row, name: event.target.value } : row)))
                    }
                  />
                </label>
                <label className="field">
                  <span>{t("Tài khoản (tuỳ chọn) & Vai trò")}</span>
                  <div className="button-row">
                    <select
                      value={member.userId}
                      onChange={(event) => {
                        const selectedId = event.target.value;
                        const found = researcherOptions.find((item) => item.id === selectedId);
                        if (found) {
                          setSelectedUsers((prev) => ({ ...prev, [found.id]: found }));
                        }
                        setMembers((prev) =>
                          prev.map((row, idx) =>
                            idx === index ? { ...row, userId: selectedId, name: row.name || found?.displayName || "" } : row
                          )
                        );
                      }}
                    >
                      <option value="">{t("Không gắn tài khoản")}</option>
                      {researcherOptions.map((user) => (
                        <option key={user.id} value={user.id}>{user.displayName} ({user.username})</option>
                      ))}
                    </select>
                    <select
                      value={member.participationRole}
                      onChange={(event) =>
                        setMembers((prev) =>
                          prev.map((row, idx) =>
                            idx === index ? { ...row, participationRole: event.target.value as "TOPIC_MEMBER" | "TOPIC_SECRETARY" } : row
                          )
                        )
                      }
                    >
                      <option value="TOPIC_MEMBER">{t("Thành viên")}</option>
                      <option value="TOPIC_SECRETARY">{t("Thư ký")}</option>
                    </select>
                    <button
                      type="button"
                      className="button danger"
                      onClick={() => setMembers((prev) => prev.filter((_, idx) => idx !== index))}
                    >
                      {t("Xoá")}
                    </button>
                  </div>
                </label>
              </div>
            ))}
          </div>

          <h3>{t("Kinh phí và nội dung lưu trữ")}</h3>
          <div className="form-grid two">
            <label className="field">
              <span>{t("Kinh phí được duyệt (đồng)")}</span>
              <input type="number" min={0} step={1} value={approvedBudget} onChange={(event) => setApprovedBudget(event.target.value)} />
            </label>
            <label className="field">
              <span>{t("Đã giải ngân (đồng)")}</span>
              <input type="number" min={0} step={1} value={disbursedAmount} onChange={(event) => setDisbursedAmount(event.target.value)} />
            </label>
            <label className="field">
              <span>{t("Đã quyết toán (đồng)")}</span>
              <input type="number" min={0} step={1} value={settledAmount} onChange={(event) => setSettledAmount(event.target.value)} />
            </label>
            <label className="field">
              <span>{t("Kết quả nghiệm thu (nếu có)")}</span>
              <input value={acceptanceResult} maxLength={200} onChange={(event) => setAcceptanceResult(event.target.value)} placeholder="VD: Xuất sắc / Đạt" />
            </label>
          </div>
          <label className="field">
            <span>{t("Tóm tắt đề tài")}</span>
            <textarea value={summary} maxLength={5000} onChange={(event) => setSummary(event.target.value)} />
          </label>
          <label className="field">
            <span>{t("Mục tiêu nghiên cứu")}</span>
            <textarea value={objectives} maxLength={5000} onChange={(event) => setObjectives(event.target.value)} />
          </label>
          <div className="form-grid two">
            <label className="field">
              <span>{t("Ghi chú lưu trữ")}</span>
              <input value={archiveNote} maxLength={2000} onChange={(event) => setArchiveNote(event.target.value)} />
            </label>
            <label className="field">
              <span>{t("Đính kèm tệp hồ sơ lưu trữ gốc (tuỳ chọn)")}</span>
              <input
                ref={archiveInputRef}
                type="file"
                accept=".pdf,.doc,.docx,.xls,.xlsx"
                disabled={busy}
                onChange={(event) => setArchiveFile(event.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          <div className="button-row">
            <button
              type="button"
              className="button primary"
              disabled={busy || !code.trim() || title.trim().length < 5 || !historicalYear || !hostOrganizationUnitId || (!piUserId && !piName.trim())}
              onClick={() => void handleCreateSingle()}
            >
              {t("Lưu đề tài các năm trước")}
            </button>
          </div>
        </SectionCard>
      )}

      <SectionCard title="Đề tài các năm trước nhập gần đây" subtitle="Các đề tài lịch sử thuộc phạm vi đơn vị bạn quản lý">
        {meta.recentProjects.length === 0 ? (
          <p>{t("Chưa có đề tài các năm trước nào được nhập.")}</p>
        ) : (
          <div className="project-list">
            {meta.recentProjects.map((item) => (
              <article className="list-card" key={item.id}>
                <h3><Link href={`/projects/${item.id}`}>{item.code ? `${item.code} · ` : ""}{item.title}</Link></h3>
                <p>
                  {tf("Năm {year}", { year: item.historicalYear ?? "—" })} · {t(projectStatusLabel(item.status))} · {item.hostOrganizationUnit?.name ?? ""}
                </p>
                <Link className="button" href={`/projects/${item.id}`}>{t("Mở đề tài")}</Link>
              </article>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
