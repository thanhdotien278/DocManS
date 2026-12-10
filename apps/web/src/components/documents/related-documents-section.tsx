"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Link2, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { DocumentRealtimeBadge, DocumentRealtimeBanner } from "@/components/documents/document-realtime-status";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import {
  appendDocumentRealtimeLog,
  describeDocumentRealtimeEvent,
  useDocumentRealtime,
  type DocumentRealtimeEvent,
  type DocumentRealtimeLogEntry,
  type EntityFileChangedEvent
} from "@/lib/document-realtime";
import { useI18n } from "@/lib/i18n";
import {
  createRelatedDocumentFromFile,
  createRelatedDocumentFromLink,
  deleteRelatedDocument,
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  formatRelatedFileSize,
  formatRelatedIssuedDate,
  getRelatedDocumentDownloadUrl,
  listRelatedDocuments,
  relatedFileBadge,
  updateRelatedDocument,
  type DocumentKind,
  type RelatedDocumentEntityType,
  type RelatedDocumentItem,
  type RelatedDocumentStatus
} from "@/lib/related-documents-api";
import { listScientificDocuments, type ScientificDocument } from "@/lib/scientific-documents-api";

export type RelatedDocumentsSectionProps = {
  entityType: RelatedDocumentEntityType;
  entityId: string;
  title?: string;
  subtitle?: string;
  canCreate?: boolean;
  onEntityFileChanged?: (event: EntityFileChangedEvent) => void;
};

type FormState =
  | { kind: "create"; mode: "upload" | "library" }
  | { kind: "edit"; document: RelatedDocumentItem };

const DEFAULT_TITLES: Record<RelatedDocumentEntityType, string> = {
  approved_project: "Văn bản liên quan đề tài",
  scientific_conference: "Văn bản liên quan hội nghị",
  research_proposal: "Văn bản liên quan hồ sơ"
};

const DEFAULT_SUBTITLES: Record<RelatedDocumentEntityType, string> = {
  approved_project: "Quyết định giao nhiệm vụ, hợp đồng, kế hoạch, báo cáo, biên bản và văn bản pháp lý gắn với đề tài.",
  scientific_conference: "Kế hoạch tổ chức, quyết định BTC, thông báo, biên bản và văn bản pháp lý liên quan hội nghị.",
  research_proposal: "Quyết định, công văn, kế hoạch và văn bản pháp lý liên quan hồ sơ đề xuất."
};

function safeConfirmName(item: RelatedDocumentItem) {
  return (item.documentNumber ? `${item.documentNumber} - ${item.title}` : item.title).replace(/\s*\|\s*/g, " / ");
}

