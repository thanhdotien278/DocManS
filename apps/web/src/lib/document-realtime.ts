"use client";

import { useEffect, useRef, useState } from "react";
import { NOTIFICATIONS_CHANGED_EVENT } from "@/lib/notifications-api";
import { getApiBaseUrl } from "@/lib/session";

export type DocumentRealtimeScope = "scientific_document" | "related_document" | "entity_file";

export type DocumentRealtimeEventType = "document.changed" | "related_document.changed" | "entity_file.changed";

export type DocumentRealtimeStatus = "connecting" | "live" | "reconnecting" | "closed";

export type DocumentChangedEvent = {
  eventId: string;
  type: "document.changed";
  scope: "scientific_document";
  entityType: "scientific_document";
  entityId: string;
  documentId: string;
  action: "created" | "updated" | "status_changed" | "deleted" | "removed";
  title?: string;
  category?: string;
  status?: string;
  actorId?: string;
  actorName?: string;
  occurredAt: string;
};

export type RelatedDocumentChangedEvent = {
  eventId: string;
  type: "related_document.changed";
  scope: "related_document";
  entityType: "approved_project" | "research_proposal" | "scientific_conference";
  entityId: string;
  documentId: string;
  action: "created" | "updated" | "deleted";
  title: string;
  documentKind: string;
  status?: string;
  actorId?: string;
  actorName?: string;
  occurredAt: string;
};

export type EntityFileChangedEvent = {
  eventId: string;
  type: "entity_file.changed";
  scope: "entity_file";
  entityType: "approved_project" | "research_proposal" | "scientific_conference" | "ethics_dossier" | "acceptance_dossier";
  entityId: string;
  documentId: string;
  action: "created" | "updated" | "deleted";
  title?: string;
  fileName?: string;
  status?: string;
  actorId?: string;
  actorName?: string;
  occurredAt: string;
};

export type DocumentRealtimeEvent = DocumentChangedEvent | RelatedDocumentChangedEvent | EntityFileChangedEvent;

export type UseDocumentRealtimeOptions = {
  enabled?: boolean;
  scopes?: DocumentRealtimeScope[];
  entityType?: string;
  entityId?: string;
  onEvent: (event: DocumentRealtimeEvent) => void;
};

export type DocumentRealtimeLogEntry = {
  eventId: string;
  type: DocumentRealtimeEventType;
  summary: string;
  actorName?: string;
  occurredAt: string;
};

export const DOCUMENT_REALTIME_BASE_DELAY_MS = 1000;
export const DOCUMENT_REALTIME_MAX_DELAY_MS = 30_000;
export const DOCUMENT_REALTIME_MAX_RECONNECT_ATTEMPTS = 8;
export const DOCUMENT_REALTIME_LOG_LIMIT = 5;
const SEEN_EVENT_IDS_LIMIT = 200;

type TimeoutHandle = number | ReturnType<typeof setTimeout>;

function resolveEventSourceConstructor(): typeof EventSource | undefined {
  if (typeof window !== "undefined" && typeof window.EventSource === "function") {
    return window.EventSource;
  }
  if (typeof EventSource === "function") {
    return EventSource;
  }
  return undefined;
}

function scheduleTimeout(callback: () => void, delayMs: number): TimeoutHandle {
  if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
    return window.setTimeout(callback, delayMs);
  }
  return setTimeout(callback, delayMs);
}

function cancelTimeout(handle: TimeoutHandle) {
  if (typeof window !== "undefined" && typeof window.clearTimeout === "function") {
    window.clearTimeout(handle as number);
    return;
  }
  clearTimeout(handle);
}

function dispatchNotificationsChanged() {
  const target = typeof window !== "undefined" ? window : globalThis;
  if (typeof target?.dispatchEvent === "function" && typeof Event === "function") {
    target.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
  }
}

const OPTIONAL_STRING_FIELDS = ["title", "fileName", "actorName", "category", "status", "actorId", "documentKind"] as const;

