"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, CalendarRange, Download, FileCode, FolderKanban, Pencil, Plus, Scale, ScrollText, Trash2, type LucideIcon } from "lucide-react";
import { useSession } from "@/components/auth/session-provider";
import { DocumentRealtimeBadge, DocumentRealtimeBanner } from "@/components/documents/document-realtime-status";
import { RelatedDocumentsDirectory } from "@/components/documents/related-documents-directory";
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
  type DocumentRealtimeStatus
} from "@/lib/document-realtime";
import { useI18n } from "@/lib/i18n";
import { loadResearcherProfileCatalogs } from "@/lib/researcher-profiles-api";
import {
  createScientificDocument,
  deleteScientificDocument,
  getScientificDocument,
  getScientificDocumentDownloadUrl,
  getScientificDocumentVersionDownloadUrl,
  listScientificDocuments,
  updateScientificDocument,
  type ListScientificDocumentsFilters,
  type ScientificDocument
} from "@/lib/scientific-documents-api";

type CategoryKey = "LAW_REGULATION" | "INTERNAL_REGULATION" | "PLAN" | "DOCUMENT_TEMPLATE" | "GUIDELINE";
type UnitOption = { id: string; code: string; name: string };
type ReplacementOption = { id: string; documentNumber: string; title: string };

const CATEGORIES: Record<CategoryKey, { label: string; shortLabel: string; description: string; icon: LucideIcon }> = {
  LAW_REGULATION: {
    label: "1. Văn bản quy phạm pháp luật & quản lý nhà nước",
    shortLabel: "1. Văn bản QPPL",
    description: "Các văn bản Luật, Nghị định Chính phủ, Thông tư của Bộ KH&CN và các Bộ ngành liên quan.",
    icon: Scale
  },
  INTERNAL_REGULATION: {
    label: "2. Quy chế & Quy định quản lý KH&CN",
    shortLabel: "2. Quy chế & Quy định",
    description: "Quy chế Quản lý hoạt động NCKH&CN, quy định chi tiêu và phân bổ kinh phí của Học viện.",
    icon: BookOpen
  },
  PLAN: {
    label: "3. Kế hoạch KH&CN & Kế hoạch triển khai",
    shortLabel: "3. Kế hoạch KH&CN",
    description: "Kế hoạch nghiên cứu khoa học hằng năm, kế hoạch triển khai nhiệm vụ và các chương trình trọng điểm.",
    icon: CalendarRange
  },
  DOCUMENT_TEMPLATE: {
    label: "4. Mẫu văn bản",
    shortLabel: "4. Mẫu văn bản",
    description: "Biểu mẫu phục vụ đăng ký, thuyết minh đề tài, dự toán kinh phí, lý lịch khoa học, phiếu đánh giá và biên bản nghiệm thu.",
    icon: ScrollText
  },
  GUIDELINE: {
    label: "5. Hướng dẫn & Quy trình nghiệp vụ",
    shortLabel: "5. Hướng dẫn nghiệp vụ",
    description: "Hướng dẫn quy trình đăng ký, nộp hồ sơ trực tuyến, giải ngân và thanh quyết toán.",
    icon: FileCode
  }
};

const CATEGORY_KEYS = Object.keys(CATEGORIES) as CategoryKey[];
const MANAGER_ROLES = ["RESEARCH_MANAGEMENT_STAFF", "RESEARCH_BOARD_HEAD", "RESEARCH_MANAGEMENT_HEAD", "SYSTEM_ADMIN"];
const CATALOG_MANAGER_ROLES = ["RESEARCH_MANAGEMENT_STAFF", "RESEARCH_MANAGEMENT_HEAD", "SYSTEM_ADMIN"];

// Nhóm hiển thị gộp các phân loại cũ của API (văn bản QPPL, mẫu thuyết minh, mẫu đánh giá...) vào năm mục.
function categoryKey(category: string): CategoryKey {
  if (category === "LEGAL_DOCUMENT") return "LAW_REGULATION";
  if (["DOCUMENT_TEMPLATE", "FORM_TEMPLATE", "PROPOSAL_TEMPLATE", "EVALUATION_TEMPLATE"].includes(category)) return "DOCUMENT_TEMPLATE";
  return category in CATEGORIES ? (category as CategoryKey) : "LAW_REGULATION";
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value?: string | null) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—";
}

function formatDateTime(value?: string | null) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—";
}

function parseFilterPlanYear(value: string) {
  const trimmed = value.trim();
  if (!/^\d{4}$/.test(trimmed)) return undefined;
  const year = Number(trimmed);
  return year >= 2000 && year <= 2100 ? year : undefined;
}

function fileBadge(fileName: string) {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (extension === "pdf") return { label: "PDF", tone: "pdf" };
  if (extension === "docx" || extension === "doc") return { label: "WORD", tone: "word" };
  if (extension === "xlsx" || extension === "xls") return { label: "EXCEL", tone: "excel" };
  return { label: extension.toUpperCase() || "FILE", tone: "" };
}

type DocumentsTab = "repository" | "related";
type FormTarget = { document: ScientificDocument | null; category: CategoryKey };

