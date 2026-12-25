import { BadRequestException, type PipeTransform } from "@nestjs/common";
import { ACCEPTANCE_COUNCIL_ROLES } from "./acceptance-council.service.js";
import {
  IRB_COUNCIL_ROLES,
  IRB_RECOMMENDATIONS,
  IRB_RISK_LEVELS,
  type IrbCouncilRole,
  type IrbRecommendation,
  type IrbRiskLevel
} from "./irb-council.service.js";
import { readCode, readDate, readOptionalDate, readOptionalText, readText } from "../proposals-shared/proposal-validation.js";

export class ProjectMutationDto { contextVersion?: unknown; }
export class CreateProjectDto extends ProjectMutationDto { proposalId!: string; }
export class AssignProjectOfficerDto extends ProjectMutationDto { officerUserId!: string; reason?: string; }
export class RevokeProjectOfficerDto extends ProjectMutationDto { reason!: string; }
export class ProjectReportDto extends ProjectMutationDto { reportId?: string; checkpointId?: string | null; reportingPeriodStart?: Date; reportingPeriodEnd?: Date; deadline?: Date; progressResults!: string; issuesRecommendations?: string; milestoneContext?: unknown; evidenceFileIds?: string[]; }
export class ProjectReportReviewDto extends ProjectMutationDto { reportId?: string; reason?: string; responseDeadline?: Date; internalNote?: string; unresolvedIssues?: string; }
export class ProjectReportSubmissionDto extends ProjectMutationDto { evidenceFileIds?: string[]; }
export class ProjectRequestDto extends ProjectMutationDto { requestId?: string; currentValues?: unknown; proposedValues!: unknown; reason!: string; evidenceFileIds?: string[]; }
export class ProjectDecisionDto extends ProjectMutationDto { reason?: string; note?: string; decisionNumber?: string; responseDeadline?: Date; }

function record(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException({ message: "Dữ liệu đề tài không hợp lệ." });
  return value as Record<string, unknown>;
}

function context(input: Record<string, unknown>) {
  const value = input.contextVersion;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { throw new BadRequestException({ message: "Ngữ cảnh phân quyền không hợp lệ." }); }
}

function ids(value: unknown, field: string) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 100 || value.some((item) => typeof item !== "string" || !item.trim())) throw new BadRequestException({ message: `${field} không hợp lệ.` });
  return value.map((item) => String(item).trim());
}

export const createProjectPipe: PipeTransform<unknown, CreateProjectDto> = { transform(value) { const input = record(value); return { proposalId: readText(input.proposalId, "proposalId", 80), contextVersion: context(input) }; } };
export const ethicsSectionPipe: PipeTransform<unknown, ProjectMutationDto & { section: unknown; value: unknown }> = { transform(value) { const input = record(value); return { contextVersion: context(input), section: input.section, value: input.value }; } };
export type EthicsSupplementDto = ProjectMutationDto & { reason?: string; deadline?: Date | null; responseDeadline?: Date | null };
export const ethicsSupplementPipe: PipeTransform<unknown, EthicsSupplementDto> = { transform(value) {
  const input = record(value ?? {});
  const rawReason = typeof input.reason === "string" ? input.reason.trim() : input.reason;
  const rawDeadline = input.deadline !== undefined ? input.deadline : input.responseDeadline;
  let deadline: Date | null | undefined;
  if (rawDeadline === null || rawDeadline === "") deadline = null;
  else if (rawDeadline !== undefined) deadline = readCalendarOrIsoDate(rawDeadline, "Hạn bổ sung");
  return { reason: readOptionalText(rawReason, "reason", 2000), deadline, responseDeadline: deadline, contextVersion: context(input) };
} };
export const projectMilestoneProgressPipe: PipeTransform<unknown, ProjectMutationDto & { progressPercent: number }> = { transform(value) {
  const input = record(value);
  const percent = input.progressPercent;
  if (typeof percent !== "number" || !Number.isInteger(percent) || percent < 0 || percent > 99) throw new BadRequestException({ message: "Phần trăm hoàn thành phải là số nguyên từ 0 đến 99; mốc chỉ đạt 100% khi báo cáo gắn mốc được chấp nhận." });
  return { progressPercent: percent, contextVersion: context(input) };
} };
export const projectMutationPipe: PipeTransform<unknown, ProjectMutationDto> = { transform(value) { const input = record(value ?? {}); return { contextVersion: context(input) }; } };
export const projectPlanItemPipe: PipeTransform<unknown, { changes: Record<string, unknown>; reason?: string; contextVersion: ProjectMutationDto["contextVersion"] }> = { transform(value) { const input = record(value); return { changes: record(input.changes), reason: readOptionalText(input.reason, "reason", 1000), contextVersion: context(input) }; } };
export const assignProjectOfficerPipe: PipeTransform<unknown, AssignProjectOfficerDto> = { transform(value) { const input = record(value); return { officerUserId: readText(input.officerUserId, "officerUserId", 80), reason: readOptionalText(input.reason, "reason", 1000), contextVersion: context(input) }; } };
export const revokeProjectOfficerPipe: PipeTransform<unknown, RevokeProjectOfficerDto> = { transform(value) { const input = record(value); return { reason: readText(input.reason, "reason", 1000), contextVersion: context(input) }; } };