export function isDocumentRealtimeEvent(value: unknown): value is DocumentRealtimeEvent {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  const type = candidate.type;
  const scope = candidate.scope;
  const validPair =
    (type === "document.changed" && scope === "scientific_document") ||
    (type === "related_document.changed" && scope === "related_document") ||
    (type === "entity_file.changed" && scope === "entity_file");
  if (!validPair) return false;
  if (
    typeof candidate.eventId !== "string" ||
    candidate.eventId.trim().length === 0 ||
    typeof candidate.entityType !== "string" ||
    typeof candidate.entityId !== "string" ||
    typeof candidate.documentId !== "string" ||
    typeof candidate.action !== "string" ||
    typeof candidate.occurredAt !== "string"
  ) {
    return false;
  }
  return OPTIONAL_STRING_FIELDS.every((field) => candidate[field] === undefined || typeof candidate[field] === "string");
}

export function describeDocumentRealtimeEvent(
  event: DocumentRealtimeEvent,
  t: (vi: string) => string,
  tf: (vi: string, vars: Record<string, string | number>) => string
): string {
  if (event.type === "document.changed") {
    if (event.action === "removed") {
      return t("Một văn bản đã ngừng hiệu lực hoặc bị gỡ khỏi danh sách.");
    }
    const label = event.title?.trim() || t("Văn bản");
    if (event.action === "deleted") return tf("Đã xóa văn bản: {title}", { title: label });
    if (event.action === "status_changed") return tf("Đã cập nhật hiệu lực văn bản: {title}", { title: label });
    if (event.action === "created") return tf("Vừa ban hành văn bản mới: {title}", { title: label });
    return tf("Vừa cập nhật văn bản: {title}", { title: label });
  }

  if (event.type === "related_document.changed") {
    const label = event.title?.trim() || t("Văn bản");
    if (event.action === "deleted") return tf("Đã xóa văn bản liên quan: {title}", { title: label });
    if (event.action === "created") return tf("Vừa thêm văn bản liên quan: {title}", { title: label });
    return tf("Vừa cập nhật văn bản liên quan: {title}", { title: label });
  }

  const fileLabel = event.title?.trim() || event.fileName?.trim() || t("Tệp đính kèm");
  if (event.action === "deleted") return tf("Đã xóa tệp: {title}", { title: fileLabel });
  if (event.action === "created") return tf("Vừa tải lên tệp mới: {title}", { title: fileLabel });
  return tf("Vừa cập nhật tệp: {title}", { title: fileLabel });
}

export function appendDocumentRealtimeLog(
  logs: DocumentRealtimeLogEntry[],
  event: DocumentRealtimeEvent,
  summary: string,
  limit = DOCUMENT_REALTIME_LOG_LIMIT
): DocumentRealtimeLogEntry[] {
  if (event.eventId && logs.some((entry) => entry.eventId === event.eventId)) {
    return logs;
  }
  const next: DocumentRealtimeLogEntry = {
    eventId: event.eventId,
    type: event.type,
    summary,
    actorName: event.actorName?.trim() || undefined,
    occurredAt: event.occurredAt
  };
  return [next, ...logs].slice(0, limit);
}

/**
 * Kết nối kênh SSE `GET /api/v1/documents/stream` với cookie phiên, tự lọc theo scope/thực thể,
 * đồng bộ thông báo trên thanh đầu trang và tự reconnect theo exponential backoff khi mất kết nối tạm thời.
 */
