import { BadRequestException, type PipeTransform } from "@nestjs/common";

export const DOCUMENT_CATEGORIES = {
  LAW_REGULATION: "LAW_REGULATION",
  INTERNAL_REGULATION: "INTERNAL_REGULATION",
  PLAN: "PLAN",
  DOCUMENT_TEMPLATE: "DOCUMENT_TEMPLATE",
  PROPOSAL_TEMPLATE: "PROPOSAL_TEMPLATE",
  EVALUATION_TEMPLATE: "EVALUATION_TEMPLATE",
  GUIDELINE: "GUIDELINE",
  LEGAL_DOCUMENT: "LEGAL_DOCUMENT",
  FORM_TEMPLATE: "FORM_TEMPLATE"
} as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[keyof typeof DOCUMENT_CATEGORIES];

/** Trạng thái người quản lý đặt được; "DELETED" chỉ do thao tác xoá ghi (kèm deletedAt). */
export const DOCUMENT_STATUSES = ["ACTIVE", "INACTIVE"] as const;

export type CreateScientificDocumentDto = {
  documentNumber: string;
  title: string;
  category: string;
  issuingAuthority?: string;
  issuedDate?: string;
  effectiveDate?: string;
  expiryDate?: string;
  planYear?: number | null;
  organizationUnitId?: string | null;
  replacedByDocumentId?: string | null;
  changeNote?: string;
  description?: string;
};

export type UpdateScientificDocumentDto = {
  documentNumber?: string;
  title?: string;
  category?: string;
  issuingAuthority?: string;
  issuedDate?: string;
  effectiveDate?: string;
  expiryDate?: string;
  planYear?: number | null;
  organizationUnitId?: string | null;
  replacedByDocumentId?: string | null;
  changeNote?: string;
  description?: string;
  status?: string;
};

export type QueryScientificDocumentsDto = {
  category?: string;
  search?: string;
  status?: string;
  planYear?: number;
  issuingAuthority?: string;
  organizationUnitId?: string;
};

export type UploadedDocumentFile = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};

const LIMITS = {
  documentNumber: 100,
  title: 500,
  issuingAuthority: 255,
  description: 5000,
  changeNote: 500,
  organizationUnitId: 100,
  replacedByDocumentId: 100,
  search: 200
};
const CREATE_FIELDS = [
  "documentNumber",
  "title",
  "category",
  "issuingAuthority",
  "issuedDate",
  "effectiveDate",
  "expiryDate",
  "planYear",
  "organizationUnitId",
  "replacedByDocumentId",
  "changeNote",
  "description"
];

function invalid(message: string): never {
  throw new BadRequestException({ message });
}

function record(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Dữ liệu văn bản không hợp lệ.");
  return value as Record<string, unknown>;
}

function text(input: Record<string, unknown>, key: keyof typeof LIMITS, label: string, required: boolean) {
  const value = input[key];
  if (value === undefined || value === null) {
    if (required) invalid(`${label} không được để trống.`);
    return undefined;
  }
  if (typeof value !== "string") invalid(`${label} không hợp lệ.`);
  const trimmed = value.trim();
  if (required && !trimmed) invalid(`${label} không được để trống.`);
  if (trimmed.length > LIMITS[key]) invalid(`${label} tối đa ${LIMITS[key]} ký tự.`);
  return trimmed;
}

function nullableId(input: Record<string, unknown>, key: "organizationUnitId" | "replacedByDocumentId", label: string) {
  const value = input[key];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") invalid(`${label} không hợp lệ.`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > LIMITS[key]) invalid(`${label} tối đa ${LIMITS[key]} ký tự.`);
  return trimmed;
}

function parsePlanYear(value: unknown, emptyAsUndefined: true): number | undefined;
function parsePlanYear(value: unknown, emptyAsUndefined: false): number | null | undefined;
function parsePlanYear(value: unknown, emptyAsUndefined: boolean): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return emptyAsUndefined ? undefined : null;
  let parsed: number;
  if (typeof value === "number") {
    parsed = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return emptyAsUndefined ? undefined : null;
    if (!/^\d+$/.test(trimmed)) invalid("Năm kế hoạch phải là số nguyên từ 2000 đến 2100.");
    parsed = Number(trimmed);
  } else {
    invalid("Năm kế hoạch phải là số nguyên từ 2000 đến 2100.");
  }
  if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2100) {
    invalid("Năm kế hoạch phải là số nguyên từ 2000 đến 2100.");
  }
  return parsed;
}

