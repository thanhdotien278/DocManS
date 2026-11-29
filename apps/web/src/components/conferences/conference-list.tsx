"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import { formatIntakeDate } from "@/lib/intake-dates";
import { CONFERENCE_STATUS_TONES, createConference, listConferences, listHostUnits, type ConferenceStatus, type ConferenceSummary, type UnitOption } from "@/lib/conferences-api";
import { ConferenceFields, EMPTY_CONFERENCE_FORM, formToPayload, useConferenceForm } from "./conference-form";

export function ConferenceList() {
  const { t, tf } = useI18n();
  const router = useRouter();
  // Theo quyền máy chủ trả về; máy chủ vẫn kiểm tra lại khi tạo.
  const [canCreate, setCanCreate] = useState(false);
  const [conferences, setConferences] = useState<ConferenceSummary[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [creating, setCreating] = useState(false);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | ConferenceStatus>("");
  const { form, setForm, problem } = useConferenceForm(EMPTY_CONFERENCE_FORM);

  useEffect(() => {
    listConferences().then((result) => { setConferences(result.conferences); setCanCreate(result.viewer.canCreate); setState("ready"); }).catch((error) => { setMessage(error instanceof Error ? error.message : "Không tải được danh sách."); setState("error"); });
  }, []);
  useEffect(() => {
    if (!creating || units.length) return;
    void listHostUnits().then((items) => { setUnits(items); if (items.length === 1) setForm((current) => ({ ...current, hostOrganizationUnitId: items[0].id })); }).catch(() => setUnits([]));
  }, [creating]);

  async function submit() {
    setBusy(true); setMessage("");
    try {
      const created = await createConference(formToPayload(form));
      router.push(`/conferences/${created.conference.id}`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Không tạo được hội nghị."); }
    finally { setBusy(false); }
  }

  const term = keyword.trim().toLowerCase();
  const visible = conferences
    .filter((item) => !statusFilter || item.status === statusFilter)
    .filter((item) => !term || [item.code, item.title, item.location, item.officer?.displayName ?? ""].some((value) => value.toLowerCase().includes(term)));
  const statuses = [...new Map(conferences.map((item) => [item.status, item.statusLabel])).entries()];

  return <div className="form-section-inline">
    {canCreate ? <SectionCard title="Hội nghị mới" subtitle={creating ? "Sau khi tạo, giao chuyên viên phụ trách để bắt đầu mời khách và nhận bài." : undefined}>
      {!creating ? <div className="button-row"><button className="button primary" type="button" onClick={() => setCreating(true)}>{t("Tạo hội nghị")}</button></div> : <div className="form-section-inline">
        <ConferenceFields form={form} onChange={setForm} units={units} />
        {problem && form.title ? <p className="field-hint">{t(problem)}</p> : null}
        {message ? <p role="alert">{t(message)}</p> : null}
        <div className="button-row"><button className="button primary" type="button" disabled={busy || !!problem} onClick={() => void submit()}>{t(busy ? "Đang lưu" : "Tạo hội nghị")}</button><button className="button" type="button" onClick={() => setCreating(false)}>{t("Đóng")}</button></div>
      </div>}
    </SectionCard> : null}

    <SectionCard title="Hội nghị khoa học" subtitle="Hiển thị theo quyền: hội nghị trong phạm vi của bạn hoặc bạn được giao phụ trách">
      <div className="form-grid two">
        <label className="field"><span>{t("Tìm kiếm")}</span><input value={keyword} placeholder={t("Mã, tên, địa điểm, chuyên viên…")} onChange={(event) => setKeyword(event.target.value)} /></label>
        <label className="field"><span>{t("Trạng thái")}</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "" | ConferenceStatus)}><option value="">{t("Tất cả")}</option>{statuses.map(([status, label]) => <option key={status} value={status}>{t(label)}</option>)}</select></label>
      </div>
      {state === "loading" ? <p>{t("Đang tải…")}</p> : state === "error" ? <p role="alert">{t(message || "Không tải được danh sách.")}</p> : !visible.length ? <EmptyState title={conferences.length ? "Không có hội nghị phù hợp" : "Chưa có hội nghị"} message="Hội nghị trong phạm vi của bạn sẽ hiện ở đây." /> : <div className="table-wrap"><table className="data-table">
        <thead><tr><th>{t("Mã")}</th><th>{t("Tên hội nghị")}</th><th>{t("Thời gian")}</th><th>{t("Chuyên viên phụ trách")}</th><th>{t("Khách mời")}</th><th>{t("Bài nộp")}</th><th>{t("Trạng thái")}</th><th /></tr></thead>
        <tbody>{visible.map((item) => <tr key={item.id}>
          <td>{item.code}</td><td>{item.title}<br /><small>{item.location}</small></td>
          <td>{formatIntakeDate(item.startsAt)}{formatIntakeDate(item.endsAt) !== formatIntakeDate(item.startsAt) ? ` – ${formatIntakeDate(item.endsAt)}` : ""}</td>
          <td>{item.officer?.displayName ?? <span className="status-badge warning">{t("Chưa giao")}</span>}</td>
          <td>{item.counts ? tf("{a}/{b} nhận lời", { a: item.counts.accepted, b: item.counts.invited }) : "—"}</td>
          <td>{item.counts ? tf("{a} tóm tắt · {b} toàn văn", { a: item.counts.abstracts, b: item.counts.fullPapers }) : "—"}</td>
          <td><span className={`status-badge ${CONFERENCE_STATUS_TONES[item.status] ?? "neutral"}`}>{t(item.statusLabel)}</span></td>
          <td><Link className="button" href={`/conferences/${item.id}`}>{t("Mở")}</Link></td>
        </tr>)}</tbody>
      </table></div>}
    </SectionCard>
  </div>;
}
