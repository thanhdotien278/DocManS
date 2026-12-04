"use client";

import type { DocumentRealtimeLogEntry, DocumentRealtimeStatus } from "@/lib/document-realtime";
import { useI18n } from "@/lib/i18n";

const STATUS_META: Record<DocumentRealtimeStatus, { tone: string; label: string }> = {
  live: { tone: "success", label: "Trực tiếp (Real-time)" },
  reconnecting: { tone: "warning", label: "Đang kết nối lại" },
  connecting: { tone: "info", label: "Đang kết nối..." },
  closed: { tone: "neutral", label: "Đã ngắt kết nối" }
};

function formatRealtimeTime(value: string, lang: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString(lang === "en" ? "en-US" : "vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

export function DocumentRealtimeBadge({ status }: { status: DocumentRealtimeStatus }) {
  const { t, tf } = useI18n();
  const meta = STATUS_META[status];
  const labelText = t(meta.label);
  return (
    <span
      className={`status-badge realtime-status-badge ${meta.tone}`}
      role="status"
      aria-label={tf("Trạng thái đồng bộ thời gian thực: {status}", { status: labelText })}
    >
      <span className={`realtime-dot ${status}`} aria-hidden="true" />
      {labelText}
    </span>
  );
}

export function DocumentRealtimeBanner({
  logs,
  onDismiss
}: {
  logs: DocumentRealtimeLogEntry[];
  onDismiss: () => void;
}) {
  const { t, tf, lang } = useI18n();
  if (logs.length === 0) return null;
  const latest = logs[0];
  return (
    <div className="state-message realtime-banner" role="status" aria-live="polite">
      <div className="realtime-banner-head">
        <strong>{tf("Vừa có cập nhật mới: {summary}", { summary: latest.summary })}</strong>
        <button className="button" type="button" onClick={onDismiss}>
          {t("Ẩn thông báo")}
        </button>
      </div>
      <ul className="realtime-log-list" aria-label={t("Nhật ký thay đổi trong phiên")}>
        {logs.map((entry) => (
          <li key={entry.eventId}>
            <span className="realtime-log-time">{formatRealtimeTime(entry.occurredAt, lang)}</span>
            {" · "}
            <span>{entry.summary}</span>
            {entry.actorName ? <span className="realtime-log-actor"> · {entry.actorName}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