/** Ngày dạng YYYY-MM-DD (hoặc ISO). Chuỗi rỗng hoặc null = xoá ngày, nên được giữ để service ghi null. */
function date(input: Record<string, unknown>, key: "issuedDate" | "effectiveDate" | "expiryDate", label: string) {
  const value = input[key];
  if (value === undefined) return undefined;
  if (value === null) return "";
  if (typeof value !== "string") invalid(`${label} không hợp lệ.`);
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed) || Number.isNaN(Date.parse(trimmed))) {
    invalid(`${label} không phải ngày hợp lệ.`);
  }
  const calendarDate = trimmed.slice(0, 10);
  const parsedDate = new Date(`${calendarDate}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== calendarDate) {
    invalid(`${label} không phải ngày hợp lệ.`);
  }
  return trimmed;
}

function category(input: Record<string, unknown>, required: boolean) {
  const value = input.category;
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || !Object.values(DOCUMENT_CATEGORIES).includes(value.trim() as DocumentCategory)) {
    invalid("Phân loại văn bản không hợp lệ.");
  }
  return value.trim();
}

function documentFields(input: Record<string, unknown>, required: boolean) {
  return {
    documentNumber: text(input, "documentNumber", "Số hiệu văn bản", required),
    title: text(input, "title", "Tiêu đề văn bản", required),
    category: category(input, required),
    issuingAuthority: text(input, "issuingAuthority", "Cơ quan ban hành", false),
    issuedDate: date(input, "issuedDate", "Ngày ban hành"),
    effectiveDate: date(input, "effectiveDate", "Ngày hiệu lực"),
    expiryDate: date(input, "expiryDate", "Ngày hết hiệu lực"),
    planYear: parsePlanYear(input.planYear, false),
    organizationUnitId: nullableId(input, "organizationUnitId", "Đơn vị áp dụng"),
    replacedByDocumentId: nullableId(input, "replacedByDocumentId", "Văn bản thay thế"),
    changeNote: text(input, "changeNote", "Ghi chú phiên bản", false),
    description: text(input, "description", "Mô tả", false)
  };
}

export const createScientificDocumentPipe: PipeTransform<unknown, CreateScientificDocumentDto> = {
  transform(value) {
    const input = record(value);
    if (Object.keys(input).some((key) => !CREATE_FIELDS.includes(key))) invalid("Có trường không được hỗ trợ.");
    return documentFields(input, true) as CreateScientificDocumentDto;
  }
};

export const updateScientificDocumentPipe: PipeTransform<unknown, UpdateScientificDocumentDto> = {
  transform(value) {
    const input = record(value ?? {});
    if (Object.keys(input).some((key) => key !== "status" && !CREATE_FIELDS.includes(key))) invalid("Có trường không được hỗ trợ.");
    const status = input.status;
    if (status !== undefined && (typeof status !== "string" || !(DOCUMENT_STATUSES as readonly string[]).includes(status))) {
      invalid("Trạng thái văn bản không hợp lệ.");
    }
    const fields = documentFields(input, false);
    return Object.fromEntries(Object.entries({ ...fields, status }).filter(([, item]) => item !== undefined)) as UpdateScientificDocumentDto;
  }
};

export const queryScientificDocumentsPipe: PipeTransform<unknown, QueryScientificDocumentsDto> = {
  transform(value) {
    const input = record(value ?? {});
    const read = (key: "category" | "search" | "status" | "issuingAuthority" | "organizationUnitId") => {
      const item = input[key];
      if (item === undefined) return undefined;
      if (typeof item !== "string") invalid("Tham số tìm kiếm không hợp lệ.");
      return item.trim();
    };
    const search = read("search");
    if (search && search.length > LIMITS.search) invalid(`Từ khoá tối đa ${LIMITS.search} ký tự.`);
    const status = read("status");
    if (status && !(DOCUMENT_STATUSES as readonly string[]).includes(status)) invalid("Trạng thái văn bản không hợp lệ.");
    const categoryValue = read("category");
    if (categoryValue && categoryValue !== "ALL" && !Object.values(DOCUMENT_CATEGORIES).includes(categoryValue as DocumentCategory)) {
      invalid("Phân loại văn bản không hợp lệ.");
    }
    const issuingAuthority = read("issuingAuthority");
    if (issuingAuthority && issuingAuthority.length > LIMITS.issuingAuthority) {
      invalid(`Cơ quan ban hành tối đa ${LIMITS.issuingAuthority} ký tự.`);
    }
    const organizationUnitId = read("organizationUnitId");
    if (organizationUnitId && organizationUnitId.length > LIMITS.organizationUnitId) {
      invalid(`Đơn vị áp dụng tối đa ${LIMITS.organizationUnitId} ký tự.`);
    }
    const planYear = parsePlanYear(input.planYear, true);
    return {
      category: categoryValue || undefined,
      search: search || undefined,
      status: status || undefined,
      planYear,
      issuingAuthority: issuingAuthority || undefined,
      organizationUnitId: organizationUnitId || undefined
    };
  }
};