export const projectReportPipe: PipeTransform<unknown, ProjectReportDto> = { transform(value) {
  const input = record(value);
  const result: ProjectReportDto = {
    reportId: input.reportId === undefined ? undefined : readText(input.reportId, "reportId", 80),
    checkpointId: input.checkpointId === null ? null : input.checkpointId === undefined || input.checkpointId === "" ? undefined : readText(input.checkpointId, "checkpointId", 80),
    reportingPeriodStart: readOptionalDate(input.reportingPeriodStart, "reportingPeriodStart"),
    reportingPeriodEnd: readOptionalDate(input.reportingPeriodEnd, "reportingPeriodEnd"),
    deadline: readOptionalDate(input.deadline, "deadline"),
    progressResults: readText(input.progressResults, "progressResults", 10000),
    issuesRecommendations: readOptionalText(input.issuesRecommendations, "issuesRecommendations", 10000),
    milestoneContext: input.milestoneContext,
    evidenceFileIds: ids(input.evidenceFileIds, "evidenceFileIds"),
    contextVersion: context(input)
  };
  if (result.reportingPeriodStart && result.reportingPeriodEnd && result.reportingPeriodEnd <= result.reportingPeriodStart) throw new BadRequestException({ message: "Kỳ báo cáo không hợp lệ." });
  return result;
} };

export const projectReportReviewPipe: PipeTransform<unknown, ProjectReportReviewDto> = { transform(value) { const input = record(value); return { reason: readOptionalText(input.reason, "reason", 2000), responseDeadline: readOptionalDate(input.responseDeadline, "responseDeadline"), internalNote: readOptionalText(input.internalNote, "internalNote", 2000), unresolvedIssues: readOptionalText(input.unresolvedIssues, "unresolvedIssues", 2000), contextVersion: context(input) }; } };
export const projectReportSubmissionPipe: PipeTransform<unknown, ProjectReportSubmissionDto> = { transform(value) { const input = record(value); return { evidenceFileIds: ids(input.evidenceFileIds, "evidenceFileIds"), contextVersion: context(input) }; } };

function readJsonObject(value: unknown, field: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException({ message: `${field} không hợp lệ.` });
  return value;
}

export const projectRequestPipe: PipeTransform<unknown, ProjectRequestDto> = { transform(value) {
  const input = record(value);
  return {
    requestId: input.requestId === undefined ? undefined : readText(input.requestId, "requestId", 80),
    currentValues: input.currentValues === undefined ? undefined : readJsonObject(input.currentValues, "currentValues"),
    proposedValues: readJsonObject(input.proposedValues, "proposedValues"),
    reason: readText(input.reason, "reason", 5000),
    evidenceFileIds: ids(input.evidenceFileIds, "evidenceFileIds"),
    contextVersion: context(input)
  };
} };

const blankToUndef = (value: unknown) => (typeof value === "string" && !value.trim() ? undefined : value);

export const projectDecisionPipe: PipeTransform<unknown, ProjectDecisionDto> = { transform(value) { const input = record(value ?? {}); return { reason: readOptionalText(blankToUndef(input.reason), "reason", 2000), note: readOptionalText(blankToUndef(input.note), "note", 2000), decisionNumber: readOptionalText(blankToUndef(input.decisionNumber), "decisionNumber", 80), responseDeadline: readOptionalDate(input.responseDeadline, "responseDeadline"), contextVersion: context(input) }; } };

export const projectWithdrawPipe: PipeTransform<unknown, ProjectDecisionDto> = { transform(value) { const input = record(value ?? {}); return { reason: readText(input.reason, "reason", 2000), contextVersion: context(input) }; } };

export const projectFundingPipe: PipeTransform<unknown, ProjectMutationDto> = { transform(value) {
  const input = record(value);
  return { kind: readCode(input.kind, "kind"), amount: input.amount, recordedOn: readText(input.recordedOn, "recordedOn", 10), note: readOptionalText(input.note, "note", 2000), entryId: input.entryId === undefined ? undefined : readText(input.entryId, "entryId", 80), fileRecordIds: ids(input.fileRecordIds, "fileRecordIds") } as ProjectMutationDto;
} };

