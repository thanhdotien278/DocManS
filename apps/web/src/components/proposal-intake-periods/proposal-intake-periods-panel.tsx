"use client";

import { Dialog } from "@/components/ui/dialog";
import { useEffect, useMemo, useState } from "react";
import { CalendarClock, Edit3, FileText, Lock, Paperclip, Plus, Save, Search, Trash2, Unlock, Upload, UserRound, X } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useI18n } from "@/lib/i18n";
import { formatIntakeDate as formatDate, toIntakeDateInput as toDateInput, intakeDateToIso } from "@/lib/intake-dates";
import {
  closeProposalIntakePeriod,
  intakeTemplateUrl,
  loadIntakeOfficerCandidates,
  loadIntakeOptions,
  type IntakeOptions,
  createProposalIntakePeriod,
  loadProposalIntakePeriods,
  openProposalIntakePeriod,
  updateProposalIntakePeriod,
  type ProposalIntakePeriod,
  type RequiredPackageItem
} from "@/lib/proposal-intake-periods-api";

type LoadState = "loading" | "ready" | "error";

type TemplateItem = RequiredPackageItem & { file?: File };
const defaultPackage: TemplateItem[] = [
  { code: "template-1", label: "", description: "", allowedMimeTypes: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], maxSizeMb: null }
];

const emptyForm = {
  code: "",
  title: "",
  description: "",
  startsAt: "",
  endsAt: "",
  applicableOrganizationUnitId: "",
  applicableOrganizationUnitIds: [] as string[],
  responsibleOfficerUserId: "",
  requiredPackage: defaultPackage
};

