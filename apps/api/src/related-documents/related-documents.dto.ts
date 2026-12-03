import { BadRequestException, type PipeTransform } from "@nestjs/common";
import {
  APPROVED_PROJECT_ENTITY_TYPE,
  RESEARCH_PROPOSAL_ENTITY_TYPE,
  SCIENTIFIC_CONFERENCE_ENTITY_TYPE
} from "../modules/files/files.dto.js";

export const RELATED_DOCUMENT_ENTITY_TYPES = [
  RESEARCH_PROPOSAL_ENTITY_TYPE,
  APPROVED_PROJECT_ENTITY_TYPE,
  SCIENTIFIC_CONFERENCE_ENTITY_TYPE
] as const;

export type RelatedDocumentEntityType = (typeof RELATED_DOCUMENT_ENTITY_TYPES)[number];

export const DOCUMENT_KINDS = {
  PLAN: "PLAN",
  DECISION: "DECISION",
  CONTRACT: "CONTRACT",
  ANNOUNCEMENT: "ANNOUNCEMENT",
  MINUTES: "MINUTES",
  REPORT: "REPORT",
  OFFICIAL_LETTER: "OFFICIAL_LETTER",
  LEGAL_REFERENCE: "LEGAL_REFERENCE",
  OTHER: "OTHER"
} as const;

export type DocumentKind = (typeof DOCUMENT_KINDS)[keyof typeof DOCUMENT_KINDS];

export const RELATED_DOCUMENT_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
export type RelatedDocumentStatus = (typeof RELATED_DOCUMENT_STATUSES)[number];

export type UploadedRelatedDocumentFile = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};

export type CreateRelatedDocumentDto = {
  entityType: RelatedDocumentEntityType;
  entityId: string;
  documentKind: DocumentKind;
  title: string;
  documentNumber?: string;
  issuingAuthority?: string;
  issuedDate?: string;
  note?: string;
  scientificDocumentId?: string;
  fileRecordId?: string;
  originalFileName?: string;
};

export type UpdateRelatedDocumentDto = {
  documentKind?: DocumentKind;
  title?: string;
  documentNumber?: string;
  issuingAuthority?: string;
  issuedDate?: string;
  note?: string;
  status?: RelatedDocumentStatus;
};

export type QueryRelatedDocumentsDto = {
  entityType?: RelatedDocumentEntityType;
  entityId?: string;
  documentKind?: DocumentKind;
  search?: string;
  status?: RelatedDocumentStatus;
};

const LIMITS = {
  entityId: 100,
  title: 500,
  documentNumber: 100,
  issuingAuthority: 255,
  note: 5000,
  scientificDocumentId: 100,
  fileRecordId: 100,
  originalFileName: 255,
  search: 200
} as const;

const CREATE_FIELDS = [
  "entityType",
  "entityId",
  "documentKind",
  "title",
  "documentNumber",
  "issuingAuthority",
  "issuedDate",
  "note",
  "scientificDocumentId",
  "fileRecordId",
  "originalFileName"
] as const;

const UPDATE_FIELDS = [
  "documentKind",
  "title",
  "documentNumber",
  "issuingAuthority",
  "issuedDate",
  "note",
  "status"
] as const;

function invalid(message: string): never {
  throw new BadRequestException({ message });
}

function asRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalid("Dữ liệu văn bản liên quan không hợp lệ.");
  }
  return value as Record<string, unknown>;
}

function readOptionalString(input: Record<string, unknown>, key: keyof typeof LIMITS, label: string, required: boolean) {
  const value = input[key];
  if (value === undefined) {
    if (required) invalid(`${label} không được để trống.`);
    return undefined;
  }
  if (value === null) {
    if (required) invalid(`${label} không được để trống.`);
    return "";
  }
  if (typeof value !== "string") invalid(`${label} không hợp lệ.`);
  const trimmed = value.trim();
  if (required && !trimmed) invalid(`${label} không được để trống.`);
  if (trimmed.length > LIMITS[key]) invalid(`${label} tối đa ${LIMITS[key]} ký tự.`);
  return trimmed;
}

function readDate(input: Record<string, unknown>, key: "issuedDate", label: string) {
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

function readEntityType(value: unknown, required: boolean): RelatedDocumentEntityType | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || !(RELATED_DOCUMENT_ENTITY_TYPES as readonly string[]).includes(value.trim())) {
    invalid("Loại đối tượng liên kết không hợp lệ.");
  }
  return value.trim() as RelatedDocumentEntityType;
}

function readDocumentKind(value: unknown, required: boolean): DocumentKind | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || !Object.values(DOCUMENT_KINDS).includes(value.trim() as DocumentKind)) {
    invalid("Loại văn bản liên quan không hợp lệ.");
  }
  return value.trim() as DocumentKind;
}

function hasUsableFileMeta(file?: UploadedRelatedDocumentFile) {
  return Boolean(file && (file.size > 0 || (typeof file.originalname === "string" && file.originalname.trim().length > 0)));
}

