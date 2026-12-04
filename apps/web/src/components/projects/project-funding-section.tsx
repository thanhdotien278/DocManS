"use client";

import { useEffect, useState } from "react";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import { FUNDING_INCREASE_STATUS_LABELS, FUNDING_KIND_LABELS, LIQUIDATION_STATUS_LABELS, getProjectFunding, listProjectFiles, projectAction, projectCapability, projectFileUrl, uploadProjectFile, vnd, type FundingView, type ProjectRecord } from "@/lib/projects-api";

type Props = { project: ProjectRecord; busy: boolean; setBusy: (value: boolean) => void; setNotice: (value: string) => void; onDone: () => Promise<void>; refreshKey?: number };
const emptyForm = { kind: "DISBURSEMENT", amount: "", recordedOn: "", note: "", entryId: "" };

export function ProjectFundingSection({ project, busy, setBusy, setNotice, onDone, refreshKey = 0 }: Props) {
  const { t, tf } = useI18n();
  const [funding, setFunding] = useState<FundingView | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [vouchers, setVouchers] = useState<Array<{ id: string; fileName: string }>>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [liqPicked, setLiqPicked] = useState<string[]>([]);
  const [report, setReport] = useState("");
  const [recovered, setRecovered] = useState("0");
  const [reason, setReason] = useState("");
  const [increase, setIncrease] = useState({ amount: "", reason: "", note: "" });
  const [incPicked, setIncPicked] = useState<string[]>([]);
  const liquidation = project.liquidation ?? null;
  const contextVersion = projectCapability(project)?.contextVersion;

  async function load() {
    try {
      const view = await getProjectFunding(project.id);
      setFunding(view);
      // Chứng từ đã tải ở lần trước vẫn chọn được sau khi tải lại trang.
      if (view.canWrite) {
        try {
          const saved = (await listProjectFiles(project.id)).filter((file) => file.filePurpose === "FUNDING_VOUCHER");
          setVouchers(saved);
          const validIds = new Set(saved.map((file) => file.id));
          setIncPicked((current) => current.filter((id) => validIds.has(id)));
        } catch {
          // Giữ danh sách chứng từ hiện có nếu tạm thời không tải lại được danh sách tệp.
        }
      }
    } catch { setFunding(null); }
  }
  useEffect(() => { void load(); }, [project.id, project.history.length, refreshKey]);

  async function call(path: string, body: Record<string, unknown>, confirmText?: string): Promise<boolean> {
    if (!contextVersion) { setNotice(t("Ngữ cảnh quyền không hợp lệ. Vui lòng tải lại.")); return false; }
    if (confirmText && !window.confirm(confirmText)) return false;
    setBusy(true); setNotice("");
    try { await projectAction(project.id, path, { ...body, contextVersion }); await onDone(); await load(); return true; }
    catch (error) { setNotice(error instanceof Error ? error.message : t("Không thể hoàn tất thao tác.")); return false; }
    finally { setBusy(false); }
  }
  async function upload(file?: File) {
    if (!file) return;
    setBusy(true); setNotice("");
    try { const saved = await uploadProjectFile(project, file, "FUNDING_VOUCHER"); setVouchers((current) => [...current, saved]); setPicked((current) => [...current, saved.id]); setNotice(tf("Đã tải chứng từ: {name}", { name: saved.fileName })); }
    catch (error) { setNotice(error instanceof Error ? error.message : t("Không thể tải chứng từ.")); }
    finally { setBusy(false); }
  }

  if (!funding || funding.restricted) return null;
  const totals = funding.totals ?? { GRANT: 0, DISBURSEMENT: 0, SETTLEMENT: 0 };
  const current = liquidation?.current ?? null;
  const recoveredNow = current && current.status !== "REJECTED" ? Number(current.recoveredAmount) : Number(recovered || 0);
  const gap = totals.DISBURSEMENT - totals.SETTLEMENT - recoveredNow;
  const increases = funding.increases ?? { items: [], canPropose: false, signableId: null };

  return <>
    <SectionCard title="Kinh phí" subtitle={tf("Được cấp {grant} · Đã giải ngân {disbursed} · Đã quyết toán {settled} · Còn lại {remaining}", { grant: vnd(totals.GRANT), disbursed: vnd(totals.DISBURSEMENT), settled: vnd(totals.SETTLEMENT), remaining: vnd(totals.GRANT - totals.DISBURSEMENT) })}>
      {!funding.records.length ? <p>{t("Chưa có số liệu kinh phí.")}</p> : <div className="table-wrap"><table className="data-table"><thead><tr><th>{t("Loại")}</th><th>{t("Số tiền")}</th><th>{t("Ngày")}</th><th>{t("Ghi chú")}</th><th>{t("Chứng từ")}</th><th></th></tr></thead><tbody>
        {funding.records.map((row) => <tr key={row.entryId}><td>{t(FUNDING_KIND_LABELS[row.kind])}</td><td>{vnd(row.amount)}</td><td>{row.recordedOn ?? ""}</td><td>{row.note ?? ""}{row.version > 1 ? tf(" (phiên bản {version})", { version: row.version }) : ""}</td><td>{row.fileRecordIds.map((fileId) => <a key={fileId} href={projectFileUrl(fileId)}>{t("Tệp")}</a>)}</td><td>{funding.canWrite && row.kind !== "GRANT" ? <button className="button" type="button" disabled={busy} onClick={() => { setForm({ kind: row.kind, amount: row.amount, recordedOn: row.recordedOn ?? "", note: row.note ?? "", entryId: row.entryId }); setPicked(row.fileRecordIds); }}>{t("Sửa")}</button> : null}</td></tr>)}
      </tbody></table></div>}
      {funding.canWrite ? <div className="form-grid two">
        <label className="field"><span>{t("Loại số liệu")}</span><select value={form.kind} disabled={!!form.entryId} onChange={(event) => setForm({ ...form, kind: event.target.value })}>{Object.entries(FUNDING_KIND_LABELS).filter(([value]) => value !== "GRANT").map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
        <label className="field"><span>{t("Số tiền (đồng)")}</span><input type="number" min={0} step={1} value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></label>
        <label className="field"><span>{t("Ngày")}</span><input type="date" value={form.recordedOn} onChange={(event) => setForm({ ...form, recordedOn: event.target.value })} /></label>
        <label className="field"><span>{t("Ghi chú")}</span><input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></label>
        <label className="field"><span>{t("Tải chứng từ")}</span><input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void upload(file); }} /></label>
        {[...vouchers, ...picked.filter((id) => !vouchers.some((file) => file.id === id)).map((id) => ({ id, fileName: t("Chứng từ đã đính kèm") }))].map((file) => <label className="field" key={file.id}><span><input type="checkbox" checked={picked.includes(file.id)} onChange={(event) => setPicked(event.target.checked ? [...picked, file.id] : picked.filter((id) => id !== file.id))} /> {file.fileName}</span></label>)}
        <div className="button-row">
          <button className="button primary" type="button" disabled={busy || !form.amount || !form.recordedOn} onClick={() => void call("funding", { kind: form.kind, amount: Number(form.amount), recordedOn: form.recordedOn, note: form.note || undefined, entryId: form.entryId || undefined, fileRecordIds: picked }).then((ok) => { if (ok) { setForm(emptyForm); setPicked([]); } })}>{form.entryId ? t("Lưu phiên bản sửa") : t("Ghi số liệu")}</button>
          {form.entryId ? <button className="button" type="button" disabled={busy} onClick={() => { setForm(emptyForm); setPicked([]); }}>{t("Huỷ sửa")}</button> : null}
        </div>
      </div> : null}
    </SectionCard>

    {increases.items.length || increases.canPropose ? <SectionCard title="Đề nghị nâng kinh phí" subtitle="Kinh phí được cấp chỉ tăng khi Giám đốc ký đề nghị (Chuyên viên/Trưởng ban lập → Trưởng phòng duyệt → Giám đốc ký).">
      {increases.items.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>{t("Số tiền tăng")}</th><th>{t("Lý do")}</th><th>{t("Người lập")}</th><th>{t("Ngày lập")}</th><th>{t("Trạng thái")}</th><th>{t("Chứng từ")}</th></tr></thead><tbody>
        {increases.items.map((row) => <tr key={row.id}><td>{vnd(row.amount)}</td><td>{row.reason}</td><td>{row.authorName}</td><td>{row.createdAt.slice(0, 10)}</td><td>{t(FUNDING_INCREASE_STATUS_LABELS[row.status] ?? row.status)}{row.decisionNote ? ` — ${row.decisionNote}` : ""}</td><td>{row.fileRecordIds.map((fileId) => <a key={fileId} href={projectFileUrl(fileId)}>{t("Tệp")}</a>)}</td></tr>)}
      </tbody></table></div> : <p>{t("Chưa có đề nghị nâng kinh phí.")}</p>}
      {increases.canPropose ? <div className="form-grid two">
        <label className="field"><span>{t("Số tiền đề nghị tăng (đồng)")}</span><input type="number" min={1} step={1} value={increase.amount} onChange={(event) => setIncrease({ ...increase, amount: event.target.value })} /></label>
        <label className="field"><span>{t("Lý do")}</span><textarea maxLength={1000} value={increase.reason} onChange={(event) => setIncrease({ ...increase, reason: event.target.value })} /></label>
        {vouchers.map((file) => <label className="field" key={file.id}><span><input type="checkbox" checked={incPicked.includes(file.id)} onChange={(event) => setIncPicked(event.target.checked ? [...incPicked, file.id] : incPicked.filter((id) => id !== file.id))} /> {file.fileName}</span></label>)}
        <div className="button-row"><button className="button primary" type="button" disabled={busy || !(Number(increase.amount) > 0) || !increase.reason.trim()} onClick={() => void call("funding-increases", { amount: Number(increase.amount), reason: increase.reason.trim(), fileRecordIds: incPicked }, t("Trình đề nghị nâng kinh phí để Trưởng phòng duyệt và Giám đốc ký?")).then((ok) => { if (ok) { setIncrease({ amount: "", reason: "", note: "" }); setIncPicked([]); } })}>{t("Lập đề nghị nâng kinh phí")}</button></div>
      </div> : null}
      {increases.signableId ? <div className="form-grid two">
        <label className="field"><span>{t("Lý do (bắt buộc khi từ chối)")}</span><input value={increase.note} onChange={(event) => setIncrease({ ...increase, note: event.target.value })} /></label>
        <div className="button-row">
          <button className="button primary" type="button" disabled={busy} onClick={() => void call(`funding-increases/${increases.signableId}/approve`, { reason: increase.note || undefined }, t("Ký đề nghị và tăng kinh phí được cấp của đề tài?"))}>{t("Ký đề nghị")}</button>
          <button className="button danger" type="button" disabled={busy || !increase.note.trim()} onClick={() => void call(`funding-increases/${increases.signableId}/reject`, { reason: increase.note }, t("Từ chối đề nghị nâng kinh phí?"))}>{t("Từ chối")}</button>
        </div>
      </div> : null}
    </SectionCard> : null}

    {liquidation ? <div id="liquidation" className="anchor-target"><SectionCard title="Thanh lý đề tài" subtitle={liquidation.current ? `${tf("Biên bản: {status}", { status: t(LIQUIDATION_STATUS_LABELS[liquidation.current.status] ?? liquidation.current.status) })}${liquidation.current.liquidationNumber ? tf(" · Số {number}", { number: liquidation.current.liquidationNumber }) : ""}` : liquidation.note ?? "Chưa có biên bản thanh lý"}>
      <div className="table-wrap"><table className="data-table"><tbody>
        <tr><td>{t("Đã giải ngân")}</td><td>{vnd(liquidation.current?.totalDisbursed ?? totals.DISBURSEMENT)}</td></tr>
        <tr><td>{t("Đã quyết toán")}</td><td>{vnd(liquidation.current?.totalSettled ?? totals.SETTLEMENT)}</td></tr>
        <tr><td>{t("Thu hồi")}</td><td>{vnd(recoveredNow)}</td></tr>
        <tr><td>{t("Chênh lệch")}</td><td>{liquidation.current?.status === "SIGNED" ? t("0 đ (đã cân đối)") : vnd(gap)}</td></tr>
      </tbody></table></div>
      {liquidation.current ? <p>{liquidation.current.report}{liquidation.current.decisionNote ? tf(" — Phản hồi: {note}", { note: liquidation.current.decisionNote }) : ""}</p> : null}
      {liquidation.canSubmit ? <div className="form-grid two">
        <label className="field"><span>{t("Nội dung biên bản")}</span><textarea value={report} onChange={(event) => setReport(event.target.value)} /></label>
        <label className="field"><span>{t("Số tiền thu hồi (đồng)")}</span><input type="number" min={0} step={1} value={recovered} onChange={(event) => setRecovered(event.target.value)} /></label>
        <button className="button primary" type="button" disabled={busy || report.trim().length < 10} onClick={() => void call("liquidation", { report, recoveredAmount: Number(recovered || 0), fileRecordIds: liqPicked }, t("Trình biên bản thanh lý (Trưởng ban → Trưởng phòng → Giám đốc)?")).then((ok) => { if (ok) { setReport(""); setRecovered("0"); setLiqPicked([]); } })}>{t("Trình biên bản thanh lý")}</button>
      </div> : null}
      {liquidation.canSign && liquidation.current ? <div className="form-grid two">
        <label className="field"><span>{t("Lý do (bắt buộc khi từ chối)")}</span><input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
        <div className="button-row">
          <button className="button primary" type="button" disabled={busy || gap !== 0} title={gap !== 0 ? t("Chưa cân đối: quyết toán + thu hồi phải bằng đã giải ngân.") : undefined} onClick={() => void call(`liquidation/${liquidation.current!.id}/approve`, { reason: reason || undefined }, t("Ký biên bản thanh lý và đóng đề tài?"))}>{t("Ký biên bản và đóng đề tài")}</button>
          <button className="button danger" type="button" disabled={busy || !reason.trim()} onClick={() => void call(`liquidation/${liquidation.current!.id}/reject`, { reason }, t("Từ chối biên bản thanh lý?"))}>{t("Từ chối")}</button>
        </div>
      </div> : null}
    </SectionCard></div> : null}
  </>;
}