export function ProposalIntakePeriodsPanel() {
  const { t, tf } = useI18n();
  const [showCreate, setShowCreate] = useState(false);
  const [options, setOptions] = useState<IntakeOptions>({ canCreate: false, organizationUnits: [] });
  const [state, setState] = useState<LoadState>("loading");
  const [periods, setPeriods] = useState<ProposalIntakePeriod[]>([]);
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [editingId, setEditingId] = useState("");
  const [unitScoped, setUnitScoped] = useState(false);
  const [unitQuery, setUnitQuery] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [listError, setListError] = useState("");
  const [fileInputVersion, setFileInputVersion] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [officerCandidates, setOfficerCandidates] = useState<Array<{ id: string; displayName: string }>>([]);

  async function refresh() {
    setState("loading");
    try {
      const [periods, available] = await Promise.all([loadProposalIntakePeriods(), loadIntakeOptions()]);
      setPeriods(periods); setOptions(available);
      if (available.canChooseOfficer) setOfficerCandidates(await loadIntakeOfficerCandidates().catch(() => []));
      setState("ready");
    } catch {
      setState("error");
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const filteredPeriods = useMemo(() => {
    const normalizedKeyword = keyword.trim().toLowerCase();
    return periods.filter((period) => {
      const matchesKeyword =
        !normalizedKeyword ||
        period.code.toLowerCase().includes(normalizedKeyword) ||
        period.title.toLowerCase().includes(normalizedKeyword);
      const matchesStatus = !statusFilter || period.status === statusFilter;
      return matchesKeyword && matchesStatus;
    });
  }, [keyword, periods, statusFilter]);

  function updateTemplate(index: number, changes: Partial<TemplateItem>) {
    setForm((current) => ({ ...current, requiredPackage: current.requiredPackage.map((item, i) => i === index ? { ...item, ...changes } : item) }));
  }

  function startEdit(period: ProposalIntakePeriod) {
    setFileInputVersion((value) => value + 1);
    setEditingId(period.id);
    setUnitQuery("");
    setUnitScoped(period.applicableOrganizationUnitIds.length > 0);
    setForm({
      code: period.code,
      title: period.title,
      description: period.description,
      startsAt: toDateInput(period.startsAt),
      endsAt: toDateInput(period.endsAt),
      applicableOrganizationUnitId: period.applicableOrganizationUnitId,
      applicableOrganizationUnitIds: period.applicableOrganizationUnitIds,
      responsibleOfficerUserId: period.responsibleOfficer?.userId ?? "",
      requiredPackage: period.requiredPackage.length ? period.requiredPackage : defaultPackage
    });
    setMessage("");
    setFormError("");
  }

  function resetForm() {
    setFileInputVersion((value) => value + 1);
    setEditingId("");
    setUnitQuery("");
    setUnitScoped(false);
    setForm(emptyForm);
    setFormError("");
  }

  function closeForm() {
    setShowCreate(false);
    resetForm();
  }

  const editingPeriod = periods.find((period) => period.id === editingId);
  // Đơn vị đã chọn nhưng nay ngừng hoạt động vẫn phải hiện để bỏ chọn được.
  const unitChoices = [...options.organizationUnits, ...form.applicableOrganizationUnitIds.filter((id) => !options.organizationUnits.some((unit) => unit.id === id)).map((id) => ({ id, name: id }))];
  const shownUnits = unitChoices.filter((unit) => unit.name.toLocaleLowerCase("vi").includes(unitQuery.trim().toLocaleLowerCase("vi")));

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setListError("");
    setFormError("");

    if (!form.code || !form.title || !form.startsAt || !form.endsAt || form.requiredPackage.some((item) => !item.file && !item.templateFileId && !item.label)) {
      setFormError(t("Vui lòng nhập mã, tên, ngày tiếp nhận và chọn tệp mẫu."));
      return;
    }
    if (unitScoped && !form.applicableOrganizationUnitIds.length) {
      setFormError(t("Chọn ít nhất một đơn vị hoặc chuyển sang Toàn Học viện."));
      return;
    }
    if (options.canChooseOfficer && !form.responsibleOfficerUserId) {
      setFormError(t("Vui lòng chọn chuyên viên phụ trách."));
      return;
    }

    const files: File[] = [];
    const requiredPackage = form.requiredPackage.map(({ file, ...item }) => {
      const uploadIndex = file ? files.push(file) - 1 : undefined;
      return { ...item, fileName: file?.name || item.fileName, label: (file?.name || item.fileName || item.label).slice(0, 160), uploadIndex };
    });
    const { responsibleOfficerUserId, ...fields } = form;
    const input = { ...fields, ...(options.canChooseOfficer ? { responsibleOfficerUserId: responsibleOfficerUserId || null } : {}) };
    setIsSubmitting(true);
    try {
      if (editingId) {
        await updateProposalIntakePeriod(editingId, { ...input, requiredPackage, applicableOrganizationUnitId: undefined, startsAt: intakeDateToIso(form.startsAt), endsAt: intakeDateToIso(form.endsAt, true), contextVersion: periods.find((p) => p.id === editingId)?.contextVersion }, files);
        setMessage(t("Đã cập nhật đợt tiếp nhận."));
      } else {
        await createProposalIntakePeriod({ ...input, requiredPackage, applicableOrganizationUnitId: undefined, startsAt: intakeDateToIso(form.startsAt), endsAt: intakeDateToIso(form.endsAt, true) }, files);
        setMessage(t("Đã tạo đợt tiếp nhận."));
      }
      setShowCreate(false);
      resetForm();
      await refresh();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể lưu đợt tiếp nhận."));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleStatusAction(period: ProposalIntakePeriod, action: "open" | "close") {
    if (action === "open" && !period.responsibleOfficer && options.canChooseOfficer) {
      setListError(t("Cần chọn chuyên viên phụ trách trước khi mở đợt."));
      return;
    }
    const openPrompt = !period.responsibleOfficer && !options.canChooseOfficer
      ? t("Đợt chưa có chuyên viên phụ trách. Khi mở, bạn sẽ trở thành chuyên viên phụ trách của đợt này. Tiếp tục?")
      : t("Mở đợt tiếp nhận?");
    const scope = period.applicableOrganizationUnitIds?.map((id) => options.organizationUnits.find((u) => u.id === id)?.name ?? id).join(", ") || t("Toàn Học viện");
    const summary = `\n\n${tf("Thời gian nhận: {range}", { range: `${formatDate(period.startsAt)} - ${formatDate(period.endsAt)}` })}\n${tf("Phạm vi: {scope}", { scope })}\n${tf("Chuyên viên phụ trách: {name}", { name: period.responsibleOfficer?.displayName || t("Chưa chọn") })}\n${t("Tệp bắt buộc:")}\n${period.requiredPackage.map((item, index) => `  ${index + 1}. ${item.fileName || item.label}`).join("\n")}`;
    if (isSubmitting || !window.confirm(action === "close" ? t("Đóng đợt tiếp nhận? Các hồ sơ đã nộp vẫn tiếp tục được xử lý.") : `${openPrompt}${summary}`)) return;
    setIsSubmitting(true);
    setMessage("");
    setListError("");
    try {
      const result = action === "open" ? await openProposalIntakePeriod(period.id, period.contextVersion) : await closeProposalIntakePeriod(period.id, period.contextVersion);
      setPeriods((current) => current.map((item) => (item.id === period.id ? result.intakePeriod : item)));
      setMessage(action === "open" ? t("Đã mở đợt tiếp nhận.") : t("Đã đóng đợt tiếp nhận."));
    } catch (error) {
      setListError(error instanceof Error ? error.message : t("Không thể cập nhật trạng thái."));
    } finally { setIsSubmitting(false); }
  }

  return (
    <div className="grid">
      <SectionCard action={<button className="button primary" type="button" disabled={!options.canCreate} onClick={() => { setMessage(""); resetForm(); setShowCreate(true); }}>{t("Tạo đợt tiếp nhận")}</button>} title={t("Danh sách đợt tiếp nhận")} subtitle={t("Tìm, lọc và điều phối trạng thái nhận hồ sơ")}>
        <div className="filter-bar">
          <label className="filter-field">
            <span>{t("Từ khóa")}</span>
            <span className="field-input plain">
              <Search size={16} aria-hidden="true" />
              <input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder={t("Mã hoặc tên đợt")} />
            </span>
          </label>
          <label className="filter-field">
            <span>{t("Trạng thái")}</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">{t("Tất cả")}</option>
              <option value="draft">{t("Nháp")}</option>
              <option value="open">{t("Đang mở")}</option>
              <option value="closed">{t("Đã đóng")}</option>
              <option value="expired">{t("Quá hạn")}</option>
            </select>
          </label>
        </div>

        {message ? <p className="state-message success" role="status">{message}</p> : null}
        {listError ? <p className="state-message error" role="alert">{listError}</p> : null}
        {state === "loading" ? <p className="state-message">{t("Đang tải đợt tiếp nhận...")}</p> : null}
        {state === "error" ? <p className="state-message error">{t("Không thể tải danh sách đợt tiếp nhận.")}</p> : null}
        {state === "ready" && filteredPeriods.length === 0 ? (
          <EmptyState title={t("Chưa có đợt tiếp nhận phù hợp")} message={t("Tạo đợt mới hoặc đổi điều kiện lọc để tiếp tục.")} />
        ) : null}
        {state === "ready" && filteredPeriods.length > 0 ? (
          <>
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách đợt tiếp nhận")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Đợt tiếp nhận")}</th>
                    <th>{t("Hiệu lực")}</th>
                    <th>{t("Phạm vi")}</th>
                    <th>{t("Tệp bắt buộc")}</th>
                    <th>{t("CV phụ trách")}</th>
                    <th>{t("Trạng thái")}</th>
                    <th>{t("Thao tác")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPeriods.map((period) => (
                    <tr key={period.id}>
                      <td>
                        <span className="record-title">{period.title}</span>
                        <span className="record-meta">{period.code}</span>
                      </td>
                      <td>
                        {formatDate(period.startsAt)} - {formatDate(period.endsAt)}
                      </td>
                      <td>{period.applicableOrganizationUnitIds?.map((id) => options.organizationUnits.find((u) => u.id === id)?.name ?? id).join(", ") || t("Toàn Học viện")}</td>
                      <td>{period.requiredPackage.map((item, index) => <span key={item.code}>{index > 0 ? ", " : ""}{item.templateFileId ? <a href={intakeTemplateUrl(period.id, item.templateFileId)} title={item.description}>{item.fileName || item.label}</a> : item.label}</span>)}</td>
                      <td>{period.responsibleOfficer?.displayName || t("Chưa chọn")}</td>
                      <td>
                        <StatusBadge status={period.status} />
                      </td>
                      <td>
                        <div className="button-row compact-actions">
                          <button className="button" type="button" disabled={isSubmitting || !period.capabilities?.canEdit} onClick={() => startEdit(period)}>
                            <Edit3 size={16} aria-hidden="true" />
                            {t("Sửa")}
                          </button>
                          {period.capabilities?.canClose ? (
                            <button className="button danger" type="button" disabled={isSubmitting || !period.capabilities?.canClose} onClick={() => void handleStatusAction(period, "close")}>
                              <Lock size={16} aria-hidden="true" />
                              {t("Đóng")}
                            </button>
                          ) : (
                            <button className="button" type="button" disabled={isSubmitting || !period.capabilities?.canOpen} onClick={() => void handleStatusAction(period, "open")}>
                              <Unlock size={16} aria-hidden="true" />
                              {t("Mở")}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-list">
              {filteredPeriods.map((period) => (
                <article className="list-card" key={period.id}>
                  <div className="list-card-header">
                    <div>
                      <span className="record-title">{period.title}</span>
                      <span className="record-meta">{period.code}</span>
                    </div>
                    <StatusBadge status={period.status} />
                  </div>
                  <span className="record-meta">
                    {formatDate(period.startsAt)} - {formatDate(period.endsAt)}
                  </span>
                  <span className="record-meta">{tf("CV phụ trách: {name}", { name: period.responsibleOfficer?.displayName || t("Chưa chọn") })}</span>
                  <span className="record-meta">{period.requiredPackage.map((item, index) => <span key={item.code}>{index > 0 ? ", " : ""}{item.templateFileId ? <a href={intakeTemplateUrl(period.id, item.templateFileId)} title={item.description}>{item.fileName || item.label}</a> : item.label}</span>)}</span>
                  <div className="button-row">
                    <button className="button" type="button" disabled={isSubmitting || !period.capabilities?.canEdit} onClick={() => startEdit(period)}>
                      <Edit3 size={16} aria-hidden="true" />
                      {t("Sửa")}
                    </button>
                    <button
                      className={period.capabilities?.canClose ? "button danger" : "button"}
                      type="button"
                      disabled={isSubmitting || !(period.capabilities?.canClose || period.capabilities?.canOpen)}
                      onClick={() => void handleStatusAction(period, period.capabilities?.canClose ? "close" : "open")}
                    >
                      {period.capabilities?.canClose ? <Lock size={16} aria-hidden="true" /> : <Unlock size={16} aria-hidden="true" />}
                      {period.capabilities?.canClose ? t("Đóng") : t("Mở")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : null}
      </SectionCard>

      {showCreate || editingId ? <Dialog className="form-dialog intake-dialog" label={editingId ? t("Cập nhật đợt tiếp nhận") : t("Tạo đợt tiếp nhận")} onClose={closeForm}>
      <SectionCard action={<div className="intake-head-actions">{editingPeriod ? <StatusBadge status={editingPeriod.status} /> : null}<button className="button icon-button" type="button" aria-label={t("Đóng")} onClick={closeForm}><X size={18} aria-hidden="true" /></button></div>}
        title={editingId ? t("Cập nhật đợt tiếp nhận") : t("Tạo đợt tiếp nhận")}
        subtitle={t("Thiết lập thời gian, phạm vi áp dụng và danh sách tệp bắt buộc")}
      >
        <form className="admin-form" onSubmit={(event) => void handleSubmit(event)}>
          <fieldset className="intake-fields" disabled={!options.canCreate || isSubmitting}>
          <section className="intake-group">
            <h3><FileText size={18} aria-hidden="true" />{t("Thông tin đợt")}</h3>
            <div className="intake-code-title">
              <label className="field">
                <span>{t("Mã đợt")}</span>
                <input value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} placeholder="INTAKE-2026" />
              </label>
              <label className="field">
                <span>{t("Tên đợt")}</span>
                <input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
              </label>
            </div>
            <label className="field">
              <span>{t("Mô tả")}</span>
              <textarea rows={3} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            </label>
          </section>
          <section className="intake-group">
            <h3><CalendarClock size={18} aria-hidden="true" />{t("Thời gian và phạm vi")}</h3>
            <div className="form-grid two">
              <label className="field">
                <span>{t("Ngày bắt đầu")}</span>
                <input type="date" lang="vi" required value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} />
              </label>
              <label className="field">
                <span>{t("Ngày kết thúc")}</span>
                <input type="date" lang="vi" required min={form.startsAt} value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} />
              </label>
            </div>
            <fieldset className="intake-scope">
              <legend>{t("Phạm vi đơn vị áp dụng")}</legend>
              <div className="intake-choices">
                <label><input type="radio" name="intake-scope" checked={!unitScoped} onChange={() => { setUnitScoped(false); setForm({ ...form, applicableOrganizationUnitIds: [] }); }} />{t("Toàn Học viện")}</label>
                <label><input type="radio" name="intake-scope" checked={unitScoped} onChange={() => setUnitScoped(true)} />{t("Chọn đơn vị")}</label>
              </div>
              {unitScoped ? <>
              <div className="field intake-unit-search">
                <span className="field-input plain">
                  <Search size={16} aria-hidden="true" />
                  <input type="search" aria-label={t("Tìm đơn vị")} placeholder={t("Tìm đơn vị")} value={unitQuery} onChange={(event) => setUnitQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
                </span>
                <small className="field-hint" role="status">{tf("Đã chọn {n} đơn vị", { n: form.applicableOrganizationUnitIds.length })}{shownUnits.length ? "" : ` · ${t("Không tìm thấy đơn vị")}`}</small>
              </div>
              <div className="intake-units" role="group" aria-label={t("Đơn vị áp dụng")}>
                {shownUnits.map((unit) => <label key={unit.id}><input type="checkbox" checked={form.applicableOrganizationUnitIds.includes(unit.id)} onChange={(event) => setForm({ ...form, applicableOrganizationUnitIds: event.target.checked ? [...form.applicableOrganizationUnitIds, unit.id] : form.applicableOrganizationUnitIds.filter((id) => id !== unit.id) })} />{unit.name}</label>)}
              </div>
              </> : null}
            </fieldset>
          </section>
          {options.canChooseOfficer ? (
            <section className="intake-group">
              <h3><UserRound size={18} aria-hidden="true" />{t("Người phụ trách")}</h3>
              <label className="field">
                <span>{t("Chuyên viên phụ trách")}</span>
                <select value={form.responsibleOfficerUserId} onChange={(event) => setForm({ ...form, responsibleOfficerUserId: event.target.value })}>
                  {!form.responsibleOfficerUserId ? <option value="" disabled hidden>{t("Chọn chuyên viên phụ trách")}</option> : null}
                  {form.responsibleOfficerUserId && !officerCandidates.some((user) => user.id === form.responsibleOfficerUserId) ? <option value={form.responsibleOfficerUserId}>{editingPeriod?.responsibleOfficer?.displayName || form.responsibleOfficerUserId}</option> : null}
                  {officerCandidates.map((user) => <option key={user.id} value={user.id}>{user.displayName}</option>)}
                </select>
                <small className="field-hint">{t("Bắt buộc trước khi trưởng phòng mở đợt. Đổi chuyên viên sẽ chuyển các hồ sơ đã nộp đang do chuyên viên cũ phụ trách hoặc chưa có người phụ trách.")}</small>
              </label>
            </section>
          ) : null}
          <section className="intake-group">
            <h3><Paperclip size={18} aria-hidden="true" />{t("Tệp bắt buộc")}<span className="intake-count">{form.requiredPackage.length}</span></h3>
            <ul className="intake-files">
              {form.requiredPackage.map((item, index) => {
                const fileName = item.file?.name || item.fileName || item.label;
                const extension = fileName.match(/\.(pdf|docx)$/i)?.[1].toLowerCase();
                const hasFile = Boolean(item.file || item.templateFileId);
                return (
                  <li key={`${fileInputVersion}-${item.code}`}>
                    <span className={`intake-file-type ${extension ?? ""}`} aria-hidden="true">{extension?.toUpperCase() ?? index + 1}</span>
                    <div className="intake-file-name">
                      <small>{tf("Tệp mẫu số {n}", { n: index + 1 })}</small>
                      {item.file ? <strong>{item.file.name} <em>{t("Tệp mới, chưa lưu")}</em></strong>
                        : item.templateFileId && editingId ? <a href={intakeTemplateUrl(editingId, item.templateFileId)}>{fileName}</a>
                        : <span>{item.label ? `${item.label} — ${t("chưa có tệp mẫu")}` : t("Chưa chọn tệp")}</span>}
                    </div>
                    <div className="intake-file-actions">
                      <label className="button intake-pick">
                        <Upload size={16} aria-hidden="true" />{hasFile ? t("Thay tệp") : t("Chọn tệp")}
                        <input type="file" accept=".docx,.pdf" aria-label={tf("Tệp mẫu số {n}", { n: index + 1 })} required={!item.templateFileId && !item.label} onChange={(event) => updateTemplate(index, { file: event.target.files?.[0] })} />
                      </label>
                      <button className="button icon-button" type="button" aria-label={tf("Bỏ tệp mẫu số {n}", { n: index + 1 })} disabled={form.requiredPackage.length === 1} onClick={() => setForm({ ...form, requiredPackage: form.requiredPackage.filter((_, i) => i !== index) })}><Trash2 size={16} aria-hidden="true" /></button>
                    </div>
                    <label className="field">
                      <span>{t("Miêu tả")}</span>
                      <textarea rows={2} maxLength={500} value={item.description ?? ""} onChange={(event) => updateTemplate(index, { description: event.target.value })} />
                    </label>
                  </li>
                );
              })}
            </ul>
            <button className="button intake-add" type="button" onClick={() => setForm({ ...form, requiredPackage: [...form.requiredPackage, { ...defaultPackage[0], code: `template-${crypto.randomUUID()}` }] })}><Plus size={16} aria-hidden="true" />{t("Thêm tệp mẫu")}</button>
          </section>
          <div className="intake-footer">
            {formError ? <p className="form-error" role="alert">{formError}</p> : null}
            {editingId ? (
              <button className="button" type="button" onClick={resetForm}>
                {t("Hủy sửa")}
              </button>
            ) : null}
            <button className="button primary" type="submit" disabled={isSubmitting}>
              {editingId || isSubmitting ? <Save size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
              {isSubmitting ? t("Đang lưu") : editingId ? t("Lưu thay đổi") : t("Tạo đợt")}
            </button>
          </div>
          </fieldset>
        </form>
      </SectionCard>
      </Dialog> : null}
    </div>
  );
}
