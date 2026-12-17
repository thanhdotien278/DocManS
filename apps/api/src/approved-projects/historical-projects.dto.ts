import { BadRequestException, type PipeTransform } from "@nestjs/common";
import { readOptionalCode, readOptionalText, readText } from "../proposals-shared/proposal-validation.js";
import { readFundingAmount } from "./project-funding.js";

export const HISTORICAL_PROJECT_ORIGIN = "historical_import" as const;
export const HISTORICAL_PROJECT_STATUSES = ["closed", "accepted", "failed", "executing", "paused"] as const;
export type HistoricalProjectStatus = (typeof HISTORICAL_PROJECT_STATUSES)[number];
export const HISTORICAL_MIN_YEAR = 1950;
export const HISTORICAL_MAX_EXCEL_ROWS = 500;

export type HistoricalMemberInput = {
  userId?: string | null;
  name: string;
  participationRole: "TOPIC_MEMBER" | "TOPIC_SECRETARY";
};

export type CreateHistoricalProjectDto = {
  code: string;
  title: string;
  historicalYear: number;
  hostOrganizationUnitId: string;
  status: HistoricalProjectStatus;
  startDate?: string;
  endDate?: string;
  proposalTypeCode?: string;
  researchFieldCode?: string;
  proposalNatureCode?: string;
  piUserId?: string;
  piName?: string;
  members: HistoricalMemberInput[];
  summary?: string;
  objectives?: string;
  approvalDecisionNumber?: string;
  acceptanceResult?: string;
  archiveNote?: string;
  approvedBudget?: number;
  disbursedAmount?: number;
  settledAmount?: number;
};

function assertRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException({ message: "Dữ liệu đề tài các năm trước không hợp lệ." });
  }
  return value as Record<string, unknown>;
}

function readYear(value: unknown): number {
  const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  const maxYear = new Date().getUTCFullYear();
  if (typeof num !== "number" || !Number.isInteger(num) || num < HISTORICAL_MIN_YEAR || num > maxYear) {
    throw new BadRequestException({
      message: `Năm thực hiện phải là số nguyên từ ${HISTORICAL_MIN_YEAR} đến ${maxYear}.`
    });
  }
  return num;
}