export function ScientificDocumentsPanel() {
  const { t, tf } = useI18n();
  const { account } = useSession();
  const confirm = useConfirm();
  const canManage = MANAGER_ROLES.includes(account?.systemRole ?? "");
  const canFetchCatalogUnits =
    canManage && (CATALOG_MANAGER_ROLES.includes(account?.systemRole ?? "") || Boolean(account?.researcherProfileId));

  const [activeTab, setActiveTab] = useState<DocumentsTab>("repository");
  const tabButtonRefs = useRef<Record<DocumentsTab, HTMLButtonElement | null>>({ repository: null, related: null });
  const [documents, setDocuments] = useState<ScientificDocument[]>([]);
  const [activeDocsCache, setActiveDocsCache] = useState<ScientificDocument[]>([]);
  const [catalogUnits, setCatalogUnits] = useState<UnitOption[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [focused, setFocused] = useState<CategoryKey | "ALL">("ALL");
  const [keyword, setKeyword] = useState("");
  const [planYearFilter, setPlanYearFilter] = useState("");
  const [issuingAuthorityFilter, setIssuingAuthorityFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ACTIVE" | "INACTIVE">("ACTIVE");

  const [form, setForm] = useState<FormTarget | null>(null);
  const [formOrganizationUnitId, setFormOrganizationUnitId] = useState("");
  const [formReplacedByDocumentId, setFormReplacedByDocumentId] = useState("");
  const [editingReplacement, setEditingReplacement] = useState<ReplacementOption | null>(null);
  const [hasReplacementFile, setHasReplacementFile] = useState(false);

  const [viewing, setViewing] = useState<ScientificDocument | null>(null);
  const [detailBackItem, setDetailBackItem] = useState<ScientificDocument | null>(null);
  const [detailState, setDetailState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [detailError, setDetailError] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [listError, setListError] = useState(false);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  const [pageError, setPageError] = useState("");
  const [realtimeLogs, setRealtimeLogs] = useState<DocumentRealtimeLogEntry[]>([]);

  const listRequestId = useRef(0);
  const activeCacheRequestId = useRef(0);
  const detailRequestId = useRef(0);
  const formRequestId = useRef(0);
  const viewingIdRef = useRef<string | null>(null);
  const busyIdsRef = useRef(new Set<string>());
  const lastFetchedFilterKey = useRef<string | null>(null);
  const hasLoadedRef = useRef(false);
  const realtimeDebounceRef = useRef<number | null>(null);
  const pendingDetailRefreshIdsRef = useRef(new Set<string>());
  const formDocumentIdRef = useRef<string | null>(null);
  formDocumentIdRef.current = form?.document?.id ?? null;
  const isSubmittingRef = useRef(isSubmitting);
  isSubmittingRef.current = isSubmitting;
  const canManageRef = useRef(canManage);
  canManageRef.current = canManage;
  const preservePageErrorRef = useRef(false);
  const translatorRef = useRef({ t, tf });
  translatorRef.current = { t, tf };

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

  function safeConfirmName(item: ScientificDocument) {
    return `${item.documentNumber} - ${item.title}`.replace(/\s*\|\s*/g, " / ");
  }

  const buildApiFilters = useCallback((): ListScientificDocumentsFilters => {
    const validPlanYear = parseFilterPlanYear(planYearFilter);
    return {
      status: canManage ? statusFilter : undefined,
      planYear: validPlanYear,
      issuingAuthority: issuingAuthorityFilter.trim() || undefined,
      search: keyword.trim() || undefined
    };
  }, [canManage, statusFilter, planYearFilter, issuingAuthorityFilter, keyword]);

  const refresh = useCallback(
    async (filters?: ListScientificDocumentsFilters, options?: { preservePageError?: boolean }) => {
      if (realtimeDebounceRef.current !== null) {
        window.clearTimeout(realtimeDebounceRef.current);
        realtimeDebounceRef.current = null;
        pendingDetailRefreshIdsRef.current.clear();
      }
      if (!options?.preservePageError) {
        preservePageErrorRef.current = false;
      }
      const activeFilters = filters ?? buildApiFilters();
      listRequestId.current += 1;
      const reqId = listRequestId.current;
      if (hasLoadedRef.current) setIsRefreshing(true);
      try {
        const items = await listScientificDocuments(activeFilters);
        if (listRequestId.current !== reqId) return;
        hasLoadedRef.current = true;
        setListError(false);
        setIsRefreshing(false);
        setDocuments(items);
        if (preservePageErrorRef.current) {
          preservePageErrorRef.current = false;
        } else {
          setPageError("");
        }
        setState("ready");

        const isUnfilteredActive =
          (!activeFilters.status || activeFilters.status === "ACTIVE") &&
          !activeFilters.search &&
          !activeFilters.issuingAuthority &&
          !activeFilters.planYear &&
          !activeFilters.organizationUnitId;
        if (isUnfilteredActive) {
          activeCacheRequestId.current += 1;
          setActiveDocsCache(items);
        }
      } catch (error) {
        if (listRequestId.current !== reqId) return;
        setIsRefreshing(false);
        setListError(true);
        setPageError(error instanceof Error ? error.message : "Không thể tải danh sách văn bản và biểu mẫu.");
        if (!hasLoadedRef.current) setState("error");
      }
    },
    [buildApiFilters]
  );

  const refreshActiveDocsCache = useCallback(async () => {
    if (!canManage) return;
    activeCacheRequestId.current += 1;
    const reqId = activeCacheRequestId.current;
    try {
      const items = await listScientificDocuments({ status: "ACTIVE" });
      if (activeCacheRequestId.current === reqId) setActiveDocsCache(items);
    } catch {
      // Giữ danh sách dự phòng hiện có nếu gọi phụ thất bại.
    }
  }, [canManage]);

  useEffect(() => {
    const filters = buildApiFilters();
    const filterKey = JSON.stringify(filters);
    if (lastFetchedFilterKey.current === filterKey) return;
    if (lastFetchedFilterKey.current === null) {
      lastFetchedFilterKey.current = filterKey;
      void refresh(filters);
      return;
    }
    const timer = window.setTimeout(() => {
      lastFetchedFilterKey.current = filterKey;
      void refresh(filters);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [buildApiFilters, refresh]);

  useEffect(() => {
    if (!canFetchCatalogUnits) return;
    let cancelled = false;
    void loadResearcherProfileCatalogs()
      .then((catalogs) => {
        if (!cancelled) setCatalogUnits(catalogs.organizationUnitOptions ?? []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canFetchCatalogUnits]);

  const unitOptions = useMemo(() => {
    const map = new Map<string, UnitOption>();
    for (const unit of catalogUnits) map.set(unit.id, unit);
    for (const scope of account?.organizationScopes ?? []) {
      if (!map.has(scope.id)) map.set(scope.id, scope);
    }
    for (const item of [...documents, ...activeDocsCache]) {
      if (item.organizationUnit && !map.has(item.organizationUnit.id)) {
        map.set(item.organizationUnit.id, item.organizationUnit);
      }
    }
    if (form?.document?.organizationUnit && !map.has(form.document.organizationUnit.id)) {
      map.set(form.document.organizationUnit.id, form.document.organizationUnit);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "vi"));
  }, [catalogUnits, account?.organizationScopes, documents, activeDocsCache, form?.document?.organizationUnit]);

  const replacementOptions = useMemo(() => {
    const editingId = form?.document?.id;
    const allDocs = [...activeDocsCache, ...documents];
    const replacedByMap = new Map<string, string | null>();
    for (const item of allDocs) {
      if (!replacedByMap.has(item.id)) replacedByMap.set(item.id, item.replacedByDocumentId ?? null);
    }
    const createsCycle = (candidateId: string) => {
      if (!editingId) return false;
      const visited = new Set<string>([editingId]);
      let cur: string | null | undefined = candidateId;
      while (cur) {
        if (visited.has(cur)) return true;
        visited.add(cur);
        cur = replacedByMap.get(cur) ?? null;
      }
      return false;
    };
    const map = new Map<string, ReplacementOption>();
    for (const item of allDocs) {
      if (item.id === editingId || item.status !== "ACTIVE" || createsCycle(item.id)) continue;
      if (!map.has(item.id)) {
        map.set(item.id, { id: item.id, documentNumber: item.documentNumber, title: item.title });
      }
    }
    if (editingReplacement && editingReplacement.id !== editingId && !map.has(editingReplacement.id)) {
      map.set(editingReplacement.id, editingReplacement);
    }
    return [...map.values()].sort((a, b) => a.documentNumber.localeCompare(b.documentNumber, "vi"));
  }, [activeDocsCache, documents, form?.document?.id, editingReplacement]);

  const planYearSuggestions = useMemo(() => {
    const years = new Set<number>();
    for (const item of [...documents, ...activeDocsCache]) {
      if (item.planYear) years.add(item.planYear);
    }
    return [...years].sort((a, b) => b - a);
  }, [documents, activeDocsCache]);

  const issuingAuthoritySuggestions = useMemo(() => {
    const authorities = new Set<string>();
    for (const item of [...documents, ...activeDocsCache]) {
      if (item.issuingAuthority?.trim()) authorities.add(item.issuingAuthority.trim());
    }
    return [...authorities].sort((a, b) => a.localeCompare(b, "vi"));
  }, [documents, activeDocsCache]);

  const hasActiveFilters = Boolean(
    keyword.trim() || planYearFilter.trim() || issuingAuthorityFilter.trim() || (canManage && statusFilter !== "ACTIVE")
  );

  const grouped = useMemo(() => {
    const term = keyword.trim().toLowerCase();
    const authorityTerm = issuingAuthorityFilter.trim().toLowerCase();
    const yearTerm = planYearFilter.trim();
    const map: Record<CategoryKey, ScientificDocument[]> = {
      LAW_REGULATION: [],
      INTERNAL_REGULATION: [],
      PLAN: [],
      DOCUMENT_TEMPLATE: [],
      GUIDELINE: []
    };
    for (const item of documents) {
      if (canManage && item.status !== statusFilter) {
        continue;
      }
      if (
        term &&
        ![item.title, item.documentNumber, item.issuingAuthority ?? "", item.description ?? ""].some((value) =>
          value.toLowerCase().includes(term)
        )
      ) {
        continue;
      }
      if (authorityTerm && !(item.issuingAuthority ?? "").toLowerCase().includes(authorityTerm)) {
        continue;
      }
      if (yearTerm && !String(item.planYear ?? "").includes(yearTerm)) {
        continue;
      }
      map[categoryKey(item.category)].push(item);
    }
    return map;
  }, [documents, keyword, issuingAuthorityFilter, planYearFilter, canManage, statusFilter]);

  function closeForm() {
    formRequestId.current += 1;
    setForm(null);
  }

  function closeDetail() {
    detailRequestId.current += 1;
    viewingIdRef.current = null;
    setViewing(null);
    setDetailBackItem(null);
    setDetailState("idle");
    setDetailError("");
  }

  function selectTab(next: DocumentsTab) {
    setActiveTab(next);
    if (next === "related") {
      closeForm();
      closeDetail();
    }
  }

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, current: DocumentsTab) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next: DocumentsTab =
      event.key === "Home"
        ? "repository"
        : event.key === "End"
          ? "related"
          : current === "repository"
            ? "related"
            : "repository";
    selectTab(next);
    tabButtonRefs.current[next]?.focus();
  }

  function openForm(target: FormTarget) {
    formRequestId.current += 1;
    const reqId = formRequestId.current;
    const initialReplacementId = target.document?.replacedByDocumentId ?? "";
    setFormError("");
    setMessage("");
    setHasReplacementFile(false);
    setFormOrganizationUnitId(target.document?.organizationUnitId ?? "");
    setFormReplacedByDocumentId(initialReplacementId);
    setEditingReplacement(target.document?.replacedBy ?? null);
    setForm(target);

    if (canManage && (activeDocsCache.length === 0 || hasActiveFilters)) {
      void refreshActiveDocsCache();
    }
    if (target.document?.replacedByDocumentId && !target.document.replacedBy) {
      const targetId = target.document.id;
      void getScientificDocument(targetId)
        .then((detail) => {
          if (formRequestId.current !== reqId) return;
          if (detail.replacedBy) {
            setEditingReplacement(detail.replacedBy);
          } else if (!detail.replacedByDocumentId) {
            setFormReplacedByDocumentId((prev) => (prev === initialReplacementId ? "" : prev));
          }
        })
        .catch(() => undefined);
    }
  }

  async function openDetailById(documentId: string, initial?: ScientificDocument, replacementStub?: ReplacementOption) {
    detailRequestId.current += 1;
    const reqId = detailRequestId.current;
    if (initial) {
      setDetailBackItem(null);
      setViewing(initial);
    } else if (viewingIdRef.current !== documentId) {
      if (viewing?.status && viewing?.fileName) setDetailBackItem(viewing);
      setViewing({
        id: documentId,
        documentNumber: replacementStub?.documentNumber ?? "",
        title: replacementStub?.title ?? "",
        category: "",
        status: "",
        fileName: "",
        fileSize: 0,
        versions: []
      });
    }
    viewingIdRef.current = documentId;
    setDetailState("loading");
    setDetailError("");
    try {
      const detail = await getScientificDocument(documentId);
      if (detailRequestId.current !== reqId) return;
      setViewing(detail);
      setDetailState("ready");
    } catch (error) {
      if (detailRequestId.current !== reqId) return;
      setDetailError(error instanceof Error ? error.message : "Không thể tải chi tiết văn bản / biểu mẫu.");
      setDetailState("error");
    }
  }

  function clearFilters() {
    setKeyword("");
    setPlanYearFilter("");
    setIssuingAuthorityFilter("");
    setStatusFilter("ACTIVE");
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || isSubmitting) return;
    const data = new FormData(event.currentTarget);
    const hasDocNum = data.has("documentNumber");
    const hasTitle = data.has("title");
    const docNumTrimmed = String(data.get("documentNumber") ?? "").trim();
    const titleTrimmed = String(data.get("title") ?? "").trim();
    if ((!form.document && (!docNumTrimmed || !titleTrimmed)) || (form.document && ((hasDocNum && !docNumTrimmed) || (hasTitle && !titleTrimmed)))) {
      setFormError("Vui lòng nhập đầy đủ số hiệu và tên văn bản.");
      return;
    }
    const file = data.get("file");
    const hasPickedFile = file instanceof File && file.name.length > 0;
    if (hasPickedFile && file.size === 0) {
      setFormError("Tệp văn bản tải lên không hợp lệ hoặc rỗng.");
      return;
    }
    if (!hasPickedFile) {
      if (!form.document) {
        setFormError("Vui lòng đính kèm tệp văn bản / biểu mẫu.");
        return;
      }
      data.delete("file");
      data.delete("changeNote");
    }
    // Giữ phân loại gốc khi người dùng không đổi mục hiển thị (nhiều phân loại cùng thuộc "Mẫu văn bản" hoặc "QPPL").
    if (form.document && categoryKey(form.document.category) === data.get("category")) {
      data.set("category", form.document.category);
    }
    if (!form.document) {
      data.delete("status");
    }

    setFormError("");
    setIsSubmitting(true);
    try {
      const isCreate = !form.document;
      const updatedId = form.document?.id;
      const createdCategory = categoryKey(String(data.get("category") ?? form.category));
      if (form.document) await updateScientificDocument(form.document.id, data);
      else await createScientificDocument(data);
      setIsSubmitting(false);
      setMessage(form.document ? "Đã cập nhật văn bản / biểu mẫu." : "Đã tải lên văn bản / biểu mẫu.");
      closeForm();
      if (isCreate) {
        let nextFilters: ListScientificDocumentsFilters | undefined;
        if (canManage && statusFilter !== "ACTIVE") {
          setStatusFilter("ACTIVE");
          nextFilters = { ...buildApiFilters(), status: "ACTIVE" };
          lastFetchedFilterKey.current = JSON.stringify(nextFilters);
        }
        if (focused !== "ALL" && focused !== createdCategory) {
          setFocused(createdCategory);
        }
        await refresh(nextFilters);
      } else {
        await refresh();
      }
      if (hasActiveFilters) void refreshActiveDocsCache();
      if (updatedId && viewingIdRef.current === updatedId) {
        void openDetailById(updatedId);
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Không thể lưu văn bản / biểu mẫu.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleToggleStatus(item: ScientificDocument) {
    if (busyIdsRef.current.has(item.id)) return;
    setRowBusy(item.id, true);
    try {
      const nextStatus = item.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
      const prompt =
        nextStatus === "INACTIVE"
          ? tf("Chuyển văn bản \"{name}\" sang trạng thái hết hiệu lực?", { name: safeConfirmName(item) })
          : tf("Khôi phục hiệu lực cho văn bản \"{name}\"?", { name: safeConfirmName(item) });
      const accepted = await confirm(prompt, {
        title: nextStatus === "INACTIVE" ? "Ngừng hiệu lực văn bản" : "Khôi phục hiệu lực văn bản",
        confirmLabel: nextStatus === "INACTIVE" ? "Ngừng hiệu lực" : "Khôi phục hiệu lực",
        tone: nextStatus === "INACTIVE" ? "danger" : "primary"
      });
      if (!accepted) return;

      setMessage("");
      setPageError("");
      const data = new FormData();
      data.set("status", nextStatus);
      await updateScientificDocument(item.id, data);
      setMessage(
        nextStatus === "INACTIVE"
          ? "Đã chuyển văn bản sang trạng thái hết hiệu lực."
          : "Đã khôi phục hiệu lực văn bản."
      );
      await refresh();
      void refreshActiveDocsCache();
      if (viewingIdRef.current === item.id) {
        void openDetailById(item.id);
      }
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Không thể cập nhật trạng thái văn bản.");
    } finally {
      setRowBusy(item.id, false);
    }
  }

  async function handleDelete(item: ScientificDocument) {
    if (busyIdsRef.current.has(item.id)) return;
    setRowBusy(item.id, true);
    try {
      const accepted = await confirm(tf("Xóa văn bản \"{name}\"?", { name: safeConfirmName(item) }), {
        title: "Xác nhận xóa văn bản",
        confirmLabel: "Xóa văn bản",
        tone: "danger"
      });
      if (!accepted) return;
      setMessage("");
      setPageError("");
      await deleteScientificDocument(item.id);
      setMessage("Đã xóa văn bản.");
      if (viewingIdRef.current === item.id) closeDetail();
      await refresh();
      void refreshActiveDocsCache();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Không thể xóa văn bản.");
    } finally {
      setRowBusy(item.id, false);
    }
  }

  const editing = form?.document ?? null;
  const hasDetailBody = Boolean(viewing?.status && viewing?.fileName);

  const latestRefreshRef = useRef(refresh);
  latestRefreshRef.current = refresh;
  const latestRefreshCacheRef = useRef(refreshActiveDocsCache);
  latestRefreshCacheRef.current = refreshActiveDocsCache;
  const latestOpenDetailRef = useRef(openDetailById);
  latestOpenDetailRef.current = openDetailById;
  const latestCloseDetailRef = useRef(closeDetail);
  latestCloseDetailRef.current = closeDetail;
  const latestCloseFormRef = useRef(closeForm);
  latestCloseFormRef.current = closeForm;
  const prevTabRef = useRef<DocumentsTab>(activeTab);
  const pausedRealtimeSessionRef = useRef(false);
  const wasReconnectingRef = useRef(false);
  const realtimeStatusRef = useRef<DocumentRealtimeStatus>("connecting");

  const handleRealtimeEvent = useCallback((event: DocumentRealtimeEvent) => {
    if (event.type !== "document.changed") return;
    const { t: translate, tf: translateFmt } = translatorRef.current;
    const summary = describeDocumentRealtimeEvent(event, translate, translateFmt);
    setRealtimeLogs((prev) => appendDocumentRealtimeLog(prev, event, summary));

    const isRemoved =
      event.action === "deleted" ||
      event.action === "removed" ||
      (!canManageRef.current && event.action === "status_changed" && event.status !== "ACTIVE");

    if (isRemoved) {
      setDocuments((prev) => prev.filter((item) => item.id !== event.documentId));
      setActiveDocsCache((prev) => prev.filter((item) => item.id !== event.documentId));
      let closedModal = false;
      if (viewingIdRef.current === event.documentId) {
        latestCloseDetailRef.current();
        closedModal = true;
      }
      if (formDocumentIdRef.current === event.documentId && !isSubmittingRef.current) {
        latestCloseFormRef.current();
        closedModal = true;
      }
      if (closedModal) {
        preservePageErrorRef.current = true;
        setPageError("Văn bản bạn đang xem hoặc chỉnh sửa đã bị xóa hoặc ngừng hiệu lực.");
      }
      pendingDetailRefreshIdsRef.current.delete(event.documentId);
    } else {
      pendingDetailRefreshIdsRef.current.add(event.documentId);
    }

    if (realtimeDebounceRef.current !== null) {
      window.clearTimeout(realtimeDebounceRef.current);
    }
    realtimeDebounceRef.current = window.setTimeout(() => {
      realtimeDebounceRef.current = null;
      const detailIds = [...pendingDetailRefreshIdsRef.current];
      pendingDetailRefreshIdsRef.current.clear();
      void latestRefreshRef.current(undefined, { preservePageError: true });
      void latestRefreshCacheRef.current();
      if (viewingIdRef.current && detailIds.includes(viewingIdRef.current)) {
        void latestOpenDetailRef.current(viewingIdRef.current);
      }
    }, 300);
  }, []);

  const { status: realtimeStatus } = useDocumentRealtime({
    enabled: activeTab === "repository",
    scopes: ["scientific_document"],
    onEvent: handleRealtimeEvent
  });

  useEffect(() => {
    const prevTab = prevTabRef.current;
    prevTabRef.current = activeTab;
    if (prevTab === "repository" && activeTab !== "repository") {
      if (realtimeDebounceRef.current !== null) {
        window.clearTimeout(realtimeDebounceRef.current);
        realtimeDebounceRef.current = null;
        pendingDetailRefreshIdsRef.current.clear();
      }
      if (realtimeStatusRef.current !== "closed") {
        pausedRealtimeSessionRef.current = true;
      }
    } else if (prevTab !== "repository" && activeTab === "repository" && pausedRealtimeSessionRef.current) {
      pausedRealtimeSessionRef.current = false;
      wasReconnectingRef.current = false;
      void latestRefreshRef.current(undefined, { preservePageError: true });
      void latestRefreshCacheRef.current();
    }
  }, [activeTab]);

  useEffect(() => {
    realtimeStatusRef.current = realtimeStatus;
    if (activeTab !== "repository") {
      wasReconnectingRef.current = false;
      return;
    }
    if (realtimeStatus === "reconnecting") {
      wasReconnectingRef.current = true;
    } else if (realtimeStatus === "live" && wasReconnectingRef.current) {
      wasReconnectingRef.current = false;
      void latestRefreshRef.current(undefined, { preservePageError: true });
      void latestRefreshCacheRef.current();
    }
  }, [activeTab, realtimeStatus]);

  useEffect(() => {
    return () => {
      if (realtimeDebounceRef.current !== null) {
        window.clearTimeout(realtimeDebounceRef.current);
        realtimeDebounceRef.current = null;
      }
      pendingDetailRefreshIdsRef.current.clear();
    };
  }, []);

  return (
    <div className="grid">
      <div className="tabs-nav" role="tablist" aria-label={t("Danh mục văn bản và biểu mẫu")}>
        <button
          id="documents-tab-repository"
          ref={(node) => { tabButtonRefs.current.repository = node; }}
          type="button"
          role="tab"
          aria-selected={activeTab === "repository"}
          aria-controls={activeTab === "repository" ? "documents-panel-repository" : undefined}
          tabIndex={activeTab === "repository" ? 0 : -1}
          className={`tab-btn ${activeTab === "repository" ? "active" : ""}`}
          onClick={() => selectTab("repository")}
          onKeyDown={(event) => handleTabKeyDown(event, "repository")}
        >
          <BookOpen size={16} aria-hidden="true" />
          <span>{t("Kho Kế hoạch, Pháp lý & Biểu mẫu")}</span>
        </button>
        <button
          id="documents-tab-related"
          ref={(node) => { tabButtonRefs.current.related = node; }}
          type="button"
          role="tab"
          aria-selected={activeTab === "related"}
          aria-controls={activeTab === "related" ? "documents-panel-related" : undefined}
          tabIndex={activeTab === "related" ? 0 : -1}
          className={`tab-btn ${activeTab === "related" ? "active" : ""}`}
          onClick={() => selectTab("related")}
          onKeyDown={(event) => handleTabKeyDown(event, "related")}
        >
          <FolderKanban size={16} aria-hidden="true" />
          <span>{t("Văn bản Đề tài & Hội nghị")}</span>
        </button>
      </div>

      {activeTab === "repository" ? (
        <div id="documents-panel-repository" className="grid" role="tabpanel" aria-labelledby="documents-tab-repository">
          {message ? <p className="state-message success" role="status">{t(message)}</p> : null}
      {pageError ? (
        <p className="state-message error" role="alert">
          {t(pageError)}{" "}
          {state === "error" || listError ? (
            <button className="button" type="button" onClick={() => { if (!hasLoadedRef.current) setState("loading"); void refresh(); }}>
              {t("Thử lại")}
            </button>
          ) : null}
        </p>
      ) : null}

      <SectionCard
        title="Kho văn bản & biểu mẫu"
        subtitle="Bấm vào tên văn bản để tải tệp về"
        action={
          <div className="row-actions">
            <DocumentRealtimeBadge status={realtimeStatus} />
            {canManage ? (
              <button className="button primary" type="button" onClick={() => openForm({ document: null, category: focused === "ALL" ? "LAW_REGULATION" : focused })}>
                <Plus size={16} aria-hidden="true" />
                {t("Tải lên văn bản")}
              </button>
            ) : null}
          </div>
        }
      >
        <DocumentRealtimeBanner logs={realtimeLogs} onDismiss={() => setRealtimeLogs([])} />
        <div className="filter-bar">
          <label className="filter-field">
            <span>{t("Tìm kiếm")}</span>
            <input
              type="search"
              maxLength={200}
              placeholder={t("Tìm theo số hiệu, tên văn bản...")}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </label>
          <label className="filter-field">
            <span>{t("Năm kế hoạch")}</span>
            <input
              type="number"
              min={2000}
              max={2100}
              list="scientific-doc-plan-years"
              placeholder={t("VD: 2026")}
              value={planYearFilter}
              onChange={(event) => setPlanYearFilter(event.target.value)}
            />
            <datalist id="scientific-doc-plan-years">
              {planYearSuggestions.map((year) => <option key={year} value={String(year)} />)}
            </datalist>
            {planYearFilter.trim().length >= 4 && parseFilterPlanYear(planYearFilter) === undefined ? (
              <span className="record-meta">{t("Năm kế hoạch từ 2000 đến 2100")}</span>
            ) : null}
          </label>
          <label className="filter-field">
            <span>{t("Cơ quan ban hành")}</span>
            <input
              type="search"
              maxLength={255}
              list="scientific-doc-authorities"
              placeholder={t("VD: Bộ KH&CN, Học viện...")}
              value={issuingAuthorityFilter}
              onChange={(event) => setIssuingAuthorityFilter(event.target.value)}
            />
            <datalist id="scientific-doc-authorities">
              {issuingAuthoritySuggestions.map((authority) => <option key={authority} value={authority} />)}
            </datalist>
          </label>
          {canManage ? (
            <label className="filter-field">
              <span>{t("Trạng thái hiệu lực")}</span>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "ACTIVE" | "INACTIVE")}>
                <option value="ACTIVE">{t("Còn hiệu lực")}</option>
                <option value="INACTIVE">{t("Hết hiệu lực|status")}</option>
              </select>
            </label>
          ) : null}
        </div>
        <div className="profile-tabs" aria-label={t("Phân mục văn bản và biểu mẫu")} style={{ flexWrap: "wrap", overflowX: "visible" }}>
          <button className={`button ${focused === "ALL" ? "primary" : ""}`} type="button" aria-pressed={focused === "ALL"} onClick={() => setFocused("ALL")}>
            {t("Tất cả")} ({CATEGORY_KEYS.reduce((total, key) => total + grouped[key].length, 0)})
          </button>
          {CATEGORY_KEYS.map((key) => (
            <button key={key} className={`button ${focused === key ? "primary" : ""}`} type="button" aria-pressed={focused === key} onClick={() => setFocused(key)}>
              {t(CATEGORIES[key].shortLabel)} ({grouped[key].length})
            </button>
          ))}
          {hasActiveFilters ? (
            <button className="button" type="button" onClick={clearFilters}>
              {t("Xóa bộ lọc")}
            </button>
          ) : null}
        </div>
        {state === "loading" || isRefreshing ? <p className="state-message" role="status">{t("Đang tải văn bản và biểu mẫu...")}</p> : null}
      </SectionCard>

      {state === "ready" ? (focused === "ALL" ? CATEGORY_KEYS : [focused]).map((key) => {
        const category = CATEGORIES[key];
        const Icon = category.icon;
        const items = grouped[key];
        return (
          <SectionCard
            key={key}
            title={category.label}
            subtitle={category.description}
            action={canManage ? (
              <button className="button" type="button" onClick={() => openForm({ document: null, category: key })}>
                <Icon size={16} aria-hidden="true" />
                {t("Thêm vào mục này")}
              </button>
            ) : null}
          >
            {items.length === 0 ? (
              <EmptyState
                title={isRefreshing ? "Đang lọc" : "Chưa có văn bản"}
                message={
                  isRefreshing
                    ? "Đang tải văn bản và biểu mẫu..."
                    : hasActiveFilters
                      ? "Không có văn bản nào trong mục này khớp với bộ lọc hiện tại."
                      : "Chưa có văn bản hoặc biểu mẫu nào trong phân mục này."
                }
              />
            ) : (
              <div className="table-wrap" tabIndex={0} role="region" aria-label={t(category.label)}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t("TT")}</th>
                      <th>{t("Số hiệu")}</th>
                      <th>{t("Tên văn bản / Biểu mẫu")}</th>
                      <th>{t("Năm KH")}</th>
                      <th>{t("Hiệu lực|column")}</th>
                      <th>{t("Trạng thái")}</th>
                      <th>{t("Tệp đính kèm")}</th>
                      <th>{t("Thao tác")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => {
                      const badge = fileBadge(item.fileName);
                      const versionNumber = item.version ?? 1;
                      const isRowBusy = Boolean(busyIds[item.id]);
                      return (
                        <tr key={item.id}>
                          <td>{index + 1}</td>
                          <td>
                            <span className="doc-number">{item.documentNumber}</span>
                            <div style={{ marginTop: 6 }}>
                              <span className="status-badge info">v{versionNumber}</span>
                            </div>
                          </td>
                          <td>
                            <a className="doc-link" href={getScientificDocumentDownloadUrl(item.id)} target="_blank" rel="noopener noreferrer" title={t("Tải văn bản này về")}>
                              {item.title}
                              <Download size={12} aria-hidden="true" />
                            </a>
                            {item.description ? <p className="doc-description">{item.description}</p> : null}
                            {item.issuingAuthority || item.organizationUnit ? (
                              <span className="record-meta">
                                {[item.issuingAuthority, item.organizationUnit?.name].filter(Boolean).join(" · ")}
                              </span>
                            ) : null}
                          </td>
                          <td>{item.planYear ?? "—"}</td>
                          <td>
                            <div>{t("Ban hành")}: {formatDate(item.issuedDate)}</div>
                            <span className="record-meta">{t("Hiệu lực|date")}: {formatDate(item.effectiveDate)}</span>
                            <span className="record-meta">{t("Hết hiệu lực|date")}: {formatDate(item.expiryDate)}</span>
                          </td>
                          <td>
                            <span className={`status-badge ${item.status === "ACTIVE" ? "success" : "danger"}`}>
                              {t(item.status === "ACTIVE" ? "Còn hiệu lực" : "Hết hiệu lực|status")}
                            </span>
                          </td>
                          <td>
                            <span className={`file-type ${badge.tone}`}>{badge.label}</span>
                            <span className="file-size">{formatFileSize(item.fileSize)}</span>
                          </td>
                          <td>
                            <div className="row-actions">
                              <button className="button" type="button" disabled={isRowBusy} onClick={() => void openDetailById(item.id, item)}>
                                {t("Chi tiết")}
                              </button>
                              {canManage ? (
                                <>
                                  <button
                                    className="button"
                                    type="button"
                                    disabled={isRowBusy}
                                    onClick={() => void handleToggleStatus(item)}
                                    title={t(item.status === "ACTIVE" ? "Ngừng hiệu lực" : "Khôi phục hiệu lực")}
                                  >
                                    {t(item.status === "ACTIVE" ? "Ngừng hiệu lực" : "Khôi phục")}
                                  </button>
                                  <button
                                    className="button icon-button"
                                    type="button"
                                    disabled={isRowBusy}
                                    onClick={() => openForm({ document: item, category: key })}
                                    title={t("Chỉnh sửa")}
                                    aria-label={tf("Chỉnh sửa {no}", { no: item.documentNumber })}
                                  >
                                    <Pencil size={16} aria-hidden="true" />
                                  </button>
                                  <button
                                    className="button icon-button danger"
                                    type="button"
                                    disabled={isRowBusy}
                                    onClick={() => void handleDelete(item)}
                                    title={t("Xóa văn bản")}
                                    aria-label={tf("Xóa {no}", { no: item.documentNumber })}
                                  >
                                    <Trash2 size={16} aria-hidden="true" />
                                  </button>
                                </>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        );
      }) : null}

      {form ? (
        <Dialog className="form-dialog" label={t(editing ? "Chỉnh sửa văn bản / biểu mẫu" : "Tải lên văn bản / biểu mẫu")} onClose={() => { if (!isSubmitting) closeForm(); }}>
          <SectionCard
            action={<button className="button" type="button" onClick={closeForm} disabled={isSubmitting}>{t("Đóng")}</button>}
            title={editing ? "Chỉnh sửa văn bản / biểu mẫu" : "Tải lên văn bản / biểu mẫu"}
            subtitle="Tệp cho phép: .pdf, .doc, .docx, .xls, .xlsx"
          >
            <form className="admin-form" key={editing?.id ?? "create"} onSubmit={(event) => void handleSubmit(event)}>
              <label className="field">
                <span>{t("Số hiệu văn bản *")}</span>
                <input name="documentNumber" required maxLength={100} placeholder={t("VD: 05/2023/TT-BKHCN, BM-01/NCKH")} defaultValue={editing?.documentNumber ?? ""} />
              </label>
              <label className="field">
                <span>{t("Mục phân loại *")}</span>
                <select name="category" defaultValue={form.category}>
                  {CATEGORY_KEYS.map((key) => <option key={key} value={key}>{t(CATEGORIES[key].label).replace(/^\d+\.\s*/, "")}</option>)}
                </select>
              </label>
              <label className="field">
                <span>{t("Tên gọi / Trích yếu văn bản *")}</span>
                <input name="title" required maxLength={500} defaultValue={editing?.title ?? ""} />
              </label>
              <label className="field">
                <span>{t("Cơ quan ban hành")}</span>
                <input name="issuingAuthority" maxLength={255} placeholder={t("VD: Bộ Khoa học và Công nghệ, Học viện Quân y")} defaultValue={editing?.issuingAuthority ?? ""} />
              </label>
              <label className="field">
                <span>{t("Năm kế hoạch")}</span>
                <input name="planYear" type="number" min={2000} max={2100} placeholder={t("VD: 2026")} defaultValue={editing?.planYear ?? ""} />
              </label>
              <label className="field">
                <span>{t("Đơn vị áp dụng")}</span>
                <select name="organizationUnitId" value={formOrganizationUnitId} onChange={(event) => setFormOrganizationUnitId(event.target.value)}>
                  <option value="">{t("Toàn Học viện / Chung")}</option>
                  {unitOptions.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name} ({unit.code})
                    </option>
                  ))}
                  {formOrganizationUnitId && !unitOptions.some((u) => u.id === formOrganizationUnitId) ? (
                    <option value={formOrganizationUnitId}>{formOrganizationUnitId}</option>
                  ) : null}
                </select>
              </label>
              <label className="field">
                <span>{t("Ngày ban hành")}</span>
                <input name="issuedDate" type="date" defaultValue={editing?.issuedDate?.slice(0, 10) ?? ""} />
              </label>
              <label className="field">
                <span>{t("Ngày hiệu lực")}</span>
                <input name="effectiveDate" type="date" defaultValue={editing?.effectiveDate?.slice(0, 10) ?? ""} />
              </label>
              <label className="field">
                <span>{t("Ngày hết hiệu lực")}</span>
                <input name="expiryDate" type="date" defaultValue={editing?.expiryDate?.slice(0, 10) ?? ""} />
              </label>
              <label className="field">
                <span>{t("Văn bản thay thế")}</span>
                <select name="replacedByDocumentId" value={formReplacedByDocumentId} onChange={(event) => setFormReplacedByDocumentId(event.target.value)}>
                  <option value="">{t("Không có")}</option>
                  {replacementOptions.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.documentNumber} — {doc.title}
                    </option>
                  ))}
                  {formReplacedByDocumentId && !replacementOptions.some((d) => d.id === formReplacedByDocumentId) ? (
                    <option value={formReplacedByDocumentId}>{formReplacedByDocumentId}</option>
                  ) : null}
                </select>
              </label>
              {editing ? (
                <label className="field">
                  <span>{t("Trạng thái hiệu lực")}</span>
                  <select name="status" defaultValue={editing.status === "INACTIVE" ? "INACTIVE" : "ACTIVE"}>
                    <option value="ACTIVE">{t("Còn hiệu lực")}</option>
                    <option value="INACTIVE">{t("Hết hiệu lực|status")}</option>
                  </select>
                </label>
              ) : null}
              <label className="field">
                <span>{t("Mô tả / Tóm tắt nội dung")}</span>
                <textarea name="description" rows={3} maxLength={5000} defaultValue={editing?.description ?? ""} />
              </label>
              <label className="field">
                <span>{editing ? tf("Thay tệp đính kèm (để trống nếu giữ tệp hiện tại: {name})", { name: editing.fileName }) : t("Tệp đính kèm *")}</span>
                <input
                  name="file"
                  type="file"
                  required={!editing}
                  accept=".pdf,.doc,.docx,.xls,.xlsx"
                  onChange={(event) => {
                    const picked = event.currentTarget.files?.[0];
                    setHasReplacementFile(Boolean(picked && picked.name.length > 0));
                  }}
                />
              </label>
              {editing && hasReplacementFile ? (
                <label className="field">
                  <span>{t("Ghi chú thay đổi phiên bản")}</span>
                  <input name="changeNote" maxLength={500} placeholder={t("VD: Cập nhật biểu mẫu theo thông tư mới")} />
                </label>
              ) : null}
              {formError ? <p className="form-error" role="alert">{t(formError)}</p> : null}
              <button className="button primary" type="submit" disabled={isSubmitting}>
                {t(isSubmitting ? "Đang lưu" : editing ? "Lưu thay đổi" : "Lưu và tải lên")}
              </button>
            </form>
          </SectionCard>
        </Dialog>
      ) : null}

      {viewing ? (
        <Dialog className="form-dialog" label={t("Chi tiết văn bản / biểu mẫu")} onClose={closeDetail}>
          <section className="section-card">
            <div className="section-header">
              <div>
                <h2 className="section-title">{viewing.title || t("Chi tiết văn bản / biểu mẫu")}</h2>
                {viewing.documentNumber ? <p className="section-subtitle">{viewing.documentNumber}</p> : null}
              </div>
              <button className="button" type="button" onClick={closeDetail}>{t("Đóng")}</button>
            </div>
            {hasDetailBody ? (
              <>
                <div className="meta-grid">
                  <div className="meta-item">
                    <span className="meta-label">{t("Mục phân loại")}</span>
                    <span className="meta-value">{t(CATEGORIES[categoryKey(viewing.category)].label)}</span>
                  </div>
                  <div className="meta-item">
                    <span className="meta-label">{t("Trạng thái")}</span>
                    <span className="meta-value">
                      <span className={`status-badge ${viewing.status === "ACTIVE" ? "success" : "danger"}`}>
                        {t(viewing.status === "ACTIVE" ? "Còn hiệu lực" : "Hết hiệu lực|status")}
                      </span>
                    </span>
                  </div>
                  <div className="meta-item">
                    <span className="meta-label">{t("Phiên bản hiện tại")}</span>
                    <span className="meta-value">
                      v{viewing.version ?? 1} ({tf("{count} phiên bản", { count: viewing.versionCount ?? viewing.versions?.length ?? viewing.version ?? 1 })})
                    </span>
                  </div>
                  <div className="meta-item">
                    <span className="meta-label">{t("Năm kế hoạch")}</span>
                    <span className="meta-value">{viewing.planYear ?? "—"}</span>
                  </div>
                  <div className="meta-item">
                    <span className="meta-label">{t("Cơ quan ban hành")}</span>
                    <span className="meta-value">{viewing.issuingAuthority || "—"}</span>
                  </div>
                  <div className="meta-item">
                    <span className="meta-label">{t("Đơn vị áp dụng")}</span>
                    <span className="meta-value">
                      {viewing.organizationUnit ? `${viewing.organizationUnit.name} (${viewing.organizationUnit.code})` : "—"}
                    </span>
                  </div>
                  <div className="meta-item">
                    <span className="meta-label">{t("Ngày ban hành")}</span>
                    <span className="meta-value">{formatDate(viewing.issuedDate)}</span>
                  </div>
                  <div className="meta-item">
                    <span className="meta-label">{t("Ngày hiệu lực")}</span>
                    <span className="meta-value">{formatDate(viewing.effectiveDate)}</span>
                  </div>
                  <div className="meta-item">
                    <span className="meta-label">{t("Ngày hết hiệu lực")}</span>
                    <span className="meta-value">{formatDate(viewing.expiryDate)}</span>
                  </div>
                  <div className="meta-item">
                    <span className="meta-label">{t("Văn bản thay thế")}</span>
                    <span className="meta-value">
                      {viewing.replacedBy ? (
                        <button
                          type="button"
                          className="doc-link"
                          style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textAlign: "left" }}
                          onClick={() => void openDetailById(viewing.replacedBy!.id, undefined, viewing.replacedBy!)}
                        >
                          {viewing.replacedBy.documentNumber} — {viewing.replacedBy.title}
                        </button>
                      ) : "—"}
                    </span>
                  </div>
                </div>
                {viewing.description ? <p className="doc-description">{viewing.description}</p> : null}
                <div className="doc-file-row">
                  <div>
                    <strong>{viewing.fileName}</strong>
                    <span className="file-size">{formatFileSize(viewing.fileSize)}</span>
                  </div>
                  <a className="button primary" href={getScientificDocumentDownloadUrl(viewing.id)} target="_blank" rel="noopener noreferrer">
                    <Download size={16} aria-hidden="true" />
                    {t("Tải về")}
                  </a>
                </div>
              </>
            ) : null}
            <div style={{ marginTop: 16 }}>
              <h3 className="section-title" style={{ fontSize: 15, marginBottom: 8 }}>{t("Lịch sử phiên bản")}</h3>
              {detailState === "loading" ? <p className="state-message" role="status">{t("Đang tải lịch sử phiên bản...")}</p> : null}
              {detailError ? (
                <div className="state-message error" role="alert">
                  <span>{t(detailError)}</span>{" "}
                  <button className="button" type="button" onClick={() => void openDetailById(viewing.id)}>
                    {t("Thử lại")}
                  </button>{" "}
                  {detailBackItem ? (
                    <button
                      className="button"
                      type="button"
                      onClick={() => {
                        viewingIdRef.current = detailBackItem.id;
                        setViewing(detailBackItem);
                        setDetailBackItem(null);
                        setDetailState("ready");
                        setDetailError("");
                      }}
                    >
                      {t("Quay lại")}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {detailState === "ready" && (!viewing.versions || viewing.versions.length === 0) ? (
                <p className="record-meta">{t("Chưa có lịch sử phiên bản.")}</p>
              ) : null}
              {viewing.versions && viewing.versions.length > 0 ? (
                <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Lịch sử phiên bản")}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t("Phiên bản")}</th>
                        <th>{t("Tên tệp")}</th>
                        <th>{t("Ghi chú thay đổi")}</th>
                        <th>{t("Người tải lên")}</th>
                        <th>{t("Thời gian")}</th>
                        <th>{t("Thao tác")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewing.versions.map((ver) => (
                        <tr key={ver.id}>
                          <td>
                            <span className="status-badge info">v{ver.versionNumber}</span>
                          </td>
                          <td>
                            <strong>{ver.fileName}</strong>
                            <span className="file-size">{formatFileSize(ver.fileSize)}</span>
                          </td>
                          <td>{ver.changeNote || "—"}</td>
                          <td>{ver.uploadedBy?.displayName || "—"}</td>
                          <td>{formatDateTime(ver.uploadedAt)}</td>
                          <td>
                            <a
                              className="button"
                              href={getScientificDocumentVersionDownloadUrl(viewing.id, ver.id)}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <Download size={14} aria-hidden="true" />
                              {t("Tải về")}
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          </section>
        </Dialog>
      ) : null}
        </div>
      ) : (
        <div id="documents-panel-related" className="grid" role="tabpanel" aria-labelledby="documents-tab-related">
          <RelatedDocumentsDirectory />
        </div>
      )}
    </div>
  );
}
