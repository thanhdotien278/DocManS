"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Download, ExternalLink } from "lucide-react";
import { DocumentRealtimeBadge, DocumentRealtimeBanner } from "@/components/documents/document-realtime-status";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import {
  appendDocumentRealtimeLog,
  describeDocumentRealtimeEvent,
  useDocumentRealtime,
  type DocumentRealtimeEvent,
  type DocumentRealtimeLogEntry
} from "@/lib/document-realtime";
import { useI18n } from "@/lib/i18n";
import {
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  formatRelatedFileSize,
  formatRelatedIssuedDate,
  getRelatedDocumentDownloadUrl,
  listRelatedDocuments,
  relatedFileBadge,
  type DocumentKind,
  type ListRelatedDocumentsParams,
  type RelatedDocumentEntityType,
  type RelatedDocumentItem
} from "@/lib/related-documents-api";

const ENTITY_FILTER_OPTIONS: Array<{ value: RelatedDocumentEntityType; label: string }> = [
  { value: "approved_project", label: "Đề tài thực hiện" },
  { value: "research_proposal", label: "Hồ sơ đề xuất" },
  { value: "scientific_conference", label: "Hội nghị khoa học" }
];

const ENTITY_BADGE_LABELS: Record<RelatedDocumentEntityType, string> = {
  approved_project: "Đề tài|relatedEntity",
  research_proposal: "Hồ sơ|relatedEntity",
  scientific_conference: "Hội nghị|relatedEntity"
};

function safeEntityHref(link?: string | null) {
  if (!link) return null;
  return /^\/(?![\\/])[^\r\n\t\0]*$/.test(link) ? link : null;
}

