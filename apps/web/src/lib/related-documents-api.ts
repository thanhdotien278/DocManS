import { apiFetch } from "@/lib/csrf";
import { getApiBaseUrl } from "@/lib/session";

export type RelatedDocumentEntityType = "research_proposal" | "approved_project" | "scientific_conference";

export const DOCUMENT_KINDS = [
  "PLAN",
  "DECISION",
  "CONTRACT",
  "ANNOUNCEMENT",
  "MINUTES",
  "REPORT",
  "OFFICIAL_LETTER",
  "LEGAL_REFERENCE",
  "OTHER"
] as const;

export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export type RelatedDocumentStatus = "ACTIVE" | "ARCHIVED";

export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  PLAN: "Kế hoạch",
  DECISION: "Quyết định",
  CONTRACT: "Hợp đồng",
  ANNOUNCEMENT: "Thông báo",
  MINUTES: "Biên bản",
  REPORT: "Báo cáo",
  OFFICIAL_LETTER: "Công văn",
  LEGAL_REFERENCE: "Văn bản pháp lý",
  OTHER: "Khác"
};

export type RelatedDocumentItem = {
  id: string;
  entityType: RelatedDocumentEntityType;
  entityId: string;
  entityCode: string | null;
  entityTitle: string;
  entityLink: string;
  documentKind: DocumentKind;
  title: string;
  documentNumber: string | null;
  issuingAuthority: string | null;
  issuedDate: string | null;
  note: string | null;
  status: RelatedDocumentStatus | string;
  sourceMode: "SCIENTIFIC_DOCUMENT" | "UPLOADED_FILE";
  scientificDocument: {
    id: string;
    documentNumber: string;
    title: string;
    category: string;
    status: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
  } | null;
  fileRecord: {
    id: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
  } | null;
  canEdit: boolean;
  canDelete: boolean;
  createdBy: { id: string; displayName: string };
  createdAt: string;
  updatedAt: string;
};

export type ListRelatedDocumentsParams = {
  entityType?: RelatedDocumentEntityType | "ALL";
  entityId?: string;
  documentKind?: DocumentKind | "ALL";
  search?: string;
  status?: RelatedDocumentStatus;
};

type CreateRelatedDocumentLinkBase = {
  entityType: RelatedDocumentEntityType;
  entityId: string;
  documentKind: DocumentKind;
  title: string;
  documentNumber?: string;
  issuingAuthority?: string;
  issuedDate?: string;
  note?: string;
};

export type CreateRelatedDocumentLinkPayload =
  | (CreateRelatedDocumentLinkBase & { scientificDocumentId: string; fileRecordId?: never })
  | (CreateRelatedDocumentLinkBase & { fileRecordId: string; scientificDocumentId?: never });

export type UpdateRelatedDocumentPayload = {
  documentKind?: DocumentKind;
  title?: string;
  documentNumber?: string | null;
  issuingAuthority?: string | null;
  issuedDate?: string | null;
  note?: string | null;
  status?: RelatedDocumentStatus;
};

// Không đặt Content-Type mặc định để FormData tự sinh multipart boundary; JSON đặt tường minh theo hàm.
async function request<T>(path: string, init: RequestInit | undefined, fallback: string): Promise<T> {
  let response: Response;
  try {
    response = await apiFetch(`${getApiBaseUrl()}/related-documents${path}`, { ...init, credentials: "include" });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") throw error;
    throw new Error("Không kết nối được tới máy chủ. Kiểm tra kết nối và thử lại.");
  }
  const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
  if (!response.ok) {
    if (response.status === 413) {
      throw new Error("Tệp vượt quá dung lượng cho phép.");
    }
    const rawMessage = Array.isArray(body.message)
      ? body.message.find((item) => typeof item === "string" && item.trim().length > 0)?.trim()
      : typeof body.message === "string"
        ? body.message.trim()
        : "";
    throw new Error(rawMessage || fallback);
  }
  return body as T;
}

export async function listRelatedDocuments(params: ListRelatedDocumentsParams = {}) {
  const query = new URLSearchParams();
  if (params.entityType && params.entityType !== "ALL") query.set("entityType", params.entityType);
  if (params.entityId?.trim()) query.set("entityId", params.entityId.trim());
  if (params.documentKind && params.documentKind !== "ALL") query.set("documentKind", params.documentKind);
  if (params.search?.trim()) query.set("search", params.search.trim());
  if (params.status) query.set("status", params.status);
  const qs = query.toString();
  return (
    await request<{ documents?: RelatedDocumentItem[] }>(
      qs ? `?${qs}` : "",
      undefined,
      "Không thể tải danh sách văn bản liên quan."
    )
  ).documents ?? [];
}

export function createRelatedDocumentFromFile(formData: FormData) {
  return request<{ document?: RelatedDocumentItem }>(
    "",
    { method: "POST", body: formData },
    "Không thể lưu văn bản liên quan."
  );
}

export function createRelatedDocumentFromLink(payload: CreateRelatedDocumentLinkPayload) {
  return request<{ document?: RelatedDocumentItem }>(
    "",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    },
    "Không thể lưu văn bản liên quan."
  );
}

export async function updateRelatedDocument(id: string, payload: UpdateRelatedDocumentPayload) {
  const trimmedId = id.trim();
  if (!trimmedId) throw new Error("Không tìm thấy văn bản liên quan.");
  return request<{ document?: RelatedDocumentItem }>(
    `/${encodeURIComponent(trimmedId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    },
    "Không thể cập nhật văn bản liên quan."
  );
}

export async function deleteRelatedDocument(id: string) {
  const trimmedId = id.trim();
  if (!trimmedId) throw new Error("Không tìm thấy văn bản liên quan.");
  return request<{ success?: boolean; id?: string }>(
    `/${encodeURIComponent(trimmedId)}`,
    { method: "DELETE" },
    "Không thể xóa văn bản liên quan."
  );
}

export function getRelatedDocumentDownloadUrl(id: string) {
  return `${getApiBaseUrl()}/related-documents/${encodeURIComponent(id.trim())}/download`;
}

export function formatRelatedFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRelatedIssuedDate(value?: string | null) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC" }).format(date)
    : "—";
}

export function relatedFileBadge(fileName: string) {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (extension === "pdf") return { label: "PDF", tone: "pdf" };
  if (extension === "docx" || extension === "doc") return { label: "WORD", tone: "word" };
  if (extension === "xlsx" || extension === "xls") return { label: "EXCEL", tone: "excel" };
  return { label: extension.toUpperCase() || "FILE", tone: "" };
}
