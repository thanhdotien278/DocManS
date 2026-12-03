import { BadRequestException, type PipeTransform } from "@nestjs/common";
import { readCode, readText } from "../proposals-shared/proposal-validation.js";

const PORTFOLIO_VALIDATION_MESSAGE = "Dữ liệu mảng phụ trách không hợp lệ.";

export class CreateManagementPortfolioDto {
  officerUserId!: string;
  proposalTypeCode?: string | null;
  proposalNatureCode?: string | null;
}

export type NormalizedCreateManagementPortfolioDto = {
  officerUserId: string;
  proposalTypeCode: string | null;
  proposalNatureCode: string | null;
};

function readNullableCatalogCode(value: unknown, field: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new BadRequestException({ message: `${field} không hợp lệ.` });
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return readCode(trimmed, field);
}

/** Chuẩn hoá payload tạo mảng phụ trách: trim và đưa chuỗi rỗng về `null`. */
export function normalizeCreateManagementPortfolioInput(value: unknown): NormalizedCreateManagementPortfolioDto {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException({ message: PORTFOLIO_VALIDATION_MESSAGE });
  }
  const input = value as Record<string, unknown>;
  return {
    officerUserId: readText(input.officerUserId, "officerUserId", 120),
    proposalTypeCode: readNullableCatalogCode(input.proposalTypeCode, "proposalTypeCode"),
    proposalNatureCode: readNullableCatalogCode(input.proposalNatureCode, "proposalNatureCode")
  };
}

export const createManagementPortfolioPipe: PipeTransform<unknown, CreateManagementPortfolioDto> = {
  transform(value: unknown) {
    return normalizeCreateManagementPortfolioInput(value);
  }
};