function readDayString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    throw new BadRequestException({ message: `${field} phải đúng định dạng YYYY-MM-DD.` });
  }
  const parsed = new Date(`${value.trim()}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value.trim()) {
    throw new BadRequestException({ message: `${field} không hợp lệ.` });
  }
  return value.trim();
}

function readOptionalMoney(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return readFundingAmount(value, label);
}

function readMembers(value: unknown): HistoricalMemberInput[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 50) {
    throw new BadRequestException({ message: "Danh sách thành viên không hợp lệ (tối đa 50 người)." });
  }
  const members: HistoricalMemberInput[] = [];
  let secretaryCount = 0;
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new BadRequestException({ message: "Thông tin thành viên không hợp lệ." });
    }
    const row = item as Record<string, unknown>;
    const userId = readOptionalText(row.userId, "Mã tài khoản thành viên", 80);
    const name = userId ? (readOptionalText(row.name, "Họ tên thành viên", 200) ?? "") : readText(row.name, "Họ tên thành viên", 200);
    const roleRaw = row.participationRole === undefined || row.participationRole === null || row.participationRole === "" ? "TOPIC_MEMBER" : row.participationRole;
    if (roleRaw !== "TOPIC_MEMBER" && roleRaw !== "TOPIC_SECRETARY") {
      throw new BadRequestException({ message: "Vai trò thành viên chỉ nhận TOPIC_MEMBER hoặc TOPIC_SECRETARY." });
    }
    if (roleRaw === "TOPIC_SECRETARY") secretaryCount += 1;
    members.push({ userId: userId ?? null, name, participationRole: roleRaw });
  }
  if (secretaryCount > 1) {
    throw new BadRequestException({ message: "Mỗi đề tài chỉ có tối đa một Thư ký đề tài." });
  }
  return members;
}

export const createHistoricalProjectPipe: PipeTransform<unknown, CreateHistoricalProjectDto> = {
  transform(value: unknown): CreateHistoricalProjectDto {
    const input = assertRecord(value);
    const code = readText(input.code, "Mã đề tài", 60);
    const title = readText(input.title, "Tên đề tài", 500);
    if (title.length < 5) {
      throw new BadRequestException({ message: "Tên đề tài phải có ít nhất 5 ký tự." });
    }
    const historicalYear = readYear(input.historicalYear);
    const hostOrganizationUnitId = readText(input.hostOrganizationUnitId, "Đơn vị chủ trì", 80);
    const statusRaw = input.status === undefined || input.status === null || input.status === "" ? "closed" : input.status;
    if (typeof statusRaw !== "string" || !HISTORICAL_PROJECT_STATUSES.includes(statusRaw as HistoricalProjectStatus)) {
      throw new BadRequestException({
        message: "Trạng thái đề tài năm trước chỉ nhận: closed, accepted, failed, executing hoặc paused."
      });
    }
    const startDate = readDayString(input.startDate, "Ngày bắt đầu");
    const endDate = readDayString(input.endDate, "Ngày kết thúc");
    const effectiveStart = startDate ?? `${historicalYear}-01-01`;
    const effectiveEnd = endDate ?? `${historicalYear}-12-31`;
    if (effectiveStart > effectiveEnd) {
      throw new BadRequestException({ message: "Ngày kết thúc không được trước ngày bắt đầu." });
    }

    const piUserId = readOptionalText(input.piUserId, "Mã tài khoản chủ nhiệm", 80);
    const piName = readOptionalText(input.piName, "Họ tên chủ nhiệm", 200);
    if (!piUserId && !piName) {
      throw new BadRequestException({ message: "Cần chọn tài khoản hoặc nhập họ tên Chủ nhiệm đề tài." });
    }

    const approvedBudget = readOptionalMoney(input.approvedBudget, "Kinh phí được duyệt");
    const disbursedAmount = readOptionalMoney(input.disbursedAmount, "Kinh phí đã giải ngân");
    const settledAmount = readOptionalMoney(input.settledAmount, "Kinh phí đã quyết toán");
    const grant = approvedBudget ?? 0;
    const disbursed = disbursedAmount ?? 0;
    const settled = settledAmount ?? 0;
    if (disbursed > grant) {
      throw new BadRequestException({ message: "Số đã giải ngân không được vượt kinh phí được duyệt." });
    }
    if (settled > disbursed) {
      throw new BadRequestException({ message: "Số đã quyết toán không được vượt số đã giải ngân." });
    }

    return {
      code,
      title,
      historicalYear,
      hostOrganizationUnitId,
      status: statusRaw as HistoricalProjectStatus,
      startDate,
      endDate,
      proposalTypeCode: readOptionalCode(input.proposalTypeCode, "Mã cấp/loại đề tài"),
      researchFieldCode: readOptionalCode(input.researchFieldCode, "Mã lĩnh vực"),
      proposalNatureCode: readOptionalCode(input.proposalNatureCode, "Mã tính chất"),
      piUserId,
      piName,
      members: readMembers(input.members),
      summary: readOptionalText(input.summary, "Tóm tắt đề tài", 5000),
      objectives: readOptionalText(input.objectives, "Mục tiêu đề tài", 5000),
      approvalDecisionNumber: readOptionalText(input.approvalDecisionNumber, "Số quyết định", 120),
      acceptanceResult: readOptionalText(input.acceptanceResult, "Kết quả nghiệm thu", 200),
      archiveNote: readOptionalText(input.archiveNote, "Ghi chú lưu trữ", 2000),
      approvedBudget,
      disbursedAmount,
      settledAmount
    };
  }
};