export function useDocumentRealtime(options: UseDocumentRealtimeOptions): { status: DocumentRealtimeStatus } {
  const enabled = options.enabled ?? true;
  const scopeKey = (options.scopes ?? []).join(",");
  const entityType = options.entityType;
  const entityId = options.entityId;
  const [status, setStatus] = useState<DocumentRealtimeStatus>(enabled ? "connecting" : "closed");

  const optionsRef = useRef(options);
  optionsRef.current = options;
  const sourceRef = useRef<EventSource | null>(null);
  const reconnectAttemptRef = useRef(0);
  const seenEventIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled) {
      setStatus("closed");
      return;
    }

    const EventSourceCtor = resolveEventSourceConstructor();
    if (!EventSourceCtor) {
      setStatus("closed");
      return;
    }

    let disposed = false;
    let isClosed = false;
    let reconnectTimer: TimeoutHandle | null = null;
    reconnectAttemptRef.current = 0;

    const clearTimer = () => {
      if (reconnectTimer !== null) {
        cancelTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeSource = (es: EventSource | null, detach?: () => void) => {
      detach?.();
      if (es) {
        try {
          es.close();
        } catch {
          // Bỏ qua lỗi khi đóng kết nối đã ngắt.
        }
      }
      if (sourceRef.current === es) {
        sourceRef.current = null;
      }
    };

    let activeDetach: (() => void) | undefined;

    const scheduleReconnect = () => {
      if (disposed) return;
      clearTimer();
      const attempt = reconnectAttemptRef.current;
      if (attempt >= DOCUMENT_REALTIME_MAX_RECONNECT_ATTEMPTS) {
        isClosed = true;
        setStatus("closed");
        return;
      }
      reconnectAttemptRef.current = attempt + 1;
      isClosed = false;
      setStatus("reconnecting");
      const delayMs = Math.min(DOCUMENT_REALTIME_MAX_DELAY_MS, DOCUMENT_REALTIME_BASE_DELAY_MS * 2 ** attempt);
      reconnectTimer = scheduleTimeout(() => {
        reconnectTimer = null;
        if (!disposed) {
          connect();
        }
      }, delayMs);
    };

    const connect = () => {
      if (disposed) return;
      isClosed = false;
      setStatus(reconnectAttemptRef.current > 0 ? "reconnecting" : "connecting");

      let es: EventSource;
      try {
        es = new EventSourceCtor(`${getApiBaseUrl()}/documents/stream`, { withCredentials: true });
      } catch {
        scheduleReconnect();
        return;
      }

      sourceRef.current = es;

      const onConnected = () => {
        if (disposed || sourceRef.current !== es) return;
        reconnectAttemptRef.current = 0;
        isClosed = false;
        setStatus("live");
      };

      const onHeartbeat = () => {
        if (disposed || sourceRef.current !== es) return;
        reconnectAttemptRef.current = 0;
        isClosed = false;
        setStatus((current) => (current === "live" ? current : "live"));
      };

      const onRealtimeMessage = (raw: Event) => {
        if (disposed || sourceRef.current !== es) return;
        const messageEvent = raw as MessageEvent;
        if (typeof messageEvent.data !== "string" || !messageEvent.data.trim()) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(messageEvent.data);
        } catch {
          return;
        }
        if (!isDocumentRealtimeEvent(parsed)) return;

        if (seenEventIdsRef.current.has(parsed.eventId)) return;
        seenEventIdsRef.current.add(parsed.eventId);
        if (seenEventIdsRef.current.size > SEEN_EVENT_IDS_LIMIT) {
          const oldest = seenEventIdsRef.current.values().next().value;
          if (oldest) seenEventIdsRef.current.delete(oldest);
        }

        const current = optionsRef.current;
        if (current.scopes && !current.scopes.includes(parsed.scope)) return;
        const expectedEntityType = current.entityType?.trim();
        if (expectedEntityType && parsed.entityType !== expectedEntityType) return;
        const expectedEntityId = current.entityId?.trim();
        if (expectedEntityId && parsed.entityId !== expectedEntityId) return;

        current.onEvent(parsed);
        dispatchNotificationsChanged();
      };

      const onError = () => {
        if (disposed || sourceRef.current !== es) return;
        closeSource(es, detach);
        scheduleReconnect();
      };

      const detach = () => {
        es.removeEventListener("connected", onConnected);
        es.removeEventListener("heartbeat", onHeartbeat);
        es.removeEventListener("document.changed", onRealtimeMessage);
        es.removeEventListener("related_document.changed", onRealtimeMessage);
        es.removeEventListener("entity_file.changed", onRealtimeMessage);
        es.removeEventListener("error", onError);
      };

      activeDetach = detach;
      es.addEventListener("connected", onConnected);
      es.addEventListener("heartbeat", onHeartbeat);
      es.addEventListener("document.changed", onRealtimeMessage);
      es.addEventListener("related_document.changed", onRealtimeMessage);
      es.addEventListener("entity_file.changed", onRealtimeMessage);
      es.addEventListener("error", onError);
    };

    const eventTarget = typeof window !== "undefined" ? window : globalThis;
    const onOnline = () => {
      if (disposed || !isClosed) return;
      reconnectAttemptRef.current = 0;
      connect();
    };
    if (typeof eventTarget?.addEventListener === "function") {
      eventTarget.addEventListener("online", onOnline);
    }

    connect();

    return () => {
      disposed = true;
      clearTimer();
      if (typeof eventTarget?.removeEventListener === "function") {
        eventTarget.removeEventListener("online", onOnline);
      }
      closeSource(sourceRef.current, activeDetach);
      activeDetach = undefined;
    };
  }, [enabled, scopeKey, entityType, entityId]);

  return { status };
}