/** Bảng tra cứu tập trung văn bản liên quan của đề tài, hồ sơ đề xuất và hội nghị trên `/documents`. */
export function RelatedDocumentsDirectory() {
  const { t, tf } = useI18n();

  const [documents, setDocuments] = useState<RelatedDocumentItem[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pageError, setPageError] = useState("");
  const [entityType, setEntityType] = useState<RelatedDocumentEntityType | "ALL">("ALL");
  const [documentKind, setDocumentKind] = useState<DocumentKind | "ALL">("ALL");
  const [search, setSearch] = useState("");
  const [realtimeLogs, setRealtimeLogs] = useState<DocumentRealtimeLogEntry[]>([]);

  const requestIdRef = useRef(0);
  const lastFetchedFilterKey = useRef<string | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const realtimeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasLoadedRef = useRef(false);
  const translatorRef = useRef({ t, tf });
  translatorRef.current = { t, tf };
  const entityTypeFilterRef = useRef(entityType);
  entityTypeFilterRef.current = entityType;

  const clearPendingDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const clearRealtimeDebounce = useCallback(() => {
    if (realtimeDebounceRef.current !== null) {
      clearTimeout(realtimeDebounceRef.current);
      realtimeDebounceRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      clearPendingDebounce();
      clearRealtimeDebounce();
      lastFetchedFilterKey.current = null;
    };
  }, [clearPendingDebounce, clearRealtimeDebounce]);

  const buildFilters = useCallback((): ListRelatedDocumentsParams => {
    return {
      entityType: entityType === "ALL" ? undefined : entityType,
      documentKind: documentKind === "ALL" ? undefined : documentKind,
      search: search.trim() || undefined
    };
  }, [entityType, documentKind, search]);

  const refresh = useCallback(
    async (filters?: ListRelatedDocumentsParams) => {
      clearPendingDebounce();
      clearRealtimeDebounce();
      const activeFilters = filters ?? buildFilters();
      lastFetchedFilterKey.current = JSON.stringify(activeFilters);
      requestIdRef.current += 1;
      const reqId = requestIdRef.current;
      setPageError("");
      setState((current) => (current === "error" ? "loading" : current));
      if (hasLoadedRef.current) setIsRefreshing(true);

      try {
        const items = await listRelatedDocuments(activeFilters);
        if (requestIdRef.current !== reqId) return;
        hasLoadedRef.current = true;
        setDocuments(items);
        setIsRefreshing(false);
        setPageError("");
        setState("ready");
      } catch (error) {
        if (requestIdRef.current !== reqId) return;
        lastFetchedFilterKey.current = "";
        setIsRefreshing(false);
        const message = error instanceof Error ? error.message.trim() : "";
        setPageError(message || "Không thể tải danh sách văn bản liên quan.");
        setState("error");
      }
    },
    [buildFilters, clearPendingDebounce, clearRealtimeDebounce]
  );

  const latestRefreshRef = useRef(refresh);
  latestRefreshRef.current = refresh;
  const wasReconnectingRef = useRef(false);

  const handleRealtimeEvent = useCallback((event: DocumentRealtimeEvent) => {
    if (event.type !== "related_document.changed") return;
    if (entityTypeFilterRef.current !== "ALL" && event.entityType !== entityTypeFilterRef.current) {
      return;
    }
    const { t: translate, tf: translateFmt } = translatorRef.current;
    const summary = describeDocumentRealtimeEvent(event, translate, translateFmt);
    setRealtimeLogs((prev) => appendDocumentRealtimeLog(prev, event, summary));
    if (realtimeDebounceRef.current !== null) {
      clearTimeout(realtimeDebounceRef.current);
    }
    realtimeDebounceRef.current = setTimeout(() => {
      realtimeDebounceRef.current = null;
      void latestRefreshRef.current();
    }, 300);
  }, []);

  const { status: realtimeStatus } = useDocumentRealtime({
    enabled: true,
    scopes: ["related_document"],
    onEvent: handleRealtimeEvent
  });

  useEffect(() => {
    if (realtimeStatus === "reconnecting") {
      wasReconnectingRef.current = true;
    } else if (realtimeStatus === "live" && wasReconnectingRef.current) {
      wasReconnectingRef.current = false;
      void latestRefreshRef.current();
    }
  }, [realtimeStatus]);

  useEffect(() => {
    const filters = buildFilters();
    const filterKey = JSON.stringify(filters);
    if (lastFetchedFilterKey.current === filterKey) return;
    if (lastFetchedFilterKey.current === null) {
      void refresh(filters);
      return;
    }
    clearPendingDebounce();
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void refresh(filters);
    }, 250);
    return () => {
      clearPendingDebounce();
    };
  }, [buildFilters, clearPendingDebounce, refresh]);

  const hasActiveFilters = entityType !== "ALL" || documentKind !== "ALL" || Boolean(search.trim());

  function clearFilters() {
    setEntityType("ALL");
    setDocumentKind("ALL");
    setSearch("");
  }

  return (
    <SectionCard
      title="Văn bản Đề tài & Hội nghị"
      subtitle="Tra cứu tập trung các quyết định, kế hoạch, hợp đồng, thông báo, biên bản gắn với đề tài, hồ sơ đề xuất và hội nghị thuộc phạm vi truy cập của bạn."
      action={<DocumentRealtimeBadge status={realtimeStatus} />}
    >
      <DocumentRealtimeBanner logs={realtimeLogs} onDismiss={() => setRealtimeLogs([])} />
      <div className="filter-bar">
        <label className="filter-field">
          <span>{t("Tìm kiếm")}</span>
          <input
            type="search"
            maxLength={200}
            placeholder={t("Tìm theo số hiệu, tên văn bản, cơ quan ban hành...")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label className="filter-field">
          <span>{t("Loại đối tượng|relatedDoc")}</span>
          <select
            aria-label={t("Loại đối tượng|relatedDoc")}
            value={entityType}
            onChange={(event) => setEntityType(event.target.value as RelatedDocumentEntityType | "ALL")}
          >
            <option value="ALL">{t("Tất cả")}</option>
            {ENTITY_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.label)}
              </option>
            ))}
          </select>
        </label>
        <label className="filter-field">
          <span>{t("Loại văn bản")}</span>
          <select
            aria-label={t("Loại văn bản")}
            value={documentKind}
            onChange={(event) => setDocumentKind(event.target.value as DocumentKind | "ALL")}
          >
            <option value="ALL">{t("Tất cả")}</option>
            {DOCUMENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`${DOCUMENT_KIND_LABELS[kind]}|docKind`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {state === "ready" || hasActiveFilters ? (
        <div className="filter-summary">
          <span role="status">
            {state === "ready" && !(isRefreshing && documents.length === 0)
              ? tf("{count} văn bản", { count: documents.length })
              : ""}
          </span>
          {hasActiveFilters ? (
            <button className="button" type="button" onClick={clearFilters}>
              {t("Xóa bộ lọc")}
            </button>
          ) : null}
        </div>
      ) : null}

      {pageError ? (
        <p className="state-message error" role="alert">
          {t(pageError)}{" "}
          {state === "error" ? (
            <button
              className="button"
              type="button"
              onClick={() => {
                setPageError("");
                setState("loading");
                void refresh();
              }}
            >
              {t("Thử lại")}
            </button>
          ) : null}
        </p>
      ) : null}

      {state === "loading" ? (
        <p className="state-message" role="status">{t("Đang tải văn bản liên quan...")}</p>
      ) : null}

      {state === "ready" && isRefreshing && documents.length > 0 ? (
        <p className="state-message" role="status">{t("Đang lọc văn bản liên quan...")}</p>
      ) : null}

      {state === "ready" && documents.length === 0 ? (
        <EmptyState
          title={
            isRefreshing
              ? "Đang lọc"
              : hasActiveFilters
                ? "Không tìm thấy văn bản liên quan phù hợp"
                : "Chưa có văn bản liên quan"
          }
          message={
            isRefreshing
              ? "Đang lọc văn bản liên quan..."
              : hasActiveFilters
                ? "Không có văn bản đề tài hoặc hội nghị nào khớp với bộ lọc hiện tại."
                : "Chưa có văn bản nào được gắn với các đề tài, hồ sơ đề xuất hoặc hội nghị thuộc phạm vi truy cập của bạn."
          }
        />
      ) : null}

      {state === "ready" && documents.length > 0 ? (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách văn bản Đề tài & Hội nghị")}>
          <table className="data-table">
            <thead>
              <tr>
                <th>{t("TT")}</th>
                <th>{t("Số hiệu")}</th>
                <th>{t("Tên văn bản")}</th>
                <th>{t("Loại văn bản")}</th>
                <th>{t("Đối tượng liên kết")}</th>
                <th>{t("Ngày ban hành")}</th>
                <th>{t("Tệp / Nguồn")}</th>
                <th>{t("Thao tác")}</th>
              </tr>
            </thead>
            <tbody>
              {documents.map((item, index) => {
                const activeFile = item.sourceMode === "SCIENTIFIC_DOCUMENT" ? item.scientificDocument : item.fileRecord;
                const canDownload = Boolean(activeFile);
                const badge = activeFile ? relatedFileBadge(activeFile.fileName) : null;
                const kindLabel = DOCUMENT_KIND_LABELS[item.documentKind] ?? item.documentKind;
                const entityBadgeLabel = ENTITY_BADGE_LABELS[item.entityType] ?? item.entityType;
                const entityHref = safeEntityHref(item.entityLink);
                return (
                  <tr key={item.id}>
                    <td>{index + 1}</td>
                    <td>
                      <span className="doc-number">{item.documentNumber || "—"}</span>
                    </td>
                    <td>
                      {canDownload ? (
                        <a
                          className="doc-link"
                          href={getRelatedDocumentDownloadUrl(item.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t("Tải văn bản này về")}
                        >
                          {item.title}
                          <Download size={12} aria-hidden="true" />
                        </a>
                      ) : (
                        <strong>{item.title}</strong>
                      )}
                      {item.note ? <p className="doc-description">{item.note}</p> : null}
                      {item.issuingAuthority ? <span className="record-meta">{item.issuingAuthority}</span> : null}
                      {item.sourceMode === "SCIENTIFIC_DOCUMENT" && item.scientificDocument ? (
                        <span className="record-meta">
                          {item.scientificDocument.documentNumber} — {item.scientificDocument.title}
                        </span>
                      ) : null}
                      {item.sourceMode === "SCIENTIFIC_DOCUMENT" && item.scientificDocument?.status === "INACTIVE" ? (
                        <div style={{ marginTop: 4 }}>
                          <span className="status-badge danger">{t("Kho: hết hiệu lực")}</span>
                        </div>
                      ) : null}
                      {!canDownload ? (
                        <span className="record-meta">{t("Văn bản gốc hiện không còn hiệu lực hoặc đã bị gỡ.")}</span>
                      ) : null}
                    </td>
                    <td>
                      <span className="status-badge info">{t(`${kindLabel}|docKind`)}</span>
                    </td>
                    <td>
                      <div>
                        <span className="status-badge neutral">{t(entityBadgeLabel)}</span>
                        {item.entityCode ? (
                          <span className="record-meta" style={{ display: "inline", marginLeft: 6 }}>
                            {item.entityCode}
                          </span>
                        ) : null}
                      </div>
                      <div style={{ marginTop: 4 }}>
                        {entityHref ? (
                          <Link className="doc-link" href={entityHref}>
                            {item.entityTitle || item.entityCode || item.entityId}
                            <ExternalLink size={12} aria-hidden="true" />
                          </Link>
                        ) : (
                          <strong>{item.entityTitle || item.entityCode || item.entityId}</strong>
                        )}
                      </div>
                    </td>
                    <td>{formatRelatedIssuedDate(item.issuedDate)}</td>
                    <td>
                      <span className={`status-badge ${item.sourceMode === "SCIENTIFIC_DOCUMENT" ? "info" : "neutral"}`}>
                        {t(item.sourceMode === "SCIENTIFIC_DOCUMENT" ? "Kho văn bản" : "Tệp đính kèm")}
                      </span>
                      {activeFile && badge ? (
                        <div style={{ marginTop: 6 }}>
                          <span className={`file-type ${badge.tone}`}>{badge.label}</span>
                          <span className="file-size">{formatRelatedFileSize(activeFile.fileSize)}</span>
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div className="row-actions">
                        {canDownload ? (
                          <a
                            className="button"
                            href={getRelatedDocumentDownloadUrl(item.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={t("Tải văn bản này về")}
                          >
                            <Download size={14} aria-hidden="true" />
                            {t("Tải về")}
                          </a>
                        ) : (
                          <span className="record-meta">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </SectionCard>
  );
}