export function RelatedDocumentsSection({
  entityType,
  entityId,
  title,
  subtitle,
  canCreate = false,
  onEntityFileChanged
}: RelatedDocumentsSectionProps) {
  const { t, tf } = useI18n();
  const confirm = useConfirm();

  const [documents, setDocuments] = useState<RelatedDocumentItem[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [statusFilter, setStatusFilter] = useState<RelatedDocumentStatus>("ACTIVE");
  const [pageError, setPageError] = useState("");
  const [message, setMessage] = useState("");
  const [realtimeLogs, setRealtimeLogs] = useState<DocumentRealtimeLogEntry[]>([]);

  const [form, setForm] = useState<FormState | null>(null);
  const [documentKind, setDocumentKind] = useState<DocumentKind>("DECISION");
  const [docTitle, setDocTitle] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [issuingAuthority, setIssuingAuthority] = useState("");
  const [issuedDate, setIssuedDate] = useState("");
  const [note, setNote] = useState("");
  const [docStatus, setDocStatus] = useState<RelatedDocumentStatus>("ACTIVE");
  const [scientificDocumentId, setScientificDocumentId] = useState("");
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [librarySearch, setLibrarySearch] = useState("");

  const [libraryDocs, setLibraryDocs] = useState<ScientificDocument[]>([]);
  const [libraryState, setLibraryState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [libraryError, setLibraryError] = useState("");

  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});

  const listRequestId = useRef(0);
  const libraryRequestId = useRef(0);
  const statusFilterRef = useRef<RelatedDocumentStatus>(statusFilter);
  statusFilterRef.current = statusFilter;
  const prevEntityRef = useRef({ entityType, entityId });
  const busyIdsRef = useRef(new Set<string>());
  const preservePageErrorRef = useRef(false);
  const kindDirtyRef = useRef(false);
  const autoFillSnapshotRef = useRef<{
    title: string;
    documentNumber: string;
    issuingAuthority: string;
    issuedDate: string;
  } | null>(null);

  function setRowBusy(id: string, busy: boolean) {
    if (busy) busyIdsRef.current.add(id);
    else busyIdsRef.current.delete(id);
    setBusyIds((prev) => {
      if (busy) return { ...prev, [id]: true };
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  useEffect(() => {
    return () => {
      listRequestId.current += 1;
      libraryRequestId.current += 1;
    };
  }, []);

  const refresh = useCallback(
    async (targetStatus: RelatedDocumentStatus = statusFilterRef.current, options?: { preservePageError?: boolean }) => {
      if (!options?.preservePageError) {
        preservePageErrorRef.current = false;
      }
      const trimmedEntityId = entityId.trim();
      if (!trimmedEntityId) {
        listRequestId.current += 1;
        setDocuments([]);
        if (preservePageErrorRef.current) {
          preservePageErrorRef.current = false;
        } else {
          setPageError("");
        }
        setState("ready");
        return;
      }
      listRequestId.current += 1;
      const reqId = listRequestId.current;
      try {
        const items = await listRelatedDocuments({
          entityType,
          entityId: trimmedEntityId,
          status: targetStatus
        });
        if (listRequestId.current !== reqId) return;
        setDocuments(items);
        if (preservePageErrorRef.current) {
          preservePageErrorRef.current = false;
        } else {
          setPageError("");
        }
        setState("ready");
      } catch (error) {
        if (listRequestId.current !== reqId) return;
        preservePageErrorRef.current = false;
        setMessage("");
        setPageError(error instanceof Error ? error.message : "Không thể tải danh sách văn bản liên quan.");
        setState("error");
      }
    },
    [entityType, entityId]
  );

  const closeForm = useCallback(() => {
    libraryRequestId.current += 1;
    setLibraryState((current) => (current === "loading" ? "idle" : current));
    setForm(null);
    setFormError("");
  }, []);

  useEffect(() => {
    const entityChanged =
      prevEntityRef.current.entityType !== entityType || prevEntityRef.current.entityId !== entityId;
    prevEntityRef.current = { entityType, entityId };

    if (entityChanged) {
      libraryRequestId.current += 1;
      setLibraryState((current) => (current === "loading" ? "idle" : current));
      setForm(null);
      setFormError("");
      setMessage("");
      setRealtimeLogs([]);
      if (statusFilterRef.current !== "ACTIVE") {
        statusFilterRef.current = "ACTIVE";
        setStatusFilter("ACTIVE");
        return;
      }
    }

    setState("loading");
    setPageError("");
    void refresh(statusFilterRef.current);
  }, [entityType, entityId, statusFilter, refresh]);

  useEffect(() => {
    if (!canCreate && form?.kind === "create") {
      closeForm();
    }
  }, [canCreate, form?.kind, closeForm]);

  const loadLibraryDocuments = useCallback(async () => {
    libraryRequestId.current += 1;
    const reqId = libraryRequestId.current;
    setLibraryState("loading");
    setLibraryError("");
    try {
      const items = await listScientificDocuments({ status: "ACTIVE" });
      if (libraryRequestId.current !== reqId) return;
      setLibraryDocs(items.filter((doc) => doc.status === "ACTIVE"));
      setLibraryState("ready");
    } catch (error) {
      if (libraryRequestId.current !== reqId) return;
      setLibraryError(error instanceof Error ? error.message : "Không tải được danh sách kho văn bản.");
      setLibraryState("error");
    }
  }, []);

  const matchingLibraryDocs = useMemo(() => {
    const term = librarySearch.trim().toLowerCase();
    if (!term) return libraryDocs;
    return libraryDocs.filter((doc) =>
      [doc.documentNumber, doc.title, doc.issuingAuthority ?? ""].some((value) =>
        value.toLowerCase().includes(term)
      )
    );
  }, [libraryDocs, librarySearch]);

  const filteredLibraryDocs = useMemo(() => {
    if (!scientificDocumentId) return matchingLibraryDocs;
    if (matchingLibraryDocs.some((doc) => doc.id === scientificDocumentId)) return matchingLibraryDocs;
    const selected = libraryDocs.find((doc) => doc.id === scientificDocumentId);
    return selected ? [selected, ...matchingLibraryDocs] : matchingLibraryDocs;
  }, [libraryDocs, matchingLibraryDocs, scientificDocumentId]);

  function resetFormFields() {
    setDocumentKind("DECISION");
    setDocTitle("");
    setDocumentNumber("");
    setIssuingAuthority("");
    setIssuedDate("");
    setNote("");
    setDocStatus("ACTIVE");
    setScientificDocumentId("");
    setPickedFile(null);
    setLibrarySearch("");
    setFormError("");
    kindDirtyRef.current = false;
    autoFillSnapshotRef.current = null;
  }

  function openCreateForm() {
    resetFormFields();
    setMessage("");
    setPageError("");
    setForm({ kind: "create", mode: "upload" });
    if (libraryState === "idle" || libraryState === "error") {
      void loadLibraryDocuments();
    }
  }

  function switchCreateMode(mode: "upload" | "library") {
    setForm((current) => (current?.kind === "create" ? { kind: "create", mode } : current));
    setFormError("");
    if (mode !== "upload") setPickedFile(null);
    if (mode === "library" && (libraryState === "idle" || libraryState === "error")) {
      void loadLibraryDocuments();
    }
  }

  function openEditForm(item: RelatedDocumentItem) {
    setFormError("");
    setMessage("");
    setPageError("");
    setDocumentKind(DOCUMENT_KINDS.includes(item.documentKind) ? item.documentKind : "OTHER");
    setDocTitle(item.title);
    setDocumentNumber(item.documentNumber ?? "");
    setIssuingAuthority(item.issuingAuthority ?? "");
    setIssuedDate(item.issuedDate ? item.issuedDate.slice(0, 10) : "");
    setNote(item.note ?? "");
    setDocStatus(item.status === "ARCHIVED" ? "ARCHIVED" : "ACTIVE");
    setScientificDocumentId(item.scientificDocument?.id ?? "");
    setPickedFile(null);
    kindDirtyRef.current = true;
    autoFillSnapshotRef.current = null;
    setForm({ kind: "edit", document: item });
  }

  function handleSelectLibraryDoc(nextId: string) {
    setScientificDocumentId(nextId);
    setFormError("");
    const prev = autoFillSnapshotRef.current;
    const chosen = libraryDocs.find((doc) => doc.id === nextId);
    if (!chosen) {
      if (prev) {
        if (docTitle === prev.title) setDocTitle("");
        if (documentNumber === prev.documentNumber) setDocumentNumber("");
        if (issuingAuthority === prev.issuingAuthority) setIssuingAuthority("");
        if (issuedDate === prev.issuedDate) setIssuedDate("");
      }
      if (!kindDirtyRef.current) setDocumentKind("DECISION");
      autoFillSnapshotRef.current = null;
      return;
    }

    const nextSnapshot = {
      title: chosen.title,
      documentNumber: chosen.documentNumber,
      issuingAuthority: chosen.issuingAuthority ?? "",
      issuedDate: chosen.issuedDate ? chosen.issuedDate.slice(0, 10) : ""
    };

    if (!docTitle.trim() || (prev && docTitle === prev.title)) {
      setDocTitle(nextSnapshot.title);
    }
    if (!documentNumber.trim() || (prev && documentNumber === prev.documentNumber)) {
      setDocumentNumber(nextSnapshot.documentNumber);
    }
    if (!issuingAuthority.trim() || (prev && issuingAuthority === prev.issuingAuthority)) {
      setIssuingAuthority(nextSnapshot.issuingAuthority);
    }
    if (!issuedDate.trim() || (prev && issuedDate === prev.issuedDate)) {
      setIssuedDate(nextSnapshot.issuedDate);
    }
    if (!kindDirtyRef.current) {
      if (chosen.category === "PLAN") setDocumentKind("PLAN");
      else if (chosen.category === "LAW_REGULATION" || chosen.category === "INTERNAL_REGULATION" || chosen.category === "LEGAL_DOCUMENT") {
        setDocumentKind("LEGAL_REFERENCE");
      } else {
        setDocumentKind("DECISION");
      }
    }
    autoFillSnapshotRef.current = nextSnapshot;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || isSubmitting) return;

    const trimmedTitle = docTitle.trim();
    if (!trimmedTitle) {
      setFormError("Vui lòng nhập tên văn bản.");
      return;
    }

    if (form.kind === "create") {
      if (form.mode === "upload") {
        if (!pickedFile || !pickedFile.name) {
          setFormError("Vui lòng chọn tệp văn bản để tải lên.");
          return;
        }
        if (pickedFile.size <= 0) {
          setFormError("Tệp văn bản tải lên không hợp lệ hoặc rỗng.");
          return;
        }
      } else if (!scientificDocumentId.trim()) {
        setFormError("Vui lòng chọn văn bản từ kho chung.");
        return;
      }
    }

    setFormError("");
    setIsSubmitting(true);
    try {
      if (form.kind === "create") {
        if (form.mode === "upload" && pickedFile) {
          const data = new FormData();
          data.set("entityType", entityType);
          data.set("entityId", entityId);
          data.set("documentKind", documentKind);
          data.set("title", trimmedTitle);
          if (documentNumber.trim()) data.set("documentNumber", documentNumber.trim());
          if (issuingAuthority.trim()) data.set("issuingAuthority", issuingAuthority.trim());
          if (issuedDate.trim()) data.set("issuedDate", issuedDate.trim());
          if (note.trim()) data.set("note", note.trim());
          data.set("file", pickedFile);
          await createRelatedDocumentFromFile(data);
        } else {
          await createRelatedDocumentFromLink({
            entityType,
            entityId,
            documentKind,
            title: trimmedTitle,
            scientificDocumentId: scientificDocumentId.trim(),
            ...(documentNumber.trim() ? { documentNumber: documentNumber.trim() } : {}),
            ...(issuingAuthority.trim() ? { issuingAuthority: issuingAuthority.trim() } : {}),
            ...(issuedDate.trim() ? { issuedDate: issuedDate.trim() } : {}),
            ...(note.trim() ? { note: note.trim() } : {})
          });
        }
        setIsSubmitting(false);
        setMessage("Đã thêm văn bản liên quan.");
        closeForm();
        if (statusFilterRef.current !== "ACTIVE") {
          statusFilterRef.current = "ACTIVE";
          setStatusFilter("ACTIVE");
        } else {
          await refresh("ACTIVE");
        }
      } else {
        await updateRelatedDocument(form.document.id, {
          documentKind,
          title: trimmedTitle,
          documentNumber: documentNumber.trim() || null,
          issuingAuthority: issuingAuthority.trim() || null,
          issuedDate: issuedDate.trim() || null,
          note: note.trim() || null,
          status: docStatus
        });
        setIsSubmitting(false);
        setMessage("Đã cập nhật văn bản liên quan.");
        closeForm();
        await refresh();
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Không thể lưu văn bản liên quan.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete(item: RelatedDocumentItem) {
    if (busyIdsRef.current.has(item.id)) return;
    setRowBusy(item.id, true);
    try {
      const accepted = await confirm(
        tf("Xóa văn bản liên quan \"{name}\"?", { name: safeConfirmName(item) }),
        {
          title: "Xác nhận xóa văn bản liên quan",
          confirmLabel: "Xóa văn bản",
          tone: "danger"
        }
      );
      if (!accepted) return;
      setMessage("");
      setPageError("");
      await deleteRelatedDocument(item.id);
      setMessage("Đã xóa văn bản liên quan.");
      await refresh();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Không thể xóa văn bản liên quan.");
    } finally {
      setRowBusy(item.id, false);
    }
  }

  const sectionTitle = title ?? DEFAULT_TITLES[entityType];
  const sectionSubtitle = subtitle ?? DEFAULT_SUBTITLES[entityType];
  const editingDoc = form?.kind === "edit" ? form.document : null;

  const latestRefreshRef = useRef(refresh);
  latestRefreshRef.current = refresh;
  const onEntityFileChangedRef = useRef(onEntityFileChanged);
  onEntityFileChangedRef.current = onEntityFileChanged;
  const closeFormRef = useRef(closeForm);
  closeFormRef.current = closeForm;
  const formEditIdRef = useRef<string | null>(null);
  formEditIdRef.current = form?.kind === "edit" ? form.document.id : null;
  const isSubmittingRef = useRef(isSubmitting);
  isSubmittingRef.current = isSubmitting;
  const wasReconnectingRef = useRef(false);
  const translatorRef = useRef({ t, tf });
  translatorRef.current = { t, tf };

  const handleRealtimeEvent = useCallback((event: DocumentRealtimeEvent) => {
    if (event.type !== "related_document.changed" && event.type !== "entity_file.changed") return;
    const { t: translate, tf: translateFmt } = translatorRef.current;
    const summary = describeDocumentRealtimeEvent(event, translate, translateFmt);
    setRealtimeLogs((prev) => appendDocumentRealtimeLog(prev, event, summary));

    let closedEditForm = false;
    if (
      event.type === "related_document.changed" &&
      event.action === "deleted" &&
      formEditIdRef.current === event.documentId &&
      !isSubmittingRef.current
    ) {
      closeFormRef.current();
      closedEditForm = true;
      preservePageErrorRef.current = true;
      setPageError("Văn bản liên quan đang chỉnh sửa đã bị xóa.");
    }

    void latestRefreshRef.current(statusFilterRef.current, closedEditForm ? { preservePageError: true } : undefined);
    if (event.type === "entity_file.changed") {
      onEntityFileChangedRef.current?.(event);
    }
  }, []);

  const { status: realtimeStatus } = useDocumentRealtime({
    enabled: Boolean(entityId.trim()),
    scopes: ["related_document", "entity_file"],
    entityType,
    entityId,
    onEvent: handleRealtimeEvent
  });

  useEffect(() => {
    if (!entityId.trim()) {
      wasReconnectingRef.current = false;
      return;
    }
    if (realtimeStatus === "reconnecting") {
      wasReconnectingRef.current = true;
    } else if (realtimeStatus === "live" && wasReconnectingRef.current) {
      wasReconnectingRef.current = false;
      void latestRefreshRef.current(statusFilterRef.current, { preservePageError: true });
    }
  }, [entityId, realtimeStatus]);

  return (
    <SectionCard
      title={sectionTitle}
      subtitle={sectionSubtitle}
      action={
        <div className="row-actions">
          <DocumentRealtimeBadge status={realtimeStatus} />
          {canCreate ? (
            <button className="button primary" type="button" onClick={openCreateForm}>
              <Plus size={16} aria-hidden="true" />
              {t("Thêm văn bản liên quan")}
            </button>
          ) : null}
        </div>
      }
    >
      <DocumentRealtimeBanner logs={realtimeLogs} onDismiss={() => setRealtimeLogs([])} />
      {message ? <p className="state-message success" role="status">{t(message)}</p> : null}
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

      <div className="profile-tabs" aria-label={t("Trạng thái")} style={{ marginBottom: 12 }}>
        <button
          className={`button ${statusFilter === "ACTIVE" ? "primary" : ""}`}
          type="button"
          aria-pressed={statusFilter === "ACTIVE"}
          onClick={() => setStatusFilter("ACTIVE")}
        >
          {t("Đang áp dụng|relatedDoc")}
        </button>
        <button
          className={`button ${statusFilter === "ARCHIVED" ? "primary" : ""}`}
          type="button"
          aria-pressed={statusFilter === "ARCHIVED"}
          onClick={() => setStatusFilter("ARCHIVED")}
        >
          {t("Đã lưu trữ")}
        </button>
      </div>

      {state === "loading" ? <p className="state-message" role="status">{t("Đang tải văn bản liên quan...")}</p> : null}

      {state === "ready" && documents.length === 0 ? (
        <EmptyState
          title="Chưa có văn bản liên quan"
          message={
            statusFilter === "ARCHIVED"
              ? "Chưa có văn bản nào ở trạng thái đã lưu trữ."
              : "Chưa có văn bản hoặc tài liệu liên quan nào được gắn cho đối tượng này."
          }
        />
      ) : null}

      {state === "ready" && documents.length > 0 ? (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t(sectionTitle)}>
          <table className="data-table">
            <thead>
              <tr>
                <th>{t("TT")}</th>
                <th>{t("Số hiệu")}</th>
                <th>{t("Tên văn bản")}</th>
                <th>{t("Loại văn bản")}</th>
                <th>{t("Cơ quan ban hành")}</th>
                <th>{t("Ngày ban hành")}</th>
                <th>{t("Nguồn")}</th>
                <th>{t("Thao tác")}</th>
              </tr>
            </thead>
            <tbody>
              {documents.map((item, index) => {
                const activeFile = item.sourceMode === "SCIENTIFIC_DOCUMENT" ? item.scientificDocument : item.fileRecord;
                const canDownload = Boolean(activeFile);
                const badge = activeFile ? relatedFileBadge(activeFile.fileName) : null;
                const isRowBusy = Boolean(busyIds[item.id]);
                const kindLabel = DOCUMENT_KIND_LABELS[item.documentKind] ?? item.documentKind;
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
                    <td>{item.issuingAuthority || "—"}</td>
                    <td>{formatRelatedIssuedDate(item.issuedDate)}</td>
                    <td>
                      <span className={`status-badge ${item.sourceMode === "SCIENTIFIC_DOCUMENT" ? "info" : "neutral"}`}>
                        {t(item.sourceMode === "SCIENTIFIC_DOCUMENT" ? "Kho văn bản" : "Tệp riêng")}
                      </span>
                      {activeFile && badge ? (
                        <div style={{ marginTop: 6 }}>
                          <span className={`file-type ${badge.tone}`}>{badge.label}</span>
                          <span className="file-size">{formatRelatedFileSize(activeFile.fileSize)}</span>
                        </div>
                      ) : null}
                      {item.status === "ARCHIVED" ? (
                        <div style={{ marginTop: 4 }}>
                          <span className="status-badge warning">{t("Đã lưu trữ")}</span>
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
                        ) : null}
                        {item.canEdit ? (
                          <button
                            className="button icon-button"
                            type="button"
                            disabled={isRowBusy}
                            onClick={() => openEditForm(item)}
                            title={t("Chỉnh sửa")}
                            aria-label={tf("Chỉnh sửa {title}", { title: item.title })}
                          >
                            <Pencil size={16} aria-hidden="true" />
                          </button>
                        ) : null}
                        {item.canDelete ? (
                          <button
                            className="button icon-button danger"
                            type="button"
                            disabled={isRowBusy}
                            onClick={() => void handleDelete(item)}
                            title={t("Xóa")}
                            aria-label={tf("Xóa {title}", { title: item.title })}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {form ? (
        <Dialog
          className="form-dialog"
          label={t(editingDoc ? "Chỉnh sửa văn bản liên quan" : "Thêm văn bản liên quan")}
          onClose={() => {
            if (!isSubmitting) closeForm();
          }}
        >
          <SectionCard
            title={editingDoc ? "Chỉnh sửa văn bản liên quan" : "Thêm văn bản liên quan"}
            subtitle={
              editingDoc
                ? "Cập nhật thông tin phân loại và trạng thái văn bản liên quan"
                : "Gắn từ kho văn bản chung hoặc tải lên văn bản hành chính riêng"
            }
            action={
              <button className="button" type="button" onClick={closeForm} disabled={isSubmitting}>
                {t("Đóng")}
              </button>
            }
          >
            <form className="admin-form" onSubmit={(event) => void handleSubmit(event)}>
              {form.kind === "create" ? (
                <div className="profile-tabs" role="group" aria-label={t("Phương thức thêm văn bản")} style={{ flexWrap: "wrap", overflowX: "visible" }}>
                  <button
                    className={`button ${form.mode === "upload" ? "primary" : ""}`}
                    type="button"
                    aria-pressed={form.mode === "upload"}
                    disabled={isSubmitting}
                    onClick={() => switchCreateMode("upload")}
                  >
                    <Upload size={15} aria-hidden="true" />
                    {t("Tải lên tệp văn bản mới")}
                  </button>
                  <button
                    className={`button ${form.mode === "library" ? "primary" : ""}`}
                    type="button"
                    aria-pressed={form.mode === "library"}
                    disabled={isSubmitting}
                    onClick={() => switchCreateMode("library")}
                  >
                    <Link2 size={15} aria-hidden="true" />
                    {t("Gắn văn bản từ kho chung")}
                  </button>
                </div>
              ) : (
                <div className="doc-file-row" style={{ marginTop: 0 }}>
                  <div>
                    <span className={`status-badge ${editingDoc?.sourceMode === "SCIENTIFIC_DOCUMENT" ? "info" : "neutral"}`}>
                      {t(editingDoc?.sourceMode === "SCIENTIFIC_DOCUMENT" ? "Kho văn bản" : "Tệp riêng")}
                    </span>{" "}
                    <strong>
                      {editingDoc?.sourceMode === "SCIENTIFIC_DOCUMENT"
                        ? editingDoc.scientificDocument
                          ? `${editingDoc.scientificDocument.documentNumber} — ${editingDoc.scientificDocument.title}`
                          : t("Văn bản gốc hiện không còn hiệu lực hoặc đã bị gỡ.")
                        : editingDoc?.fileRecord?.fileName ?? "—"}
                    </strong>
                  </div>
                </div>
              )}

              {form.kind === "create" && form.mode === "upload" ? (
                <label className="field">
                  <span>{t("Tệp văn bản *")}</span>
                  <input
                    name="file"
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx"
                    disabled={isSubmitting}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0] ?? null;
                      setPickedFile(file);
                      setFormError("");
                    }}
                  />
                  <span className="field-hint">
                    {t("Tệp cho phép: .pdf, .doc, .docx, .xls, .xlsx")}
                    {pickedFile ? ` · ${pickedFile.name} (${formatRelatedFileSize(pickedFile.size)})` : ""}
                  </span>
                </label>
              ) : null}

              {form.kind === "create" && form.mode === "library" ? (
                <>
                  <label className="field">
                    <span>{t("Tìm nhanh trong kho văn bản")}</span>
                    <input
                      type="search"
                      maxLength={200}
                      placeholder={t("Tìm theo số hiệu, tên văn bản...")}
                      value={librarySearch}
                      disabled={isSubmitting || libraryState === "loading"}
                      onChange={(event) => setLibrarySearch(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>{t("Chọn văn bản từ kho chung *")}</span>
                    {libraryState === "loading" ? (
                      <p className="state-message" role="status">{t("Đang tải danh sách văn bản từ kho chung...")}</p>
                    ) : libraryState === "error" ? (
                      <p className="state-message error" role="alert">
                        {t(libraryError || "Không tải được danh sách kho văn bản.")}{" "}
                        <button className="button" type="button" onClick={() => void loadLibraryDocuments()}>
                          {t("Thử lại")}
                        </button>
                      </p>
                    ) : (
                      <select
                        name="scientificDocumentId"
                        value={scientificDocumentId}
                        disabled={isSubmitting}
                        onChange={(event) => handleSelectLibraryDoc(event.target.value)}
                      >
                        <option value="">{t("Chọn văn bản...")}</option>
                        {filteredLibraryDocs.map((doc) => (
                          <option key={doc.id} value={doc.id}>
                            {doc.documentNumber} — {doc.title}
                            {doc.planYear ? ` (${doc.planYear})` : ""}
                          </option>
                        ))}
                      </select>
                    )}
                    {libraryState === "ready" && libraryDocs.length === 0 ? (
                      <span className="field-hint">{t("Hiện chưa có văn bản còn hiệu lực trong kho chung.")}</span>
                    ) : libraryState === "ready" && libraryDocs.length > 0 && matchingLibraryDocs.length === 0 ? (
                      <span className="field-hint">{t("Không có văn bản nào trong kho khớp từ khóa.")}</span>
                    ) : null}
                  </label>
                </>
              ) : null}

              <div className="form-grid two">
                <label className="field">
                  <span>{t("Loại văn bản *")}</span>
                  <select
                    name="documentKind"
                    value={documentKind}
                    disabled={isSubmitting}
                    onChange={(event) => {
                      kindDirtyRef.current = true;
                      setDocumentKind(event.target.value as DocumentKind);
                    }}
                  >
                    {DOCUMENT_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {t(`${DOCUMENT_KIND_LABELS[kind]}|docKind`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{t("Số hiệu văn bản")}</span>
                  <input
                    name="documentNumber"
                    maxLength={100}
                    placeholder={t("VD: 1280/QĐ-DOCMANS")}
                    value={documentNumber}
                    disabled={isSubmitting}
                    onChange={(event) => setDocumentNumber(event.target.value)}
                  />
                </label>
              </div>

              <label className="field">
                <span>{t("Tên văn bản *")}</span>
                <input
                  name="title"
                  maxLength={500}
                  placeholder={t("VD: Quyết định giao nhiệm vụ, Kế hoạch tổ chức...")}
                  value={docTitle}
                  disabled={isSubmitting}
                  onChange={(event) => setDocTitle(event.target.value)}
                />
              </label>

              <div className="form-grid two">
                <label className="field">
                  <span>{t("Cơ quan ban hành")}</span>
                  <input
                    name="issuingAuthority"
                    maxLength={255}
                    placeholder={t("VD: Cơ sở đào tạo, Ban tổ chức")}
                    value={issuingAuthority}
                    disabled={isSubmitting}
                    onChange={(event) => setIssuingAuthority(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>{t("Ngày ban hành")}</span>
                  <input
                    name="issuedDate"
                    type="date"
                    value={issuedDate}
                    disabled={isSubmitting}
                    onChange={(event) => setIssuedDate(event.target.value)}
                  />
                </label>
              </div>

              {editingDoc ? (
                <label className="field">
                  <span>{t("Trạng thái")}</span>
                  <select
                    name="status"
                    value={docStatus}
                    disabled={isSubmitting}
                    onChange={(event) => setDocStatus(event.target.value as RelatedDocumentStatus)}
                  >
                    <option value="ACTIVE">{t("Đang áp dụng|relatedDoc")}</option>
                    <option value="ARCHIVED">{t("Đã lưu trữ")}</option>
                  </select>
                </label>
              ) : null}

              <label className="field">
                <span>{t("Ghi chú")}</span>
                <textarea
                  name="note"
                  rows={3}
                  maxLength={5000}
                  value={note}
                  disabled={isSubmitting}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>

              {formError ? <p className="form-error" role="alert">{t(formError)}</p> : null}

              <div className="button-row">
                <button className="button" type="button" onClick={closeForm} disabled={isSubmitting}>
                  {t("Đóng")}
                </button>
                <button className="button primary" type="submit" disabled={isSubmitting}>
                  {t(isSubmitting ? "Đang lưu" : editingDoc ? "Lưu thay đổi" : "Gắn văn bản")}
                </button>
              </div>
            </form>
          </SectionCard>
        </Dialog>
      ) : null}
    </SectionCard>
  );
}