export const projectFundingIncreasePipe: PipeTransform<unknown, ProjectMutationDto> = { transform(value) {
  const input = record(value);
  return { amount: input.amount, reason: readText(input.reason, "reason", 1000), fileRecordIds: ids(input.fileRecordIds, "fileRecordIds"), contextVersion: context(input) } as ProjectMutationDto;
} };

export const projectLiquidationPipe: PipeTransform<unknown, ProjectMutationDto> = { transform(value) {
  const input = record(value);
  return { report: readText(input.report, "report", 10000), recoveredAmount: input.recoveredAmount ?? 0, fileRecordIds: ids(input.fileRecordIds, "fileRecordIds"), contextVersion: context(input) } as ProjectMutationDto;
} };

export const acceptanceCouncilInvitePipe: PipeTransform<unknown, ProjectMutationDto> = { transform(value) {
  const input = record(value);
  const councilRole = readCode(input.councilRole, "councilRole");
  if (!(ACCEPTANCE_COUNCIL_ROLES as readonly string[]).includes(councilRole)) throw new BadRequestException({ message: "Chọn vị trí trong hội đồng." });
  return { userId: readText(input.userId, "userId", 80), councilRole, contextVersion: context(input) } as ProjectMutationDto;
} };
export type IrbCouncilDraftDto = ProjectMutationDto & { plannedMeetingDate: Date | null };
export type IrbCouncilInviteDto = ProjectMutationDto & { userId: string; councilRole: IrbCouncilRole };
export type IrbCouncilRespondDto = ProjectMutationDto & { decision: "accept" | "decline"; reason?: string };
export type IrbReviewDto = ProjectMutationDto & { recommendation?: IrbRecommendation | null; comment?: string };
export type IrbConclusionDto = ProjectMutationDto & {
  decision?: IrbRecommendation;
  riskLevel?: IrbRiskLevel;
  researchSubjects?: string;
  meetingDate?: Date | null;
  summaryComment?: string;
  conditionsOrRequirements?: string | null;
  supplementDeadline?: Date | null;
};

