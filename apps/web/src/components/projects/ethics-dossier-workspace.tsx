"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/auth/session-provider";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import {
  ETHICS_FILE_LABELS, ETHICS_SECTION_LABELS, ETHICS_SUBJECT_LABELS, createEthicsDossier, deleteEthicsFile, ethicsCan, ethicsDenial, ethicsDossierStatusLabel,
  getEthicsDossier, projectFileUrl, saveEthicsSection, submitEthicsDossier, uploadEthicsFile,
  type EthicsDossierView, type EthicsSectionKey, type EthicsSections
} from "@/lib/projects-api";

const FILE_PURPOSES = ["ETHICS_APPLICATION", "ETHICS_PROTOCOL", "ETHICS_CONSENT", "ETHICS_DATA_TOOL", "ETHICS_OTHER"];
const TEXT_SECTIONS = ["methods", "riskBenefit"] as const;

function formatDate(value?: string | null) { return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC" }).format(new Date(value)) : ""; }

export function EthicsDossierWorkspace({ projectId }: { projectId: string }) {
  const { account } = useSession();
  const { t, tf } = useI18n();
  const date = (value?: string | null) => formatDate(value) || t("Chưa có");
  const message = (error: unknown) => error instanceof Error ? error.message : t("Không thể hoàn tất thao tác.");
  const [view, setView] = useState<EthicsDossierView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [missing, setMissing] = useState<{ sections: string[]; files: string[] } | null>(null);
  const [drafts, setDraftState] = useState<EthicsSections | null>(null);
  // Cards with unsaved edits; every other card mirrors the latest server view.
  const [dirty, setDirty] = useState<Set<EthicsSectionKey>>(new Set());
  const dossier = view?.dossier ?? null;
  const setNoticeText = (text: string, error = true) => setNotice(text ? { text, error } : null);
  function setDrafts(next: EthicsSections) {
    if (drafts) setDirty((current) => new Set([...current, ...(Object.keys(next) as EthicsSectionKey[]).filter((key) => next[key] !== drafts[key])]));
    setDraftState(next);
  }

  async function refresh() {
    setLoading(true);
    try { setView(await getEthicsDossier(projectId)); }
    catch (error) { setNoticeText(message(error)); setView(null); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [projectId]);
  // Reseed every clean card from each new view so other editors' saves show up; dirty cards keep local edits.
  // Commitment always mirrors the server because any non-PI edit resets it there.
  useEffect(() => {
    if (!dossier) { setDraftState(null); return; }
    setDraftState((current) => {
      const next = structuredClone(dossier.sections);
      if (!current) return next;
      for (const key of dirty) if (key !== "commitment") (next as Record<string, unknown>)[key] = current[key];
      return next;
    });
  }, [view]);

  async function act(task: () => Promise<EthicsDossierView | void>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setNotice(null); setMissing(null);
    try {
      const next = await task();
      // File operations return no dossier view but bump the project version, so re-read it.
      if (next) setView(next); else setView(await getEthicsDossier(projectId));
      return true;
    } catch (error) {
      const body = (error as { body?: { code?: string; missingSections?: string[]; missingFiles?: string[] } }).body;
      if (body?.code === "READINESS_INCOMPLETE") setMissing({ sections: body.missingSections ?? [], files: body.missingFiles ?? [] });
      setNoticeText(body?.code === "CONTEXT_VERSION_MISMATCH" ? t("Hồ sơ vừa được người khác cập nhật. Bấm \"Tải lại\" để xem bản mới (phần bạn đang sửa dở vẫn được giữ) rồi thao tác lại.") : message(error));
      return false;
    } finally { setBusy(false); }
  }

  async function saveSection<K extends EthicsSectionKey>(section: K) {
    if (!view || !drafts) return;
    const value = drafts[section];
    await act(async () => {
      const next = await saveEthicsSection(projectId, section, value, view.contextVersion);
      // The saved card is clean again, so the view effect reseeds it from the server.
      setDirty((current) => { const left = new Set(current); left.delete(section); return left; });
      setNoticeText(tf("Đã lưu {section}.", { section: t(ETHICS_SECTION_LABELS[section]) }), false);
      return next;
    });
  }

  if (loading && !view) return <p>{t("Đang tải hồ sơ đạo đức…")}</p>;
  if (!view) return <div><p role="alert">{notice?.text || t("Không có quyền xem hồ sơ đạo đức.")}</p><button className="button" onClick={() => void refresh()}>{t("Thử lại")}</button></div>;

  const back = (
    <div className="button-row">
      {view.readsProject !== false ? (
        <Link className="button" href={`/projects/${projectId}`}>{t("Quay lại đề tài")}</Link>
      ) : (
        <Link className="button" href={`/projects/${projectId}/irb-council`}>{t("Quay lại hội đồng IRB")}</Link>
      )}
      <button className="button" type="button" disabled={busy} onClick={() => void refresh()}>{t("Tải lại")}</button>
    </div>
  );
  const status = notice ? <p role={notice.error ? "alert" : "status"} className={notice.error ? "form-error" : undefined}>{notice.text}</p> : null;

  if (!dossier) {
    const canCreate = ethicsCan(view, "ethics-dossier.create");
    return <div className="form-section-inline">{status}{back}<SectionCard title="Hồ sơ đạo đức"><p>{t("Đề tài chưa có hồ sơ đạo đức.")}</p><button className="button primary" disabled={busy || !canCreate} onClick={() => void act(() => createEthicsDossier(projectId, view.contextVersion), t("Tạo hồ sơ đạo đức cho đề tài này?"))}>{t("Tạo hồ sơ đạo đức")}</button>{!canCreate ? <p>{ethicsDenial(view, "ethics-dossier.create")}</p> : null}</SectionCard></div>;
  }

  const editable = !dossier.readOnly && !!drafts;
  const isPi = !!account?.id && account.id === dossier.applicant?.id;
  const sections = dossier.sections;
  const saveButton = (section: EthicsSectionKey) => <div className="button-row"><button className="button primary" type="button" disabled={busy} onClick={() => void saveSection(section)}>{t("Lưu mục")}</button></div>;
  const readText = (value: string) => <p>{value.trim() || t("Chưa nhập.")}</p>;
  const sectionList = (keys: string[]) => <ul>{keys.map((key) => <li key={key}>{t(ETHICS_SECTION_LABELS[key] ?? key)}</li>)}</ul>;
  const fileList = (codes: string[]) => <ul>{codes.map((code) => <li key={code}>{t(ETHICS_FILE_LABELS[code] ?? code)}</li>)}</ul>;
  const canSubmit = ethicsCan(view, "ethics-dossier.submit");

  return <div className="form-section-inline">
    {status}
    {back}
    <SectionCard title="Hồ sơ đạo đức" subtitle={tf("Trạng thái: {status} · phiên bản {version}", { status: t(ethicsDossierStatusLabel(dossier.status)), version: dossier.version })}>
      <p>{tf("Chủ nhiệm: {name} · Đơn vị: {unit}", { name: dossier.applicant?.displayName ?? t("Chưa có"), unit: dossier.hostOrganizationUnit?.name ?? t("Chưa có") })}</p>
      {dossier.submittedAt ? <p>{tf("Ngày nộp: {date}", { date: date(dossier.submittedAt) })}{dossier.submittedBy ? tf(" · Người nộp: {name}", { name: dossier.submittedBy.displayName }) : ""}</p> : null}
      {dossier.status === "submitted" ? <div className="button-row"><Link className="button" href={`/projects/${projectId}/irb-council`}>{t("Hội đồng đạo đức (IRB)")}</Link></div> : null}
      {dossier.readOnly && dossier.status === "draft" ? <p>{t("Bạn chỉ được xem hồ sơ này.")} {ethicsDenial(view, "ethics-dossier.edit")}</p> : null}
    </SectionCard>

    <SectionCard title={ETHICS_SECTION_LABELS.subjects}>
      {editable ? <>
        <div className="field" role="group" aria-label={t("Loại đối tượng")}><span>{t("Loại đối tượng")}</span>{Object.entries(ETHICS_SUBJECT_LABELS).map(([code, label]) => <label className="multi-select-option" key={code}><input type="checkbox" checked={drafts.subjects.types.includes(code)} onChange={(event) => setDrafts({ ...drafts, subjects: { ...drafts.subjects, types: event.target.checked ? [...drafts.subjects.types, code] : drafts.subjects.types.filter((item) => item !== code) } })} /> {t(label)}</label>)}</div>
        <div className="form-grid two"><label className="field"><span>{t("Cỡ mẫu (để trống nếu chưa xác định)")}</span><input type="number" min={1} step={1} value={drafts.subjects.sampleSize ?? ""} onChange={(event) => setDrafts({ ...drafts, subjects: { ...drafts.subjects, sampleSize: event.target.value === "" ? null : Number(event.target.value) } })} /></label></div>
        <label className="field"><span>{t("Mô tả đối tượng")}</span><textarea value={drafts.subjects.description} onChange={(event) => setDrafts({ ...drafts, subjects: { ...drafts.subjects, description: event.target.value } })} /></label>
        {saveButton("subjects")}
      </> : <>
        <p>{tf("Loại đối tượng: {types}", { types: sections.subjects.types.map((code) => t(ETHICS_SUBJECT_LABELS[code] ?? code)).join(", ") || t("Chưa chọn") })}</p>
        <p>{tf("Cỡ mẫu: {size}", { size: sections.subjects.sampleSize ?? t("Chưa xác định") })}</p>{readText(sections.subjects.description)}
      </>}
    </SectionCard>

    {TEXT_SECTIONS.map((key) => <SectionCard key={key} title={ETHICS_SECTION_LABELS[key]}>{editable ? <><label className="field"><span>{t("Nội dung")}</span><textarea value={drafts[key]} onChange={(event) => setDrafts({ ...drafts, [key]: event.target.value })} /></label>{saveButton(key)}</> : readText(sections[key])}</SectionCard>)}

    <SectionCard title={ETHICS_SECTION_LABELS.consent}>
      {editable ? <>
        <label className="field"><span>{t("Hình thức")}</span><select value={drafts.consent.mode} onChange={(event) => setDrafts({ ...drafts, consent: { ...drafts.consent, mode: event.target.value as "required" | "waived" } })}><option value="required">{t("Có xin chấp thuận")}</option><option value="waived">{t("Miễn chấp thuận")}</option></select></label>
        <label className="field"><span>{t("Nội dung")}</span><textarea value={drafts.consent.text} onChange={(event) => setDrafts({ ...drafts, consent: { ...drafts.consent, text: event.target.value } })} /></label>
        {saveButton("consent")}
      </> : <><p>{tf("Hình thức: {mode}", { mode: sections.consent.mode === "waived" ? t("Miễn chấp thuận") : t("Có xin chấp thuận") })}</p>{readText(sections.consent.text)}</>}
    </SectionCard>

    <SectionCard title={ETHICS_SECTION_LABELS.dataProtection}>{editable ? <><label className="field"><span>{t("Nội dung")}</span><textarea value={drafts.dataProtection} onChange={(event) => setDrafts({ ...drafts, dataProtection: event.target.value })} /></label>{saveButton("dataProtection")}</> : readText(sections.dataProtection)}</SectionCard>

    <SectionCard title={ETHICS_SECTION_LABELS.commitment}>
      {editable && isPi ? <>
        <div className="field"><label className="multi-select-option"><input type="checkbox" checked={drafts.commitment} onChange={(event) => setDrafts({ ...drafts, commitment: event.target.checked })} /> {t("Tôi cam kết thực hiện nghiên cứu theo đúng các nội dung đạo đức đã khai trong hồ sơ.")}</label></div>
        {saveButton("commitment")}
      </> : <p>{tf("Cam kết của chủ nhiệm: {state}.", { state: sections.commitment ? t("Đã tích") : t("Chưa tích") })}</p>}
      {dossier.status === "draft" ? <p>{t("Lưu ý: khi người khác chủ nhiệm sửa nội dung các mục 1–5 hoặc tệp đính kèm, cam kết tự bỏ tích và chủ nhiệm phải xác nhận lại.")}</p> : null}
    </SectionCard>

    <SectionCard title="Tệp đính kèm">
      {dossier.readiness.missingFiles.length ? <><p>{t("Tệp bắt buộc còn thiếu:")}</p>{fileList(dossier.readiness.missingFiles)}</> : <p>{t("Đã đủ tệp bắt buộc.")}</p>}
      {FILE_PURPOSES.map((purpose) => {
        const files = dossier.files.filter((file) => file.filePurpose === purpose);
        return <div key={purpose}><h3>{t(ETHICS_FILE_LABELS[purpose])}</h3>
          {files.length ? <ul>{files.map((file) => <li key={file.id}><a href={projectFileUrl(file.id)}>{file.fileName}</a> · {date(file.createdAt)}{file.canDelete ? <> <button className="button" type="button" disabled={busy} onClick={() => void act(() => deleteEthicsFile(file.id, view.contextVersion), tf("Xóa tệp {name}?", { name: file.fileName }))}>{t("Xóa")}</button></> : null}</li>)}</ul> : <p>{t("Chưa có tệp.")}</p>}
          {editable ? <label className="field"><span>{tf("Tải tệp {type}", { type: t(ETHICS_FILE_LABELS[purpose]).toLowerCase() })}</span><input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void act(async () => { await uploadEthicsFile(dossier.id, file, purpose, view.contextVersion); }); }} /></label> : null}
        </div>;
      })}
    </SectionCard>

    {dossier.status === "draft" ? <SectionCard title="Nộp hồ sơ">
      {dossier.readiness.ready ? <p>{t("Hồ sơ đã đủ điều kiện nộp.")}</p> : <>
        <p>{t("Hồ sơ chưa đủ điều kiện nộp.")}</p>
        {dossier.readiness.missingSections.length ? <><p>{t("Mục còn thiếu:")}</p>{sectionList(dossier.readiness.missingSections)}</> : null}
        {dossier.readiness.missingFiles.length ? <><p>{t("Tệp còn thiếu:")}</p>{fileList(dossier.readiness.missingFiles)}</> : null}
      </>}
      {missing ? <div role="alert"><p>{t("Không nộp được vì hồ sơ còn thiếu:")}</p>{sectionList(missing.sections)}{fileList(missing.files)}</div> : null}
      <div className="button-row"><button className="button primary" type="button" disabled={busy || !canSubmit} onClick={() => void act(() => submitEthicsDossier(projectId, view.contextVersion), t("Nộp hồ sơ đạo đức? Sau khi nộp, hồ sơ chỉ còn chế độ xem."))}>{t("Nộp hồ sơ")}</button></div>
      {!canSubmit ? <p>{ethicsDenial(view, "ethics-dossier.submit")}</p> : null}
    </SectionCard> : null}

    {dossier.readOnly ? <SectionCard title="Các phiên bản đã nộp">{!dossier.submissions.length ? <p>{t("Chưa có phiên bản đã nộp.")}</p> : <table><thead><tr><th>{t("Phiên bản")}</th><th>{t("Ngày nộp")}</th><th>{t("Số tệp")}</th></tr></thead><tbody>{dossier.submissions.map((row) => <tr key={row.id}><td>{tf("Phiên bản {version}", { version: row.version })}</td><td>{date(row.submittedAt)}</td><td>{row.snapshot.files?.length ?? 0}</td></tr>)}</tbody></table>}</SectionCard> : null}
  </div>;
}
