"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import {
  ACCEPTANCE_FILE_LABELS, ACCEPTANCE_MINUTES, ACCEPTANCE_SECTION_LABELS, acceptanceDossierStatusLabel, createAcceptanceDossier, deleteEthicsFile, ethicsCan, ethicsDenial,
  getAcceptanceDossier, milestoneStatusLabel, projectFileUrl, projectStatusLabel, requestAcceptanceSupplement, saveAcceptanceSection, submitAcceptanceDossier, uploadAcceptanceFile,
  type AcceptanceDossierView, type AcceptanceMissing, type AcceptanceSectionKey, type AcceptanceSections
} from "@/lib/projects-api";

const FILE_PURPOSES = ["ACCEPTANCE_FINAL_REPORT", "ACCEPTANCE_PRODUCT_EVIDENCE", "ACCEPTANCE_OTHER", "ACCEPTANCE_CONTRIBUTION"];

function formatDate(value?: string | null) { return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC" }).format(new Date(value)) : ""; }

export function AcceptanceDossierWorkspace({ projectId }: { projectId: string }) {
  const { t, tf } = useI18n();
  const date = (value?: string | null) => formatDate(value) || t("Chưa có");
  const message = (error: unknown) => error instanceof Error ? error.message : t("Không thể hoàn tất thao tác.");
  const [view, setView] = useState<AcceptanceDossierView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [missing, setMissing] = useState<AcceptanceMissing | null>(null);
  const [drafts, setDraftState] = useState<AcceptanceSections | null>(null);
  // Cards with unsaved edits; every other card mirrors the latest server view.
  const [dirty, setDirty] = useState<Set<AcceptanceSectionKey>>(new Set());
  const [supplement, setSupplement] = useState({ reason: "", responseDeadline: "" });
  const dossier = view?.dossier ?? null;
  const setNoticeText = (text: string, error = true) => setNotice(text ? { text, error } : null);
  function setDrafts(next: AcceptanceSections) {
    if (drafts) setDirty((current) => new Set([...current, ...(Object.keys(next) as AcceptanceSectionKey[]).filter((key) => next[key] !== drafts[key])]));
    setDraftState(next);
  }

  async function refresh() {
    setLoading(true);
    try { setView(await getAcceptanceDossier(projectId)); setNotice(null); setMissing(null); }
    catch (error) { setNoticeText(message(error)); setView(null); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [projectId]);
  // Reseed every clean card from each new view so other editors' saves show up; dirty cards keep local edits.
  useEffect(() => {
    if (!dossier) { setDraftState(null); return; }
    setDraftState((current) => {
      const next = structuredClone(dossier.sections);
      if (!current) return next;
      for (const key of dirty) (next as Record<string, unknown>)[key] = current[key];
      return next;
    });
  }, [view]);

  async function act(task: () => Promise<AcceptanceDossierView | void>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setNotice(null); setMissing(null);
    try {
      const next = await task();
      // File operations return no dossier view but bump the project version, so re-read it.
      if (next) setView(next); else setView(await getAcceptanceDossier(projectId));
    } catch (error) {
      const body = (error as { body?: Partial<AcceptanceMissing> & { code?: string } }).body;
      if (body?.code === "READINESS_INCOMPLETE") setMissing({ missingSections: body.missingSections ?? [], missingMilestoneNotes: body.missingMilestoneNotes ?? [], missingFiles: body.missingFiles ?? [], openRequests: body.openRequests ?? [], pendingReports: body.pendingReports ?? [] });
      setNoticeText(body?.code === "CONTEXT_VERSION_MISMATCH" ? t("Hồ sơ vừa được người khác cập nhật. Bấm \"Tải lại\" để xem bản mới (phần bạn đang sửa dở vẫn được giữ) rồi thao tác lại.") : message(error));
    } finally { setBusy(false); }
  }

  async function saveSection<K extends AcceptanceSectionKey>(section: K) {
    if (!view || !drafts) return;
    const value = drafts[section];
    await act(async () => {
      const next = await saveAcceptanceSection(projectId, section, value, view.contextVersion);
      // The saved card is clean again, so the view effect reseeds it from the server.
      setDirty((current) => { const left = new Set(current); left.delete(section); return left; });
      setNoticeText(tf("Đã lưu {section}.", { section: t(ACCEPTANCE_SECTION_LABELS[section]) }), false);
      return next;
    });
  }

  if (loading && !view) return <p>{t("Đang tải hồ sơ nghiệm thu…")}</p>;
  if (!view) return <div><p role="alert">{notice?.text || t("Không có quyền xem hồ sơ nghiệm thu.")}</p><button className="button" onClick={() => void refresh()}>{t("Thử lại")}</button></div>;

  const back = <div className="button-row"><Link className="button" href={`/projects/${projectId}`}>{t("Quay lại đề tài")}</Link><button className="button" type="button" disabled={busy || loading} onClick={() => void refresh()}>{t("Tải lại")}</button></div>;
  const status = notice ? <p role={notice.error ? "alert" : "status"} className={notice.error ? "form-error" : undefined}>{notice.text}</p> : null;

  if (!dossier) {
    const canCreate = ethicsCan(view, "acceptance-dossier.create");
    return <div className="form-section-inline">{status}{back}<SectionCard title="Hồ sơ nghiệm thu" subtitle={tf("Đề tài: {status}", { status: t(projectStatusLabel(view.projectStatus)) })}><p>{t("Đề tài chưa có hồ sơ nghiệm thu.")}</p><button className="button primary" disabled={busy || !canCreate} onClick={() => void act(() => createAcceptanceDossier(projectId, view.contextVersion), t("Tạo hồ sơ nghiệm thu cho đề tài này?"))}>{t("Tạo hồ sơ nghiệm thu")}</button>{!canCreate ? <p>{ethicsDenial(view, "acceptance-dossier.create")}</p> : null}</SectionCard></div>;
  }

  // Hồ sơ cần bổ sung (6.9 phần 3) sửa và nộp lại như bản nháp.
  const draft = dossier.status === "draft" || dossier.status === "supplement_requested";
  const request = dossier.supplementRequest;
  const canRequestSupplement = ethicsCan(view, "acceptance-dossier.request-supplement");
  const editable = !dossier.readOnly && !!drafts;
  // Theo readOnly của server, không theo `drafts` (còn null ở lượt render đầu) để PI không bị coi là người đóng góp.
  const contributor = draft && dossier.readOnly && ethicsCan(view, "acceptance-dossier.contribute");
  const uploadable = (purpose: string) => !dossier.readOnly || (contributor && purpose === "ACCEPTANCE_CONTRIBUTION");
  const sections = dossier.sections;
  const milestoneTitle = new Map(dossier.milestones.map((row) => [row.milestoneId, row.title]));
  const canSubmit = ethicsCan(view, "acceptance-dossier.submit");
  const saveButton = (section: AcceptanceSectionKey, blocked = false) => <div className="button-row"><button className="button primary" type="button" disabled={busy || blocked} onClick={() => void saveSection(section)}>{t("Lưu mục")}</button></div>;
  const readText = (value: string) => <p>{value.trim() || t("Chưa nhập.")}</p>;
  const missingList = (lists: AcceptanceMissing) => <>
    {lists.missingSections.length ? <><p>{t("Mục còn thiếu:")}</p><ul>{lists.missingSections.map((key) => <li key={key}>{t(ACCEPTANCE_SECTION_LABELS[key] ?? key)}</li>)}</ul></> : null}
    {lists.missingMilestoneNotes.length ? <><p>{t("Mốc chưa hoàn thành cần giải trình:")}</p><ul>{lists.missingMilestoneNotes.map((id) => <li key={id}>{milestoneTitle.get(id) ?? id}</li>)}</ul></> : null}
    {lists.missingFiles.length ? <><p>{t("Tệp bắt buộc còn thiếu:")}</p><ul>{lists.missingFiles.map((code) => <li key={code}>{t(ACCEPTANCE_FILE_LABELS[code] ?? code)}</li>)}</ul></> : null}
    {lists.openRequests.length ? <p>{tf("Còn {count} yêu cầu điều chỉnh/gia hạn chưa kết thúc. Xử lý hoặc rút yêu cầu tại", { count: lists.openRequests.length })} <Link href={`/projects/${projectId}`}>{t("trang đề tài")}</Link>.</p> : null}
    {lists.pendingReports.length ? <p>{tf("Còn {count} báo cáo tiến độ chưa được chấp nhận (còn nháp, chờ chuyên viên xem xét hoặc cần bổ sung).", { count: lists.pendingReports.length })}</p> : null}
  </>;
  const textCard = (key: "results" | "summary") => <SectionCard title={ACCEPTANCE_SECTION_LABELS[key]}>{editable ? <><label className="field"><span>{t("Nội dung")}</span><textarea value={drafts[key]} onChange={(event) => setDrafts({ ...drafts, [key]: event.target.value })} /></label>{saveButton(key)}</> : readText(sections[key])}</SectionCard>;
  const products = drafts?.products ?? [];
  const blankProduct = products.some((row) => !row.name.trim());
  const setProduct = (index: number, field: "name" | "type" | "description", value: string) => drafts && setDrafts({ ...drafts, products: products.map((row, at) => at === index ? { ...row, [field]: value } : row) });

  return <div className="form-section-inline">
    {status}
    {back}
    <SectionCard title="Hồ sơ nghiệm thu" subtitle={tf("Trạng thái: {status} · phiên bản {version} · đề tài: {project}", { status: t(acceptanceDossierStatusLabel(dossier.status)), version: dossier.version, project: t(projectStatusLabel(view.projectStatus)) })}>
      <p>{t("Một hồ sơ dùng chung cho nghiệm thu sản phẩm, nghiệm thu cơ sở và cấp trên.")}</p>
      {dossier.submittedAt ? <p>{tf("Ngày nộp: {date}", { date: date(dossier.submittedAt) })}{dossier.submittedBy ? tf(" · Người nộp: {name}", { name: dossier.submittedBy.displayName }) : ""}</p> : null}
      {contributor ? <p>{tf("Bạn chỉ được đóng góp tệp vào mục \"{section}\". Chủ nhiệm soạn các mục và nộp hồ sơ.", { section: t(ACCEPTANCE_FILE_LABELS.ACCEPTANCE_CONTRIBUTION) })}</p> : null}
      {draft && dossier.readOnly && !contributor ? <p>{t("Bạn chỉ được xem hồ sơ này.")} {ethicsDenial(view, "acceptance-dossier.edit")}</p> : null}
    </SectionCard>

    {view.irbRejection ? (
      <div role="alert" className="state-message error">
        <p>
          {tf("Đề tài đang bị chặn nộp hồ sơ nghiệm thu do kết luận Hội đồng Đạo đức (IRB) vòng {round} là \"Không thông qua\" ({reason}). Cần bổ sung hồ sơ y đức, lập vòng IRB mới và được cấp Giấy chứng nhận đạo đức hợp lệ trước khi nộp nghiệm thu.", {
            round: view.irbRejection.roundNumber,
            reason: view.irbRejection.reason
          })}
        </p>
        <div className="button-row">
          <Link className="button" href={`/projects/${projectId}/ethics-dossier`}>{t("Mở hồ sơ đạo đức để bổ sung")}</Link>
          <Link className="button" href={`/projects/${projectId}/irb-council`}>{t("Mở hội đồng IRB")}</Link>
        </div>
      </div>
    ) : null}

    {request ? <SectionCard title="Yêu cầu bổ sung hồ sơ" subtitle={tf("{name} · {date} · hạn bổ sung {deadline}", { name: request.requestedBy?.displayName ?? t("Phòng KHQS"), date: date(request.requestedAt), deadline: date(request.responseDeadline) })}>
      <p>{request.reason}</p>
      <p>{t("Chủ nhiệm sửa hồ sơ theo yêu cầu rồi nộp lại; đề tài trở về chờ nghiệm thu sau khi nộp lại.")}</p>
    </SectionCard> : null}

    {canRequestSupplement ? <SectionCard title="Yêu cầu bổ sung" subtitle="Trả hồ sơ đã nộp cho chủ nhiệm bổ sung trước khi trình hội đồng nghiệm thu.">
      <label className="field"><span>{t("Lý do / nội dung cần bổ sung")}</span><textarea maxLength={2000} value={supplement.reason} onChange={(event) => setSupplement({ ...supplement, reason: event.target.value })} /></label>
      <label className="field"><span>{t("Hạn bổ sung")}</span><input type="date" value={supplement.responseDeadline} onChange={(event) => setSupplement({ ...supplement, responseDeadline: event.target.value })} /></label>
      <div className="button-row"><button className="button" type="button" disabled={busy || !supplement.reason.trim() || !supplement.responseDeadline} onClick={() => void act(async () => { const next = await requestAcceptanceSupplement(projectId, supplement.reason.trim(), supplement.responseDeadline, view.contextVersion); setSupplement({ reason: "", responseDeadline: "" }); setNoticeText(t("Đã gửi yêu cầu bổ sung cho chủ nhiệm."), false); return next; }, t("Yêu cầu chủ nhiệm bổ sung hồ sơ? Đề tài sẽ trở về đang thực hiện cho tới khi chủ nhiệm nộp lại."))}>{t("Yêu cầu bổ sung")}</button></div>
    </SectionCard> : null}

    {textCard("results")}

    <SectionCard title={ACCEPTANCE_SECTION_LABELS.products}>
      {editable ? <>
        {products.map((row, index) => <div className="form-grid two" key={index}>
          <label className="field"><span>{t("Tên sản phẩm")}</span><input value={row.name} onChange={(event) => setProduct(index, "name", event.target.value)} /></label>
          <label className="field"><span>{t("Loại")}</span><input value={row.type} onChange={(event) => setProduct(index, "type", event.target.value)} /></label>
          <label className="field"><span>{t("Mô tả")}</span><textarea value={row.description} onChange={(event) => setProduct(index, "description", event.target.value)} /></label>
          <div className="button-row"><button className="button" type="button" disabled={busy} onClick={() => setDrafts({ ...drafts, products: products.filter((_, at) => at !== index) })}>{t("Bỏ sản phẩm")}</button></div>
        </div>)}
        {!products.length ? <p>{t("Chưa có sản phẩm.")}</p> : null}
        <div className="button-row"><button className="button" type="button" disabled={busy} onClick={() => setDrafts({ ...drafts, products: [...products, { name: "", type: "", description: "" }] })}>{t("Thêm sản phẩm")}</button></div>
        {blankProduct ? <p>{t("Mỗi sản phẩm cần có tên trước khi lưu.")}</p> : null}
        {saveButton("products", blankProduct)}
      </> : sections.products.length ? <table><thead><tr><th>{t("Tên sản phẩm")}</th><th>{t("Loại")}</th><th>{t("Mô tả")}</th></tr></thead><tbody>{sections.products.map((row, index) => <tr key={index}><td>{row.name}</td><td>{row.type || "—"}</td><td>{row.description || "—"}</td></tr>)}</tbody></table> : <p>{t("Chưa có sản phẩm.")}</p>}
    </SectionCard>

    {textCard("summary")}

    <SectionCard title={ACCEPTANCE_SECTION_LABELS.milestoneNotes} subtitle="Đối chiếu mốc do hệ thống tính từ kế hoạch đề tài.">
      {!dossier.milestones.length ? <p>{t("Đề tài chưa có mốc.")}</p> : <table><thead><tr><th>{t("Mốc")}</th><th>{t("Hạn")}</th><th>{t("Trạng thái")}</th><th>{t("Giải trình")}</th></tr></thead><tbody>{dossier.milestones.map((row) => <tr key={row.milestoneId}>
        <td>{row.title}</td><td>{date(row.dueDate)}</td><td>{t(milestoneStatusLabel(row.status))}</td>
        <td>{row.status === "completed" ? t("Không cần") : editable ? <textarea aria-label={tf("Giải trình mốc {title}", { title: row.title })} value={drafts.milestoneNotes[row.milestoneId] ?? ""} onChange={(event) => setDrafts({ ...drafts, milestoneNotes: { ...drafts.milestoneNotes, [row.milestoneId]: event.target.value } })} /> : (row.note?.trim() || t("Chưa giải trình"))}</td>
      </tr>)}</tbody></table>}
      {editable && dossier.milestones.some((row) => row.status !== "completed") ? saveButton("milestoneNotes") : null}
    </SectionCard>

    <SectionCard title="Tệp đính kèm">
      {dossier.readiness.missingFiles.length ? <><p>{t("Tệp bắt buộc còn thiếu:")}</p><ul>{dossier.readiness.missingFiles.map((code) => <li key={code}>{t(ACCEPTANCE_FILE_LABELS[code] ?? code)}</li>)}</ul></> : <p>{t("Đã đủ tệp bắt buộc.")}</p>}
      {dossier.files.some((file) => file.filePurpose === ACCEPTANCE_MINUTES) ? <div><h3>{t(ACCEPTANCE_FILE_LABELS[ACCEPTANCE_MINUTES])}</h3><ul>{dossier.files.filter((file) => file.filePurpose === ACCEPTANCE_MINUTES).map((file) => <li key={file.id}><a href={projectFileUrl(file.id)}>{file.fileName}</a> · {date(file.createdAt)}</li>)}</ul></div> : null}
      {FILE_PURPOSES.map((purpose) => {
        const files = dossier.files.filter((file) => file.filePurpose === purpose);
        return <div key={purpose}><h3>{t(ACCEPTANCE_FILE_LABELS[purpose])}</h3>
          {files.length ? <ul>{files.map((file) => <li key={file.id}><a href={projectFileUrl(file.id)}>{file.fileName}</a> · {date(file.createdAt)}{file.canDelete ? <> <button className="button" type="button" disabled={busy} onClick={() => void act(() => deleteEthicsFile(file.id, view.contextVersion), tf("Xóa tệp {name}?", { name: file.fileName }))}>{t("Xóa")}</button></> : null}</li>)}</ul> : <p>{t("Chưa có tệp.")}</p>}
          {uploadable(purpose) ? <label className="field"><span>{tf("Tải lên: {type}", { type: t(ACCEPTANCE_FILE_LABELS[purpose]).toLowerCase() })}</span><input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void act(async () => { await uploadAcceptanceFile(dossier.id, file, purpose, view.contextVersion); }); }} /></label> : null}
        </div>;
      })}
    </SectionCard>

    {draft ? <SectionCard title="Nộp hồ sơ">
      {view.irbRejection ? <p role="alert" className="form-error">{t("Hồ sơ nghiệm thu đang bị chặn nộp do kết luận Hội đồng Đạo đức (IRB) là Không thông qua.")}</p> : dossier.readiness.ready ? <p>{t("Hồ sơ đã đủ điều kiện nộp.")}</p> : <><p>{t("Hồ sơ chưa đủ điều kiện nộp.")}</p>{missingList(dossier.readiness)}</>}
      {missing ? <div role="alert"><p>{t("Không nộp được vì hồ sơ còn thiếu:")}</p>{missingList(missing)}</div> : null}
      {canSubmit ? <div className="button-row"><button className="button primary" type="button" disabled={busy || Boolean(view.irbRejection)} title={view.irbRejection ? t("Hồ sơ nghiệm thu đang bị chặn nộp do kết luận Hội đồng Đạo đức (IRB) là Không thông qua.") : undefined} onClick={() => void act(() => submitAcceptanceDossier(projectId, view.contextVersion), t("Nộp hồ sơ nghiệm thu? Sau khi nộp, hồ sơ chỉ còn chế độ xem và đề tài chuyển sang chờ nghiệm thu."))}>{t("Nộp hồ sơ")}</button></div> : <p>{ethicsDenial(view, "acceptance-dossier.submit")}</p>}
    </SectionCard> : null}
    {!draft || dossier.submissions.length ? <SectionCard title="Các phiên bản đã nộp">{!dossier.submissions.length ? <p>{t("Chưa có phiên bản đã nộp.")}</p> : <table><thead><tr><th>{t("Phiên bản")}</th><th>{t("Ngày nộp")}</th><th>{t("Số tệp")}</th></tr></thead><tbody>{dossier.submissions.map((row) => <tr key={row.id}><td>{tf("Phiên bản {version}", { version: row.version })}</td><td>{date(row.submittedAt)}</td><td>{row.snapshot.files?.length ?? 0}</td></tr>)}</tbody></table>}</SectionCard> : null}
  </div>;
}
