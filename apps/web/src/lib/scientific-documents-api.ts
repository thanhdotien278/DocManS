import { apiFetch } from "@/lib/csrf";
import { getApiBaseUrl } from "@/lib/session";

export type ScientificDocumentVersion = {
  id: string;
  versionNumber: number;
  fileName: string;
  fileSize: number;
  mimeType: string;
  changeNote?: string | null;
  uploadedAt: string;
  uploadedBy?: {
    id: string;
    displayName: string;
    username: string;
  } | null;
};

export type ScientificDocument = {
  id: string;
  documentNumber: string;
  title: string;
  category: string;
  issuingAuthority?: string | null;
  issuedDate?: string | null;
  effectiveDate?: string | null;
  expiryDate?: string | null;
  planYear?: number | null;
  version?: number;
  versionCount?: number;
  organizationUnitId?: string | null;
  organizationUnit?: {
    id: string;
    code: string;
    name: string;
  } | null;
  replacedByDocumentId?: string | null;
  replacedBy?: {
    id: string;
    documentNumber: string;
    title: string;
  } | null;
  description?: string | null;
  status: string;
  fileName: string;
  fileSize: number;
  mimeType?: string;
  versions?: ScientificDocumentVersion[];
};

export type ListScientificDocumentsFilters = {
  category?: string;
  status?: string;
  planYear?: number | string;
  issuingAuthority?: string;
  organizationUnitId?: string;
  search?: string;
};

// Không đặt Content-Type: body là FormData, trình duyệt tự thêm boundary.
async function request<T>(path: string, init: RequestInit | undefined, fallback: string): Promise<T> {
  let response: Response;
  try {
    response = await apiFetch(`${getApiBaseUrl()}/scientific-documents${path}`, { ...init, credentials: "include" });
  } catch {
    throw new Error("Không kết nối được tới máy chủ. Kiểm tra kết nối và thử lại.");
  }
  const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
  if (!response.ok) throw new Error((Array.isArray(body.message) ? body.message[0] : body.message) ?? fallback);
  return body as T;
}

function normalizePlanYearParam(planYear?: number | string): string | undefined {
  if (typeof planYear === "number") {
    return Number.isInteger(planYear) && planYear >= 2000 && planYear <= 2100 ? String(planYear) : undefined;
  }
  if (typeof planYear === "string") {
    const trimmed = planYear.trim();
    if (!/^\d{4}$/.test(trimmed)) return undefined;
    const year = Number(trimmed);
    return year >= 2000 && year <= 2100 ? String(year) : undefined;
  }
  return undefined;
}

function requireDocumentId(id: string) {
  const trimmedId = id.trim();
  if (!trimmedId) throw new Error("Không tìm thấy văn bản hoặc biểu mẫu.");
  return trimmedId;
}

export async function listScientificDocuments(filters: ListScientificDocumentsFilters = {}) {
  const params = new URLSearchParams();
  if (filters.category && filters.category !== "ALL") params.set("category", filters.category);
  if (filters.status) params.set("status", filters.status);
  const planYear = normalizePlanYearParam(filters.planYear);
  if (planYear) params.set("planYear", planYear);
  if (filters.issuingAuthority?.trim()) params.set("issuingAuthority", filters.issuingAuthority.trim());
  if (filters.organizationUnitId?.trim()) params.set("organizationUnitId", filters.organizationUnitId.trim());
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  const query = params.toString();
  return (
    await request<{ documents?: ScientificDocument[] }>(
      query ? `?${query}` : "",
      undefined,
      "Không thể tải danh sách văn bản và biểu mẫu."
    )
  ).documents ?? [];
}

export async function getScientificDocument(id: string) {
  const trimmedId = requireDocumentId(id);
  const body = await request<{ document?: ScientificDocument }>(
    `/${encodeURIComponent(trimmedId)}`,
    undefined,
    "Không thể tải chi tiết văn bản / biểu mẫu."
  );
  if (!body.document) throw new Error("Không tìm thấy văn bản hoặc biểu mẫu.");
  return body.document;
}

export function createScientificDocument(formData: FormData) {
  return request<{ document?: ScientificDocument }>("", { method: "POST", body: formData }, "Không thể tải lên văn bản / biểu mẫu.");
}

export async function updateScientificDocument(id: string, formData: FormData) {
  const trimmedId = requireDocumentId(id);
  return request<{ document?: ScientificDocument }>(`/${encodeURIComponent(trimmedId)}`, { method: "PATCH", body: formData }, "Không thể cập nhật văn bản / biểu mẫu.");
}

export async function deleteScientificDocument(id: string) {
  const trimmedId = requireDocumentId(id);
  return request(`/${encodeURIComponent(trimmedId)}`, { method: "DELETE" }, "Không thể xóa văn bản / biểu mẫu.");
}

export function getScientificDocumentDownloadUrl(id: string) {
  return `${getApiBaseUrl()}/scientific-documents/${encodeURIComponent(id.trim())}/download`;
}

export function getScientificDocumentVersionDownloadUrl(documentId: string, versionId: string) {
  return `${getApiBaseUrl()}/scientific-documents/${encodeURIComponent(documentId.trim())}/versions/${encodeURIComponent(versionId.trim())}/download`;
}