function readCalendarOrIsoDate(raw: unknown, field: string): Date {
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    const trimmed = raw.trim();
    const parsed = new Date(`${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== trimmed) {
      throw new BadRequestException({ message: `${field} không hợp lệ.` });
    }
    return parsed;
  }
  return readDate(raw, field);
}

function readCouncilRespond(value: unknown): IrbCouncilRespondDto {
  const input = record(value);
  if (input.decision !== "accept" && input.decision !== "decline") throw new BadRequestException({ message: "Chọn chấp nhận hoặc từ chối lời mời." });
  const rawReason = typeof input.reason === "string" ? input.reason.trim() : input.reason;
  const reason = readOptionalText(rawReason, "reason", 2000);
  if (input.decision === "decline" && !reason) throw new BadRequestException({ code: "DECLINE_REASON_REQUIRED", message: "Nhập lý do từ chối lời mời." });
  return { decision: input.decision, reason };
}

export const acceptanceCouncilRespondPipe: PipeTransform<unknown, ProjectMutationDto> = { transform: readCouncilRespond };

export const irbCouncilDraftPipe: PipeTransform<unknown, IrbCouncilDraftDto> = { transform(value) {
  const input = record(value ?? {});
  const raw = input.plannedMeetingDate;
  if (raw === undefined || raw === null || raw === "") {
    return { plannedMeetingDate: null, contextVersion: context(input) };
  }
  return { plannedMeetingDate: readCalendarOrIsoDate(raw, "Ngày họp dự kiến"), contextVersion: context(input) };
} };
export const irbCouncilInvitePipe: PipeTransform<unknown, IrbCouncilInviteDto> = { transform(value) {
  const input = record(value);
  const councilRole = readCode(input.councilRole, "councilRole");
  if (!(IRB_COUNCIL_ROLES as readonly string[]).includes(councilRole)) throw new BadRequestException({ message: "Chọn vị trí trong hội đồng IRB." });
  return { userId: readText(input.userId, "userId", 80), councilRole: councilRole as IrbCouncilRole, contextVersion: context(input) };
} };
export const irbCouncilRespondPipe: PipeTransform<unknown, IrbCouncilRespondDto> = { transform: readCouncilRespond };

export const irbReviewPipe: PipeTransform<unknown, IrbReviewDto> = { transform(value) {
  const input = record(value ?? {});
  let recommendation: IrbRecommendation | null | undefined;
  if (input.recommendation === null || input.recommendation === "") {
    recommendation = null;
  } else if (input.recommendation !== undefined) {
    const code = readCode(input.recommendation, "recommendation");
    if (!(IRB_RECOMMENDATIONS as readonly string[]).includes(code)) {
      throw new BadRequestException({ message: "Ý kiến đề nghị nhận xét IRB không hợp lệ." });
    }
    recommendation = code as IrbRecommendation;
  }
  let comment: string | undefined;
  if (input.comment !== undefined) {
    if (typeof input.comment !== "string" || input.comment.length > 20000) {
      throw new BadRequestException({ message: "Nội dung nhận xét chuyên môn không hợp lệ." });
    }
    comment = input.comment;
  }
  return { recommendation, comment, contextVersion: context(input) };
} };

export const irbConclusionPipe: PipeTransform<unknown, IrbConclusionDto> = { transform(value) {
  const input = record(value ?? {});
  let decision: IrbRecommendation | undefined;
  if (input.decision !== undefined && input.decision !== null && input.decision !== "") {
    const code = readCode(input.decision, "decision");
    if (!(IRB_RECOMMENDATIONS as readonly string[]).includes(code)) {
      throw new BadRequestException({ message: "Quyết định kết luận hội đồng IRB không hợp lệ." });
    }
    decision = code as IrbRecommendation;
  }
  let riskLevel: IrbRiskLevel | undefined;
  if (input.riskLevel !== undefined && input.riskLevel !== null && input.riskLevel !== "") {
    const code = readCode(input.riskLevel, "riskLevel");
    if (!(IRB_RISK_LEVELS as readonly string[]).includes(code)) {
      throw new BadRequestException({ message: "Mức độ rủi ro nghiên cứu không hợp lệ." });
    }
    riskLevel = code as IrbRiskLevel;
  }
  let researchSubjects: string | undefined;
  if (input.researchSubjects !== undefined) {
    if (typeof input.researchSubjects !== "string" || input.researchSubjects.length > 5000) {
      throw new BadRequestException({ message: "Đối tượng nghiên cứu không hợp lệ." });
    }
    researchSubjects = input.researchSubjects;
  }
  let meetingDate: Date | null | undefined;
  if (input.meetingDate === null || input.meetingDate === "") {
    meetingDate = null;
  } else if (input.meetingDate !== undefined) {
    meetingDate = readCalendarOrIsoDate(input.meetingDate, "Ngày họp hội đồng IRB");
  }
  let summaryComment: string | undefined;
  if (input.summaryComment !== undefined) {
    if (typeof input.summaryComment !== "string" || input.summaryComment.length > 20000) {
      throw new BadRequestException({ message: "Ý kiến kết luận hội đồng không hợp lệ." });
    }
    summaryComment = input.summaryComment;
  }
  let conditionsOrRequirements: string | null | undefined;
  if (input.conditionsOrRequirements === null || input.conditionsOrRequirements === "") {
    conditionsOrRequirements = null;
  } else if (input.conditionsOrRequirements !== undefined) {
    if (typeof input.conditionsOrRequirements !== "string" || input.conditionsOrRequirements.length > 10000) {
      throw new BadRequestException({ message: "Điều kiện hoặc yêu cầu chỉnh sửa không hợp lệ." });
    }
    conditionsOrRequirements = input.conditionsOrRequirements;
  }
  let supplementDeadline: Date | null | undefined;
  if (input.supplementDeadline === null || input.supplementDeadline === "") {
    supplementDeadline = null;
  } else if (input.supplementDeadline !== undefined) {
    supplementDeadline = readCalendarOrIsoDate(input.supplementDeadline, "Hạn bổ sung");
  }
  return {
    decision,
    riskLevel,
    researchSubjects,
    meetingDate,
    summaryComment,
    conditionsOrRequirements,
    supplementDeadline,
    contextVersion: context(input)
  };
} };
export const acceptanceResultPipe: PipeTransform<unknown, ProjectMutationDto> = { transform(value) {
  const input = record(value);
  if (input.outcome !== "accepted" && input.outcome !== "failed") throw new BadRequestException({ message: "Kết quả nghiệm thu chỉ là đạt (accepted) hoặc không đạt (failed)." });
  if (input.comment !== undefined && input.comment !== null && (typeof input.comment !== "string" || input.comment.length > 10000)) throw new BadRequestException({ message: "Nhận xét không hợp lệ." });
  return { outcome: input.outcome, comment: input.comment ?? "", contextVersion: context(input) } as ProjectMutationDto;
} };

export function readRequestType(value: unknown) {
  const type = readCode(value, "requestType").toLowerCase();
  if (type !== "adjustment" && type !== "extension") throw new BadRequestException({ message: "requestType chỉ được là adjustment hoặc extension." });
  return type;
}

export function readProjectDate(value: unknown, field: string) { return readDate(value, field); }
