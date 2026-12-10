import { BadRequestException, type PipeTransform } from "@nestjs/common";
import { readCode, readText } from "../../proposals-shared/proposal-validation.js";

export const RESEARCH_PROPOSAL_ENTITY_TYPE = "research_proposal";
export const APPROVED_PROJECT_ENTITY_TYPE = "approved_project";
export const FUNDING_VOUCHER_PURPOSE = "FUNDING_VOUCHER";
export const HISTORICAL_ARCHIVE_PURPOSE = "HISTORICAL_ARCHIVE";
/** Story 5.6: tệp hành chính nộp khi hồ sơ `under_review`; không sửa/xóa, không vào ảnh chụp nộp hồ sơ. */
export const EVALUATION_FILE_PURPOSES = ["MEETING_MATERIAL", "COUNCIL_MINUTES"];
export const ETHICS_DOSSIER_ENTITY_TYPE = "ethics_dossier";
export const ACCEPTANCE_DOSSIER_ENTITY_TYPE = "acceptance_dossier";
export const SCIENTIFIC_CONFERENCE_ENTITY_TYPE = "scientific_conference";

export class ListFilesDto {
  relatedEntityType!: string;
  relatedEntityId!: string;
}

export class UploadFileDto extends ListFilesDto {
  contextVersion?: unknown;
  filePurpose!: string;
  originalFileName?: string;
  description?: string | null;
}

export class UpdateFileDto {
  contextVersion?: unknown;
  description!: string | null;
}

function assertRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException({ message: "Dữ liệu tệp không hợp lệ." });
  }
  return value as Record<string, unknown>;
}

function validateRelatedEntity(input: Record<string, unknown>) {
  const relatedEntityType = readCode(input.relatedEntityType, "relatedEntityType");
  if (![RESEARCH_PROPOSAL_ENTITY_TYPE, APPROVED_PROJECT_ENTITY_TYPE, ETHICS_DOSSIER_ENTITY_TYPE, ACCEPTANCE_DOSSIER_ENTITY_TYPE, SCIENTIFIC_CONFERENCE_ENTITY_TYPE].includes(relatedEntityType)) {
    throw new BadRequestException({ message: "Loại thực thể liên kết chưa được hỗ trợ." });
  }
  readText(input.relatedEntityId, "relatedEntityId", 80);
}

function readOptionalDescription(value: unknown) {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || value === "") {
    return null;
  }
  return readText(value, "description", 500);
}

export const uploadFilePipe: PipeTransform<unknown, UploadFileDto> = {
  transform(value: unknown) {
    const input = assertRecord(value);
    validateRelatedEntity(input);
    if (typeof input.contextVersion === "string") {
      const trimmed = input.contextVersion.trim();
      if (!trimmed) {
        delete input.contextVersion;
      } else if (input.relatedEntityType === SCIENTIFIC_CONFERENCE_ENTITY_TYPE && !trimmed.startsWith("{")) {
        input.contextVersion = trimmed;
      } else {
        try {
          input.contextVersion = JSON.parse(trimmed);
        } catch {
          throw new BadRequestException({ message: "Ngữ cảnh tệp không hợp lệ." });
        }
      }
    }
    readCode(input.filePurpose, "filePurpose");
    return {
      ...input,
      relatedEntityType: input.relatedEntityType,
      relatedEntityId: input.relatedEntityId,
      filePurpose: input.filePurpose,
      originalFileName: input.originalFileName === undefined ? undefined : readText(input.originalFileName, "originalFileName", 255),
      description: readOptionalDescription(input.description)
    } as UploadFileDto;
  }
};

export const listFilesPipe: PipeTransform<unknown, ListFilesDto> = {
  transform(value: unknown) {
    const input = assertRecord(value);
    validateRelatedEntity(input);
    return input as unknown as ListFilesDto;
  }
};

export const updateFilePipe: PipeTransform<unknown, UpdateFileDto> = {
  transform(value: unknown) {
    const input = assertRecord(value);
    if (!Object.hasOwn(input, "description")) {
      throw new BadRequestException({ message: "Chưa có metadata tệp cần cập nhật." });
    }
    return {
      contextVersion: input.contextVersion,
      description: readOptionalDescription(input.description) ?? null
    };
  }
};
