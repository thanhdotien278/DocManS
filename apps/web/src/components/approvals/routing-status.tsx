"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import { advanceSubmission, loadSubjectSubmissions, returnSubmission, type ApprovalSubmission } from "@/lib/approval-routing-api";

const ACTION_LABELS: Record<string, string> = { SUBMIT: "Trình", FORWARD: "Trưởng ban chuyển Trưởng phòng", APPROVE: "Duyệt", REJECT: "Không phê duyệt", RETURN: "Trả lại", CANCEL: "Thay bằng tờ trình mới" };

/**
 * Trạng thái và lịch sử tờ trình của hồ sơ theo scope người xem. Nút chuyển tiếp/trả lại chỉ hiện khi backend
 * trả `actions`; người không được xem tờ trình nội bộ (403) thì không hiện gì.
 */
export function RoutingStatus({ subjectType, subjectId, kinds, refreshKey, onChanged }: { subjectType: "proposal" | "project"; subjectId: string; kinds?: string[]; refreshKey?: string; onChanged?: () => void }) {
  const { t, tf } = useI18n();
  const [submissions, setSubmissions] = useState<ApprovalSubmission[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const statusRef = useRef<HTMLParagraphElement>(null);

  // Nút vừa bấm biến mất sau khi chuyển bước; đưa focus về thông báo để người dùng bàn phím không bị đẩy về đầu trang.
  useEffect(() => {
    if (message && document.activeElement === document.body) statusRef.current?.focus();
  }, [message, submissions]);

  const kindFilter = kinds?.join(",") ?? "";
  const reload = useCallback(async () => {
    try {
      const list = (await loadSubjectSubmissions(subjectType, subjectId)).submissions;
      setSubmissions(kindFilter ? list.filter((item) => kinds!.includes(item.kind)) : list);
    } catch {
      setSubmissions(null);
    }
  }, [subjectType, subjectId, kindFilter]);

  useEffect(() => { void reload(); }, [reload, refreshKey]);

  async function act(item: ApprovalSubmission, kind: "advance" | "return") {
    const note = (notes[item.id] ?? "").trim();
    if (kind === "return" && !note) { setError(t("Nhập lý do trả lại.")); return; }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await (kind === "advance" ? advanceSubmission(item, note) : returnSubmission(item, note));
      setNotes((current) => ({ ...current, [item.id]: "" }));
      await reload();
      setMessage(kind === "advance" ? t("Đã chuyển tờ trình sang bước tiếp theo.") : t("Đã trả lại tờ trình cho người lập."));
      onChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Không xử lý được tờ trình."));
      await reload();
    } finally {
      setBusy(false);
    }
  }

  if (!submissions?.length) return null;

  const status = (item: ApprovalSubmission, idPrefix: string) => (
    <>
      <span className="record-title">{item.status === "PENDING" ? item.stageLabel : item.statusLabel}</span>
      {item.status !== "PENDING" && item.status !== "APPROVED" && item.lastNote ? <span className="record-meta">{tf("Lý do: {note}", { note: item.lastNote })}</span> : null}
      {item.actions.advance || item.actions.return ? (
        <div>
          <label className="record-meta" htmlFor={`${idPrefix}-${item.id}`}>{t("Ghi chú / lý do trả lại")}</label>
          <textarea id={`${idPrefix}-${item.id}`} value={notes[item.id] ?? ""} maxLength={2000} disabled={busy} onChange={(event) => setNotes({ ...notes, [item.id]: event.target.value })} />
          {item.actions.advance ? <button type="button" className="button" disabled={busy} onClick={() => void act(item, "advance")}>{item.stage === "BOARD_REVIEW" ? t("Chuyển Trưởng phòng") : t("Trình Ban giám đốc")}</button> : null}
          {item.actions.return ? <button type="button" className="button secondary" disabled={busy} onClick={() => void act(item, "return")}>{t("Trả lại người lập")}</button> : null}
        </div>
      ) : null}
    </>
  );
  const steps = (item: ApprovalSubmission) => item.steps.map((step, index) => (
    <span key={index} className="record-meta" style={{ display: "block" }}>
      {new Date(step.createdAt).toLocaleString("vi-VN")} · {ACTION_LABELS[step.action] ? t(ACTION_LABELS[step.action]) : step.action} · {step.actorName}{step.note ? ` — ${step.note}` : ""}
    </span>
  ));

  // Tuyến xử lý của từng tờ trình: bước đang giữ được in đậm, bước cuối ghi đúng chức danh người ký.
  const route = (item: ApprovalSubmission) => (
    <span className="record-meta" style={{ display: "block" }}>
      {[["", item.submittedByName], ["BOARD_REVIEW", t("Trưởng ban")], ["HEAD_REVIEW", t("Trưởng phòng")], ["LEADERSHIP", item.signerLabel]].map(([stage, label], index) => (
        <span key={stage}>{index ? " → " : ""}{item.status === "PENDING" && item.stage === stage ? <strong aria-current="step">{label}</strong> : label}</span>
      ))}
    </span>
  );

  return (
    <SectionCard title={t("Tờ trình qua Phòng KHQS")} subtitle={t("Người lập → Trưởng ban QLKH → Trưởng phòng KHQS → Ban giám đốc")}>
      {error ? <p role="alert" className="field-error">{error}</p> : null}
      {message ? <p className="state-message success" role="status" ref={statusRef} tabIndex={-1}>{message}</p> : null}
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr><th>{t("Thủ tục")}</th><th>{t("Tình trạng")}</th><th>{t("Diễn biến")}</th></tr>
          </thead>
          <tbody>
            {submissions.map((item) => (
              <tr key={item.id}>
                <td>
                  <span className="record-title">{item.kindLabel}</span>
                  <span className="record-meta">{tf("Người ký: {signer} · Người lập: {creator}", { signer: item.signerLabel, creator: item.submittedByName })}</span>
                  {route(item)}
                </td>
                <td>{status(item, "approval-note")}</td>
                <td>{steps(item)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mobile-list">
        {submissions.map((item) => (
          <article className="list-card" key={item.id}>
            <span className="record-title">{item.kindLabel}</span>
            <span className="record-meta">{tf("Người ký: {signer} · Người lập: {creator}", { signer: item.signerLabel, creator: item.submittedByName })}</span>
            {route(item)}
            {status(item, "approval-note-mobile")}
            <div>{steps(item)}</div>
          </article>
        ))}
      </div>
    </SectionCard>
  );
}