function parseCreateBody(value: unknown): CreateRelatedDocumentDto {
  const input = asRecord(value);
  if (Object.keys(input).some((key) => !(CREATE_FIELDS as readonly string[]).includes(key))) {
    invalid("Có trường không được hỗ trợ.");
  }
  return {
    entityType: readEntityType(input.entityType, true)!,
    entityId: readOptionalString(input, "entityId", "Mã đối tượng liên kết", true)!,
    documentKind: readDocumentKind(input.documentKind, true)!,
    title: readOptionalString(input, "title", "Tiêu đề văn bản", true)!,
    documentNumber: readOptionalString(input, "documentNumber", "Số hiệu văn bản", false),
    issuingAuthority: readOptionalString(input, "issuingAuthority", "Cơ quan ban hành", false),
    issuedDate: readDate(input, "issuedDate", "Ngày ban hành"),
    note: readOptionalString(input, "note", "Ghi chú", false),
    scientificDocumentId: readOptionalString(input, "scientificDocumentId", "Mã văn bản kho chung", false) || undefined,
    fileRecordId: readOptionalString(input, "fileRecordId", "Mã tệp đính kèm", false) || undefined,
    originalFileName: readOptionalString(input, "originalFileName", "Tên tệp", false) || undefined
  };
}

export function validateCreateRelatedDocument(value: unknown, file?: UploadedRelatedDocumentFile): CreateRelatedDocumentDto {
  const dto = parseCreateBody(value);
  const hasFile = hasUsableFileMeta(file);
  const sources = [Boolean(dto.scientificDocumentId), Boolean(dto.fileRecordId), hasFile].filter(Boolean).length;
  if (sources === 0) {
    invalid("Phải chọn văn bản từ kho, tệp đính kèm có sẵn hoặc tải lên tệp mới.");
  }
  if (sources > 1) {
    invalid("Chỉ được chọn một nguồn văn bản (liên kết kho văn bản, tệp có sẵn hoặc tải tệp mới).");
  }
  if (hasFile && (!file?.buffer || file.buffer.length === 0 || file.size <= 0)) {
    invalid("Tệp văn bản tải lên không hợp lệ hoặc rỗng.");
  }
  return dto;
}

export const createRelatedDocumentPipe: PipeTransform<unknown, CreateRelatedDocumentDto> = {
  transform(value) {
    return parseCreateBody(value);
  }
};

export const updateRelatedDocumentPipe: PipeTransform<unknown, UpdateRelatedDocumentDto> = {
  transform(value) {
    const input = asRecord(value ?? {});
    if (Object.keys(input).some((key) => !(UPDATE_FIELDS as readonly string[]).includes(key))) {
      invalid("Có trường không được hỗ trợ.");
    }
    const status = input.status;
    if (status !== undefined && (typeof status !== "string" || !(RELATED_DOCUMENT_STATUSES as readonly string[]).includes(status))) {
      invalid("Trạng thái văn bản không hợp lệ.");
    }
    const fields: UpdateRelatedDocumentDto = {
      documentKind: readDocumentKind(input.documentKind, false),
      title: input.title !== undefined ? readOptionalString(input, "title", "Tiêu đề văn bản", true) : undefined,
      documentNumber: readOptionalString(input, "documentNumber", "Số hiệu văn bản", false),
      issuingAuthority: readOptionalString(input, "issuingAuthority", "Cơ quan ban hành", false),
      issuedDate: readDate(input, "issuedDate", "Ngày ban hành"),
      note: readOptionalString(input, "note", "Ghi chú", false),
      status: status as RelatedDocumentStatus | undefined
    };
    return Object.fromEntries(Object.entries(fields).filter(([, item]) => item !== undefined)) as UpdateRelatedDocumentDto;
  }
};

export const queryRelatedDocumentsPipe: PipeTransform<unknown, QueryRelatedDocumentsDto> = {
  transform(value) {
    const input = asRecord(value ?? {});
    const read = (key: "entityType" | "entityId" | "documentKind" | "search" | "status") => {
      const item = input[key];
      if (item === undefined) return undefined;
      if (typeof item !== "string") invalid("Tham số tìm kiếm không hợp lệ.");
      return item.trim();
    };
    const rawEntityType = read("entityType");
    const entityType = rawEntityType && rawEntityType !== "ALL" ? readEntityType(rawEntityType, true) : undefined;
    const entityId = read("entityId") || undefined;
    if (entityId && entityId.length > LIMITS.entityId) invalid(`Mã đối tượng tối đa ${LIMITS.entityId} ký tự.`);
    const rawKind = read("documentKind");
    const documentKind = rawKind && rawKind !== "ALL" ? readDocumentKind(rawKind, true) : undefined;
    const search = read("search") || undefined;
    if (search && search.length > LIMITS.search) invalid(`Từ khoá tối đa ${LIMITS.search} ký tự.`);
    const rawStatus = read("status") || undefined;
    if (rawStatus && !(RELATED_DOCUMENT_STATUSES as readonly string[]).includes(rawStatus)) {
      invalid("Trạng thái văn bản không hợp lệ.");
    }
    return {
      entityType,
      entityId,
      documentKind,
      search,
      status: rawStatus as RelatedDocumentStatus | undefined
    };
  }
};
