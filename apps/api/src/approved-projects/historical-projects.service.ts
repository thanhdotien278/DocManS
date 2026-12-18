import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import { AuditLogService } from "../auth/audit-log.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import { sanitizeSpreadsheetText } from "../dashboard/dashboard-export.service.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { assertValidUpload, defaultFileConfig, readMaxUploadBytes } from "../modules/files/file-validation.js";
import { readTransactionClockV1 } from "../permissions/authorization-v1.service.js";
import { recordParticipantWaiver } from "../proposal-evaluations/proposal-evaluation-support.js";
import { participantPolicyFor, readParticipantPolicy } from "../proposals-shared/participant-policy.js";
import { getOrganizationScopeIds, isResearchManagementStaff } from "../proposals-shared/proposal-access.js";
import { isSerializationFailure } from "../proposals-shared/proposal-mutation.js";
import {
  HISTORICAL_MAX_EXCEL_ROWS,
  HISTORICAL_MIN_YEAR,
  HISTORICAL_PROJECT_ORIGIN,
  HISTORICAL_PROJECT_STATUSES,
  type CreateHistoricalProjectDto,
  type HistoricalMemberInput,
  type HistoricalProjectStatus
} from "./historical-projects.dto.js";
import { assertFundingInvariant, MAX_FUNDING_AMOUNT } from "./project-funding.js";

export type HistoricalImportMode = "all_or_nothing" | "skip_errors";

export type HistoricalExcelPreviewRow = {
  rowNumber: number;
  status: "valid" | "error";
  errors: string[];
  parsed: {
    code: string;
    title: string;
    historicalYear: number | null;
    hostOrganizationUnitCode: string;
    hostOrganizationUnitName: string;
    status: string;
    piName: string;
    piUsername: string;
    memberCount: number;
    approvedBudget: number;
    disbursedAmount: number;
    settledAmount: number;
  };
};

type UploadedExcelFile = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};

type ParsedExcelCandidate = {
  rowNumber: number;
  rawCode: string;
  rawTitle: string;
  rawYear: string;
  rawUnit: string;
  rawStatus: string;
  rawPiName: string;
  rawPiUsername: string;
  rawMembers: string;
  rawTypeCode: string;
  rawFieldCode: string;
  rawNatureCode: string;
  rawStartDate: string;
  rawEndDate: string;
  rawDecisionNumber: string;
  rawApprovedBudget: string;
  rawDisbursedAmount: string;
  rawSettledAmount: string;
  rawSummary: string;
};

const EXCEL_STATUS_MAP: Record<string, HistoricalProjectStatus> = {
  closed: "closed",
  "đóng/lưu trữ": "closed",
  "đã đóng": "closed",
  "lưu trữ": "closed",
  accepted: "accepted",
  "đã nghiệm thu": "accepted",
  failed: "failed",
  "không đạt": "failed",
  executing: "executing",
  "đang thực hiện": "executing",
  paused: "paused",
  "tạm dừng": "paused"
};

const STATUS_LABELS: Record<HistoricalProjectStatus, string> = {
  closed: "Đóng/lưu trữ",
  accepted: "Đã nghiệm thu",
  failed: "Không đạt",
  executing: "Đang thực hiện",
  paused: "Tạm dừng"
};

type PrismaDbClient = PrismaService | Prisma.TransactionClient;

function readErrorProperty(error: unknown, key: "code" | "message"): string | undefined {
  if (typeof error !== "object" || error === null || !(key in error)) return undefined;
  const value = (error as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function readErrorReason(error: unknown): string {
  if (typeof error === "object" && error !== null && "response" in error) {
    const response = (error as Record<string, unknown>).response;
    const responseCode = readErrorProperty(response, "code");
    if (responseCode) return responseCode;
  }
  return readErrorProperty(error, "code") ?? readErrorProperty(error, "message") ?? "FAILED";
}

const EXCEL_COLUMNS = [
  { header: "Mã đề tài (*)", width: 20 },
  { header: "Tên đề tài (*)", width: 42 },
  { header: "Năm thực hiện (*)", width: 16 },
  { header: "Mã đơn vị chủ trì (*)", width: 22 },
  { header: "Trạng thái", width: 18 },
  { header: "Chủ nhiệm - Họ tên (*)", width: 26 },
  { header: "Chủ nhiệm - Tài khoản", width: 22 },
  { header: "Thành viên (Tên hoặc Tên|Tài khoản|Vai trò, cách bởi ;)", width: 40 },
  { header: "Mã cấp/loại đề tài", width: 20 },
  { header: "Mã lĩnh vực", width: 18 },
  { header: "Mã tính chất", width: 18 },
  { header: "Ngày bắt đầu (YYYY-MM-DD)", width: 22 },
  { header: "Ngày kết thúc (YYYY-MM-DD)", width: 22 },
  { header: "Số QĐ giao/nghiệm thu", width: 24 },
  { header: "Kinh phí duyệt (đồng)", width: 20 },
  { header: "Đã giải ngân (đồng)", width: 20 },
  { header: "Đã quyết toán (đồng)", width: 20 },
  { header: "Tóm tắt / Ghi chú lưu trữ", width: 36 }
];

@Injectable()
export class HistoricalProjectsService {
  constructor(private readonly prisma: PrismaService, private readonly auditLog: AuditLogService) {}

  private async loadStaffActor(tx: PrismaDbClient, actorId: string): Promise<SafeUserContext> {
    const user = await tx.user.findUnique({
      where: { id: actorId },
      include: { organizationScopes: { include: { organizationUnit: true } } }
    });
    if (!user || user.status !== "active") {
      throw new ForbiddenException({ code: "ACCOUNT_INACTIVE", message: "Tài khoản hiện không hoạt động." });
    }
    const context: SafeUserContext = {
      id: user.id,
      username: user.username ?? "",
      displayName: user.displayName,
      systemRole: user.systemRole as SafeUserContext["systemRole"],
      unit: user.unit,
      organizationScopes: (user.organizationScopes ?? [])
        .filter((scope) => scope.organizationUnit?.status === "active")
        .map((scope) => ({
          id: scope.organizationUnit.id,
          code: scope.organizationUnit.code,
          name: scope.organizationUnit.name
        }))
    };
    if (!isResearchManagementStaff(context)) {
      throw new ForbiddenException({
        code: "ACTION_NOT_GRANTED",
        message: "Chỉ Chuyên viên Phòng KHQS mới được nhập đề tài các năm trước."
      });
    }
    if (context.organizationScopes.length === 0) {
      throw new ForbiddenException({
        code: "ORG_SCOPE_DENIED",
        message: "Tài khoản chuyên viên chưa được phân công phạm vi đơn vị quản lý."
      });
    }
    return context;
  }

  async canImport(actor: SafeUserContext): Promise<boolean> {
    return this.loadStaffActor(this.prisma, actor.id).then(
      () => true,
      () => false
    );
  }

  private async loadCatalogs(tx: PrismaDbClient) {
    const items = await tx.catalogItem.findMany({
      where: {
        status: "active",
        deletedAt: null,
        type: { in: ["proposal-type", "research-field", "proposal-nature"] }
      },
      select: { type: true, code: true, name: true },
      orderBy: [{ type: "asc" }, { name: "asc" }]
    });
    return {
      proposalTypes: items.filter((item) => item.type === "proposal-type"),
      researchFields: items.filter((item) => item.type === "research-field"),
      proposalNatures: items.filter((item) => item.type === "proposal-nature")
    };
  }

  async getImportMeta(actor: SafeUserContext) {
    const currentActor = await this.loadStaffActor(this.prisma, actor.id);
    const scopeIds = getOrganizationScopeIds(currentActor);
    const [catalogs, recentProjects] = await Promise.all([
      this.loadCatalogs(this.prisma),
      scopeIds.length
        ? this.prisma.approvedProject.findMany({
            where: {
              origin: HISTORICAL_PROJECT_ORIGIN,
              hostOrganizationUnitId: { in: scopeIds }
            },
            select: {
              id: true,
              code: true,
              title: true,
              status: true,
              historicalYear: true,
              importBatchId: true,
              createdAt: true,
              hostOrganizationUnit: { select: { id: true, code: true, name: true } }
            },
            orderBy: { createdAt: "desc" },
            take: 20
          })
        : Promise.resolve([])
    ]);

    return {
      canImport: true,
      currentYear: new Date().getUTCFullYear(),
      minYear: HISTORICAL_MIN_YEAR,
      allowedStatuses: HISTORICAL_PROJECT_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })),
      organizationUnits: currentActor.organizationScopes,
      catalogs,
      recentProjects: recentProjects.map((item) => ({
        ...item,
        createdAt: item.createdAt?.toISOString?.() ?? null
      }))
    };
  }

  async searchResearchers(actor: SafeUserContext, q = "") {
    await this.loadStaffActor(this.prisma, actor.id);
    const term = q.trim();
    const users = await this.prisma.user.findMany({
      where: {
        status: "active",
        systemRole: { notIn: ["SYSTEM_ADMIN", "STUDENT_USER"] },
        ...(term
          ? {
              OR: [
                { displayName: { contains: term, mode: "insensitive" } },
                { username: { contains: term, mode: "insensitive" } },
                { credentialEmail: { contains: term, mode: "insensitive" } },
                { researcherProfile: { fullName: { contains: term, mode: "insensitive" } } }
              ]
            }
          : {})
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        unit: true,
        systemRole: true,
        researcherProfile: { select: { fullName: true } }
      },
      orderBy: { displayName: "asc" },
      take: 25
    });
    return users.map((user) => ({
      id: user.id,
      username: user.username ?? "",
      displayName: user.researcherProfile?.fullName ?? user.displayName,
      unit: user.unit
    }));
  }

  private async persistHistoricalProject(
    tx: Prisma.TransactionClient,
    currentActor: SafeUserContext,
    dto: CreateHistoricalProjectDto,
    options: {
      unitName: string;
      piUser: { id: string; displayName: string } | null;
      memberUsers: Map<string, { id: string; displayName: string }>;
      officerMayParticipate: boolean;
      importBatchId: string | null;
      now: Date;
    }
  ) {
    const startDate = dto.startDate ? new Date(`${dto.startDate}T00:00:00.000Z`) : new Date(Date.UTC(dto.historicalYear, 0, 1));
    const endDate = dto.endDate ? new Date(`${dto.endDate}T00:00:00.000Z`) : new Date(Date.UTC(dto.historicalYear, 11, 31));
    if (startDate > endDate) {
      throw new BadRequestException({ message: "Ngày kết thúc không được trước ngày bắt đầu." });
    }
    const approvedBudget = dto.approvedBudget ?? 0;
    const disbursedAmount = dto.disbursedAmount ?? 0;
    const settledAmount = dto.settledAmount ?? 0;

    assertFundingInvariant({
      GRANT: approvedBudget,
      DISBURSEMENT: disbursedAmount,
      SETTLEMENT: settledAmount
    });

    const project = await tx.approvedProject.create({
      data: {
        code: dto.code,
        origin: HISTORICAL_PROJECT_ORIGIN,
        historicalYear: dto.historicalYear,
        importBatchId: options.importBatchId,
        proposalId: null,
        sourceSubmissionEventId: null,
        sourceDecisionId: null,
        hostOrganizationUnitId: dto.hostOrganizationUnitId,
        title: dto.title,
        scopeSnapshot: {
          title: dto.title,
          summary: dto.summary ?? null,
          objectives: dto.objectives ?? null,
          researchFieldCode: dto.researchFieldCode ?? null,
          proposalTypeCode: dto.proposalTypeCode ?? null,
          proposalNatureCode: dto.proposalNatureCode ?? null,
          historicalYear: dto.historicalYear,
          approvalDecisionNumber: dto.approvalDecisionNumber ?? null,
          acceptanceResult: dto.acceptanceResult ?? null,
          archiveNote: dto.archiveNote ?? null,
          budgetMetadata: approvedBudget > 0 ? { approvedAmount: approvedBudget, amount: approvedBudget } : {}
        },
        planSnapshot: {
          startDate: startDate.toISOString(),
          endDate: endDate.toISOString()
        },
        status: dto.status,
        startDate,
        endDate,
        createdById: currentActor.id,
        confirmedById: currentActor.id,
        confirmedAt: options.now
      }
    });

    const piDisplayName = dto.piName?.trim() || options.piUser?.displayName || "Chủ nhiệm đề tài";
    const memberEffectiveFrom = startDate > options.now ? options.now : startDate;
    const memberRows = [
      {
        id: randomUUID(),
        projectId: project.id,
        userId: options.piUser?.id ?? null,
        sourceMemberId: null,
        name: piDisplayName,
        role: "TOPIC_PI",
        participationRole: "TOPIC_PI",
        status: "ACTIVE",
        effectiveFrom: memberEffectiveFrom,
        effectiveUntil: null,
        createdById: currentActor.id
      },
      ...dto.members.map((member) => {
        const linkedUser = member.userId ? options.memberUsers.get(member.userId) : undefined;
        return {
          id: randomUUID(),
          projectId: project.id,
          userId: linkedUser?.id ?? null,
          sourceMemberId: null,
          name: member.name || linkedUser?.displayName || "Thành viên",
          role: member.participationRole,
          participationRole: member.participationRole,
          status: "ACTIVE",
          effectiveFrom: memberEffectiveFrom,
          effectiveUntil: null,
          createdById: currentActor.id
        };
      })
    ];
    await tx.approvedProjectMember.createMany({ data: memberRows });

    const actorIsParticipant = memberRows.some((row) => row.userId === currentActor.id);
    if (!actorIsParticipant || options.officerMayParticipate) {
      await tx.projectManagementOfficer.create({
        data: {
          projectId: project.id,
          officerUserId: currentActor.id,
          assignedById: currentActor.id,
          status: "ACTIVE",
          effectiveFrom: options.now,
          effectiveUntil: null,
          reason: "Tự động phân công chuyên viên khi nhập đề tài các năm trước"
        }
      });
      if (actorIsParticipant && options.officerMayParticipate) {
        await recordParticipantWaiver(tx, currentActor, { entity: "approved-project", id: project.id }, "historical-project.auto-assign-officer");
      }
    }

    const fundingRows: Prisma.ProjectFundingRecordCreateManyInput[] = [];
    if (approvedBudget > 0) {
      fundingRows.push({
        projectId: project.id,
        entryId: randomUUID(),
        version: 1,
        kind: "GRANT",
        amount: approvedBudget,
        recordedOn: startDate,
        note: "Kinh phí được duyệt (nhập từ dữ liệu các năm trước)",
        fileRecordIds: [],
        recordedById: currentActor.id
      });
    }
    if (disbursedAmount > 0) {
      fundingRows.push({
        projectId: project.id,
        entryId: randomUUID(),
        version: 1,
        kind: "DISBURSEMENT",
        amount: disbursedAmount,
        recordedOn: endDate,
        note: "Kinh phí đã giải ngân (nhập từ dữ liệu các năm trước)",
        fileRecordIds: [],
        recordedById: currentActor.id
      });
    }
    if (settledAmount > 0) {
      fundingRows.push({
        projectId: project.id,
        entryId: randomUUID(),
        version: 1,
        kind: "SETTLEMENT",
        amount: settledAmount,
        recordedOn: endDate,
        note: "Kinh phí đã quyết toán (nhập từ dữ liệu các năm trước)",
        fileRecordIds: [],
        recordedById: currentActor.id
      });
    }
    if (fundingRows.length) {
      await tx.projectFundingRecord.createMany({ data: fundingRows });
    }

    await tx.projectHistory.create({
      data: {
        projectId: project.id,
        actorId: currentActor.id,
        action: "project.historical.imported",
        fromStatus: null,
        toStatus: dto.status,
        reason: `Nhập đề tài các năm trước (năm ${dto.historicalYear})`,
        afterFacts: {
          origin: HISTORICAL_PROJECT_ORIGIN,
          historicalYear: dto.historicalYear,
          code: dto.code,
          hostOrganizationUnitId: dto.hostOrganizationUnitId,
          hostOrganizationUnitName: options.unitName,
          importBatchId: options.importBatchId
        }
      }
    });

    await this.auditLog.record({
      action: "import-historical-project",
      result: "success",
      actorId: currentActor.id,
      targetEntity: "approved-project",
      targetEntityId: project.id,
      username: currentActor.username,
      reason: JSON.stringify({
        code: dto.code,
        historicalYear: dto.historicalYear,
        importBatchId: options.importBatchId
      })
    }, tx);

    return {
      id: project.id,
      code: project.code,
      title: project.title,
      status: project.status,
      origin: project.origin,
      historicalYear: project.historicalYear,
      hostOrganizationUnitName: options.unitName
    };
  }

  async createSingle(actor: SafeUserContext, dto: CreateHistoricalProjectDto) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR SHARE`;
      const currentActor = await this.loadStaffActor(tx, actor.id);
      const scopeIds = getOrganizationScopeIds(currentActor);
      if (!scopeIds.includes(dto.hostOrganizationUnitId)) {
        throw new ForbiddenException({
          code: "ORG_SCOPE_DENIED",
          message: "Bạn không có quyền nhập đề tài cho đơn vị ngoài phạm vi quản lý."
        });
      }
      const unit = await tx.organizationUnit.findUnique({
        where: { id: dto.hostOrganizationUnitId },
        select: { id: true, name: true, status: true }
      });
      if (!unit || unit.status !== "active") {
        throw new BadRequestException({ message: "Đơn vị chủ trì không tồn tại hoặc đã ngừng hoạt động." });
      }
      const duplicate = await tx.approvedProject.findFirst({
        where: { code: { equals: dto.code, mode: "insensitive" } },
        select: { id: true }
      });
      if (duplicate) {
        throw new ConflictException({
          code: "DUPLICATE_PROJECT_CODE",
          message: `Mã đề tài "${dto.code}" đã tồn tại trong hệ thống.`
        });
      }

      const catalogs = await this.loadCatalogs(tx);
      const checkCatalog = (code: string | undefined, list: Array<{ code: string }>, label: string) => {
        if (code && !list.some((item) => item.code === code)) {
          throw new BadRequestException({ message: `${label} "${code}" không tồn tại hoặc đã ngừng sử dụng.` });
        }
      };
      checkCatalog(dto.proposalTypeCode, catalogs.proposalTypes, "Mã cấp/loại đề tài");
      checkCatalog(dto.researchFieldCode, catalogs.researchFields, "Mã lĩnh vực");
      checkCatalog(dto.proposalNatureCode, catalogs.proposalNatures, "Mã tính chất");

      const requestedUserIds = new Set<string>();
      if (dto.piUserId) requestedUserIds.add(dto.piUserId);
      for (const member of dto.members) {
        if (member.userId) {
          if (member.userId === dto.piUserId) {
            throw new BadRequestException({ message: "Chủ nhiệm đề tài không thể đồng thời là thành viên trong danh sách." });
          }
          if (requestedUserIds.has(member.userId)) {
            throw new BadRequestException({ message: "Danh sách thành viên có tài khoản bị trùng." });
          }
          requestedUserIds.add(member.userId);
        }
      }

      const userMap = new Map<string, { id: string; displayName: string }>();
      if (requestedUserIds.size > 0) {
        const users = await tx.user.findMany({
          where: {
            id: { in: [...requestedUserIds] },
            status: "active",
            systemRole: { notIn: ["SYSTEM_ADMIN", "STUDENT_USER"] }
          },
          select: { id: true, displayName: true }
        });
        for (const user of users) userMap.set(user.id, user);
        if (dto.piUserId && !userMap.has(dto.piUserId)) {
          throw new BadRequestException({ message: "Tài khoản Chủ nhiệm đề tài không tồn tại hoặc đang bị khoá." });
        }
        for (const member of dto.members) {
          if (member.userId && !userMap.has(member.userId)) {
            throw new BadRequestException({ message: `Tài khoản thành viên "${member.name}" không tồn tại hoặc đang bị khoá.` });
          }
        }
      }

      const piUser = dto.piUserId ? userMap.get(dto.piUserId) ?? null : null;
      const officerMayParticipate = participantPolicyFor(currentActor, await readParticipantPolicy(tx)).manage;
      const now = await readTransactionClockV1(tx);
      return this.persistHistoricalProject(tx, currentActor, dto, {
        unitName: unit.name,
        piUser,
        memberUsers: userMap,
        officerMayParticipate,
        importBatchId: null,
        now
      });
    }, { isolationLevel: "Serializable", timeout: 15000 }).catch(async (error: unknown) => {
      const mappedError =
        readErrorProperty(error, "code") === "P2002"
          ? new ConflictException({
              code: "DUPLICATE_PROJECT_CODE",
              message: `Mã đề tài "${dto.code}" đã tồn tại trong hệ thống.`
            })
          : isSerializationFailure(error)
            ? new ConflictException({
                code: "CONTEXT_VERSION_MISMATCH",
                message: "Dữ liệu vừa thay đổi, vui lòng thử lại."
              })
            : error;
      await this.auditLog.record({
        action: "import-historical-project",
        result: "failure",
        actorId: actor.id,
        targetEntity: "approved-project",
        targetEntityId: dto.code,
        username: actor.username,
        reason: readErrorReason(mappedError)
      }).catch(() => undefined);
      throw mappedError;
    });
  }

  async generateExcelTemplate(actor: SafeUserContext) {
    const currentActor = await this.loadStaffActor(this.prisma, actor.id);
    const catalogs = await this.loadCatalogs(this.prisma);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "DocManS";
    workbook.created = new Date();

    const dataSheet = workbook.addWorksheet("DeTaiNamTruoc");
    dataSheet.columns = EXCEL_COLUMNS.map((col) => ({ header: col.header, width: col.width }));
    const headerRow = dataSheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: "FF10251B" } };
    headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEAF5EF" } };
    headerRow.alignment = { vertical: "middle", wrapText: true };
    headerRow.height = 28;
    dataSheet.views = [{ state: "frozen", ySplit: 1 }];

    const refSheet = workbook.addWorksheet("DanhMucThamChieu");
    refSheet.columns = [
      { header: "Nhóm tham chiếu", width: 24 },
      { header: "Mã", width: 24 },
      { header: "Tên / Mô tả", width: 52 }
    ];
    const refHeader = refSheet.getRow(1);
    refHeader.font = { bold: true };
    refHeader.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEAF5EF" } };

    const refRows: Array<[string, string, string]> = [
      ["Hướng dẫn", "Bắt buộc", "Điền dữ liệu vào sheet DeTaiNamTruoc từ dòng 2. Các cột (*) là bắt buộc."],
      ["Hướng dẫn", "Thành viên", "Định dạng: Họ tên hoặc Họ tên|username|TOPIC_SECRETARY; ngăn cách bằng dấu ;"],
      ["Ví dụ mẫu", "DT-2023-001", "Nghiên cứu ứng dụng AI chẩn đoán hình ảnh | Năm: 2023 | Trạng thái: closed"],
      ...HISTORICAL_PROJECT_STATUSES.map((code): [string, string, string] => ["Trạng thái hợp lệ", code, STATUS_LABELS[code]]),
      ...currentActor.organizationScopes.map((unit): [string, string, string] => ["Đơn vị trong phạm vi", unit.code, unit.name]),
      ...catalogs.proposalTypes.map((item): [string, string, string] => ["Cấp/loại đề tài", item.code, item.name]),
      ...catalogs.researchFields.map((item): [string, string, string] => ["Lĩnh vực", item.code, item.name]),
      ...catalogs.proposalNatures.map((item): [string, string, string] => ["Tính chất", item.code, item.name])
    ];
    for (const [group, code, name] of refRows) {
      refSheet.addRow([sanitizeSpreadsheetText(group), sanitizeSpreadsheetText(code), sanitizeSpreadsheetText(name)]);
    }

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return { buffer, fileName: "mau-nhap-de-tai-cac-nam-truoc.xlsx" };
  }

  private cellText(cell: ExcelJS.Cell): string {
    const value = cell.value;
    if (value === null || value === undefined) return "";
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if (typeof value === "object") {
      if ("error" in value) return "";
      if ("result" in value) {
        const result = value.result;
        if (result === undefined || result === null) return "";
        if (typeof result === "object") {
          if (result instanceof Date) return result.toISOString().slice(0, 10);
          if ("error" in result) return "";
          return "";
        }
        return String(result).trim();
      }
      if ("formula" in value || "sharedFormula" in value) return "";
      if ("richText" in value && Array.isArray(value.richText)) {
        return value.richText.map((part) => part.text ?? "").join("").trim();
      }
      if ("text" in value) {
        if (typeof value.text === "string") return value.text.trim();
        if (value.text && typeof value.text === "object" && "richText" in value.text && Array.isArray((value.text as { richText?: Array<{ text?: string }> }).richText)) {
          return ((value.text as { richText: Array<{ text?: string }> }).richText).map((part) => part.text ?? "").join("").trim();
        }
      }
      return "";
    }
    return String(value).trim();
  }

  private async extractExcelRows(file: UploadedExcelFile): Promise<ParsedExcelCandidate[]> {
    if (!file || !file.buffer || file.size <= 0) {
      throw new BadRequestException({ message: "Chưa chọn tệp Excel hoặc tệp rỗng." });
    }
    if (!/\.xlsx$/i.test(file.originalname)) {
      throw new BadRequestException({ message: "Tệp tải lên phải là định dạng Excel (.xlsx)." });
    }
    const fileConfig = defaultFileConfig();
    const maxFileSizeBytes = await readMaxUploadBytes(this.prisma, fileConfig.maxFileSizeBytes);
    assertValidUpload(
      { fileName: file.originalname, mimeType: file.mimetype, sizeBytes: file.size, content: file.buffer },
      { ...fileConfig, allowedExtensions: [".xlsx"], maxFileSizeBytes }
    );
    const workbook = new ExcelJS.Workbook();
    try {
      const excelBytes = new Uint8Array(file.buffer.byteLength);
      excelBytes.set(file.buffer);
      await workbook.xlsx.load(excelBytes.buffer);
    } catch {
      throw new BadRequestException({ message: "Không thể đọc tệp Excel (.xlsx). Vui lòng kiểm tra lại định dạng tệp." });
    }
    const sheet = workbook.getWorksheet("DeTaiNamTruoc") ?? workbook.worksheets[0];
    if (!sheet) {
      throw new BadRequestException({ message: "Tệp Excel không có sheet dữ liệu nào." });
    }
    const rows: ParsedExcelCandidate[] = [];
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber < 2) return;
      const values = Array.from({ length: 18 }, (_, idx) => this.cellText(row.getCell(idx + 1)));
      if (values.every((text) => text === "")) return;
      rows.push({
        rowNumber,
        rawCode: values[0],
        rawTitle: values[1],
        rawYear: values[2],
        rawUnit: values[3],
        rawStatus: values[4],
        rawPiName: values[5],
        rawPiUsername: values[6],
        rawMembers: values[7],
        rawTypeCode: values[8],
        rawFieldCode: values[9],
        rawNatureCode: values[10],
        rawStartDate: values[11],
        rawEndDate: values[12],
        rawDecisionNumber: values[13],
        rawApprovedBudget: values[14],
        rawDisbursedAmount: values[15],
        rawSettledAmount: values[16],
        rawSummary: values[17]
      });
      if (rows.length > HISTORICAL_MAX_EXCEL_ROWS) {
        throw new BadRequestException({
          message: `Tệp Excel vượt quá giới hạn tối đa ${HISTORICAL_MAX_EXCEL_ROWS} dòng dữ liệu.`
        });
      }
    });
    return rows;
  }

  private parseMoneyCell(raw: string, label: string, errors: string[]): number {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    const compact = trimmed.replace(/\s+/g, "");
    let normalized = compact;
    if (/^\d{1,3}(\.\d{3})+$/.test(compact)) {
      normalized = compact.replace(/\./g, "");
    } else if (/^\d{1,3}(,\d{3})+$/.test(compact)) {
      normalized = compact.replace(/,/g, "");
    } else if (!/^\d+(\.\d+)?$/.test(compact)) {
      errors.push(`${label} không hợp lệ.`);
      return 0;
    }
    const num = Number(normalized);
    if (!Number.isFinite(num) || num < 0 || num > MAX_FUNDING_AMOUNT) {
      errors.push(`${label} không hợp lệ.`);
      return 0;
    }
    return Math.round(num);
  }

  private parseDayCell(raw: string, label: string, errors: string[]): string | undefined {
    if (!raw) return undefined;
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const date = new Date(`${trimmed}T00:00:00.000Z`);
      if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === trimmed) return trimmed;
    }
    const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
    if (dmy) {
      const iso = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
      const date = new Date(`${iso}T00:00:00.000Z`);
      if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso) return iso;
    }
    errors.push(`${label} phải đúng định dạng YYYY-MM-DD hoặc DD/MM/YYYY.`);
    return undefined;
  }

  private async validateExcelCandidates(tx: PrismaDbClient, currentActor: SafeUserContext, candidates: ParsedExcelCandidate[]) {
    const catalogs = await this.loadCatalogs(tx);
    const maxYear = new Date().getUTCFullYear();
    const codes = [...new Set(candidates.map((item) => item.rawCode).filter(Boolean))];
    const existingProjects = codes.length
      ? await tx.approvedProject.findMany({ where: { code: { in: codes, mode: "insensitive" } }, select: { code: true } })
      : [];
    const existingCodeSet = new Set(existingProjects.map((item) => String(item.code).toLowerCase()));

    const usernames = new Set<string>();
    for (const item of candidates) {
      if (item.rawPiUsername) usernames.add(item.rawPiUsername.toLowerCase());
      if (item.rawMembers) {
        for (const chunk of item.rawMembers.split(";")) {
          const parts = chunk.split("|").map((p) => p.trim());
          if (parts[1]) usernames.add(parts[1].toLowerCase());
        }
      }
    }
    const matchedUsers = usernames.size
      ? await tx.user.findMany({
          where: {
            status: "active",
            systemRole: { notIn: ["SYSTEM_ADMIN", "STUDENT_USER"] },
            username: { in: [...usernames], mode: "insensitive" }
          },
          select: { id: true, username: true, displayName: true }
        })
      : [];
    const userByUsername = new Map<string, { id: string; username: string; displayName: string }>(
      matchedUsers
        .filter((user): user is typeof user & { username: string } => Boolean(user.username))
        .map((user) => [user.username.toLowerCase(), user])
    );

    const seenCodes = new Set<string>();
    const results: Array<{
      preview: HistoricalExcelPreviewRow;
      dto?: CreateHistoricalProjectDto;
      unitName?: string;
      piUser?: { id: string; displayName: string } | null;
      memberUsers?: Map<string, { id: string; displayName: string }>;
    }> = [];

    for (const row of candidates) {
      const errors: string[] = [];
      if (!row.rawCode) errors.push("Thiếu mã đề tài.");
      else if (row.rawCode.length > 60) errors.push("Mã đề tài tối đa 60 ký tự.");
      else {
        const lowerCode = row.rawCode.toLowerCase();
        if (existingCodeSet.has(lowerCode)) errors.push(`Mã đề tài "${row.rawCode}" đã tồn tại trong hệ thống.`);
        if (seenCodes.has(lowerCode)) errors.push(`Mã đề tài "${row.rawCode}" bị trùng trong tệp Excel.`);
        seenCodes.add(lowerCode);
      }

      if (!row.rawTitle || row.rawTitle.length < 5) errors.push("Tên đề tài phải có ít nhất 5 ký tự.");
      else if (row.rawTitle.length > 500) errors.push("Tên đề tài tối đa 500 ký tự.");

      const yearNum = Number(row.rawYear);
      if (!row.rawYear || !Number.isInteger(yearNum) || yearNum < HISTORICAL_MIN_YEAR || yearNum > maxYear) {
        errors.push(`Năm thực hiện phải từ ${HISTORICAL_MIN_YEAR} đến ${maxYear}.`);
      }

      const unit = currentActor.organizationScopes.find(
        (scope) =>
          scope.code.toLowerCase() === row.rawUnit.toLowerCase() ||
          scope.name.toLowerCase() === row.rawUnit.toLowerCase()
      );
      if (!row.rawUnit) errors.push("Thiếu mã đơn vị chủ trì.");
      else if (!unit) errors.push(`Đơn vị "${row.rawUnit}" không nằm trong phạm vi quản lý của bạn.`);

      const statusKey = (row.rawStatus || "closed").toLowerCase();
      const mappedStatus = EXCEL_STATUS_MAP[statusKey];
      if (!mappedStatus) {
        errors.push(`Trạng thái "${row.rawStatus}" không hợp lệ (dùng: closed, accepted, failed, executing, paused).`);
      }

      const piUser = row.rawPiUsername ? userByUsername.get(row.rawPiUsername.toLowerCase()) ?? null : null;
      if (row.rawPiUsername && !piUser) {
        errors.push(`Không tìm thấy tài khoản Chủ nhiệm "${row.rawPiUsername}".`);
      }
      if (!row.rawPiName && !piUser) {
        errors.push("Thiếu họ tên hoặc tài khoản Chủ nhiệm đề tài.");
      }
      if (row.rawPiName.length > 200) {
        errors.push("Họ tên Chủ nhiệm tối đa 200 ký tự.");
      }
      if (row.rawDecisionNumber.length > 120) {
        errors.push("Số quyết định tối đa 120 ký tự.");
      }
      if (row.rawSummary.length > 5000) {
        errors.push("Tóm tắt / ghi chú lưu trữ tối đa 5000 ký tự.");
      }

      const members: HistoricalMemberInput[] = [];
      const memberUsers = new Map<string, { id: string; displayName: string }>();
      let secretaryCount = 0;
      if (row.rawMembers) {
        const memberChunks = row.rawMembers.split(";").map((item) => item.trim()).filter(Boolean);
        if (memberChunks.length > 50) {
          errors.push("Danh sách thành viên tối đa 50 người.");
        }
        for (const chunk of memberChunks) {
          const [namePart = "", usernamePart = "", rolePart = ""] = chunk.split("|").map((part) => part.trim());
          const normalizedRole = rolePart.toLowerCase();
          let role: "TOPIC_MEMBER" | "TOPIC_SECRETARY" = "TOPIC_MEMBER";
          if (rolePart) {
            if (rolePart === "TOPIC_SECRETARY" || normalizedRole === "thư ký") {
              role = "TOPIC_SECRETARY";
            } else if (rolePart === "TOPIC_MEMBER" || normalizedRole === "thành viên") {
              role = "TOPIC_MEMBER";
            } else {
              errors.push(`Vai trò thành viên "${rolePart}" không hợp lệ (chỉ nhận TOPIC_MEMBER hoặc TOPIC_SECRETARY).`);
            }
          }
          if (role === "TOPIC_SECRETARY") secretaryCount += 1;
          let linked: { id: string; username: string; displayName: string } | undefined;
          if (usernamePart) {
            linked = userByUsername.get(usernamePart.toLowerCase());
            if (!linked) errors.push(`Không tìm thấy tài khoản thành viên "${usernamePart}".`);
            else if (piUser && linked.id === piUser.id) errors.push("Chủ nhiệm không thể đồng thời là thành viên.");
            else if (memberUsers.has(linked.id)) errors.push(`Trùng tài khoản thành viên "${usernamePart}" trong cùng dòng.`);
            else memberUsers.set(linked.id, linked);
          }
          const memberName = namePart || linked?.displayName || "";
          if (!memberName) errors.push("Thiếu họ tên thành viên.");
          else if (memberName.length > 200) errors.push("Họ tên thành viên tối đa 200 ký tự.");
          else members.push({ userId: linked?.id ?? null, name: memberName, participationRole: role });
        }
      }
      if (secretaryCount > 1) errors.push("Mỗi đề tài chỉ có tối đa 1 Thư ký.");

      if (row.rawTypeCode && !catalogs.proposalTypes.some((c) => c.code === row.rawTypeCode)) {
        errors.push(`Mã cấp/loại "${row.rawTypeCode}" không hợp lệ.`);
      }
      if (row.rawFieldCode && !catalogs.researchFields.some((c) => c.code === row.rawFieldCode)) {
        errors.push(`Mã lĩnh vực "${row.rawFieldCode}" không hợp lệ.`);
      }
      if (row.rawNatureCode && !catalogs.proposalNatures.some((c) => c.code === row.rawNatureCode)) {
        errors.push(`Mã tính chất "${row.rawNatureCode}" không hợp lệ.`);
      }

      const startDate = this.parseDayCell(row.rawStartDate, "Ngày bắt đầu", errors);
      const endDate = this.parseDayCell(row.rawEndDate, "Ngày kết thúc", errors);
      const yearValid = Boolean(row.rawYear) && Number.isInteger(yearNum) && yearNum >= HISTORICAL_MIN_YEAR && yearNum <= maxYear;
      const effectiveStart = startDate ?? (yearValid ? `${yearNum}-01-01` : undefined);
      const effectiveEnd = endDate ?? (yearValid ? `${yearNum}-12-31` : undefined);
      if (effectiveStart && effectiveEnd && effectiveStart > effectiveEnd) {
        errors.push("Ngày kết thúc không được trước ngày bắt đầu.");
      }

      const approvedBudget = this.parseMoneyCell(row.rawApprovedBudget, "Kinh phí duyệt", errors);
      const disbursedAmount = this.parseMoneyCell(row.rawDisbursedAmount, "Số đã giải ngân", errors);
      const settledAmount = this.parseMoneyCell(row.rawSettledAmount, "Số đã quyết toán", errors);
      if (disbursedAmount > approvedBudget) errors.push("Số đã giải ngân không được vượt kinh phí duyệt.");
      if (settledAmount > disbursedAmount) errors.push("Số đã quyết toán không được vượt số đã giải ngân.");

      const preview: HistoricalExcelPreviewRow = {
        rowNumber: row.rowNumber,
        status: errors.length === 0 ? "valid" : "error",
        errors,
        parsed: {
          code: row.rawCode,
          title: row.rawTitle,
          historicalYear: row.rawYear && Number.isInteger(yearNum) ? yearNum : null,
          hostOrganizationUnitCode: unit?.code ?? row.rawUnit,
          hostOrganizationUnitName: unit?.name ?? "",
          status: mappedStatus ?? row.rawStatus,
          piName: row.rawPiName || piUser?.displayName || "",
          piUsername: piUser?.username ?? row.rawPiUsername,
          memberCount: members.length,
          approvedBudget,
          disbursedAmount,
          settledAmount
        }
      };

      if (errors.length === 0 && unit && mappedStatus) {
        results.push({
          preview,
          unitName: unit.name,
          piUser,
          memberUsers,
          dto: {
            code: row.rawCode,
            title: row.rawTitle,
            historicalYear: yearNum,
            hostOrganizationUnitId: unit.id,
            status: mappedStatus,
            startDate,
            endDate,
            proposalTypeCode: row.rawTypeCode || undefined,
            researchFieldCode: row.rawFieldCode || undefined,
            proposalNatureCode: row.rawNatureCode || undefined,
            piUserId: piUser?.id,
            piName: row.rawPiName || piUser?.displayName,
            members,
            summary: row.rawSummary || undefined,
            approvalDecisionNumber: row.rawDecisionNumber || undefined,
            approvedBudget,
            disbursedAmount,
            settledAmount
          }
        });
      } else {
        results.push({ preview });
      }
    }

    return results;
  }

  async previewExcelImport(actor: SafeUserContext, file: UploadedExcelFile) {
    const currentActor = await this.loadStaffActor(this.prisma, actor.id);
    const candidates = await this.extractExcelRows(file);
    const evaluated = await this.validateExcelCandidates(this.prisma, currentActor, candidates);
    const rows = evaluated.map((item) => item.preview);
    const validCount = rows.filter((row) => row.status === "valid").length;
    return {
      fileName: file.originalname,
      totalRows: rows.length,
      validCount,
      errorCount: rows.length - validCount,
      rows
    };
  }

  async commitExcelImport(actor: SafeUserContext, file: UploadedExcelFile, modeRaw: unknown = "all_or_nothing") {
    await this.loadStaffActor(this.prisma, actor.id);
    const mode: HistoricalImportMode = modeRaw === "skip_errors" ? "skip_errors" : modeRaw === "all_or_nothing" || modeRaw === undefined || modeRaw === "" ? "all_or_nothing" : (() => {
      throw new BadRequestException({ message: "Chế độ nhập Excel không hợp lệ." });
    })();
    const candidates = await this.extractExcelRows(file);
    if (candidates.length === 0) {
      throw new BadRequestException({ message: "Tệp Excel không có dòng dữ liệu nào để nhập." });
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR SHARE`;
      const currentActor = await this.loadStaffActor(tx, actor.id);
      const evaluated = await this.validateExcelCandidates(tx, currentActor, candidates);
      const errorRows = evaluated.filter((item) => item.preview.status === "error").map((item) => item.preview);
      const validRows = evaluated.filter((item) => item.preview.status === "valid" && item.dto);

      if (mode === "all_or_nothing" && errorRows.length > 0) {
        throw new BadRequestException({
          code: "HISTORICAL_IMPORT_HAS_ERRORS",
          message: `Tệp Excel có ${errorRows.length} dòng lỗi. Vui lòng sửa hoặc chọn bỏ qua dòng lỗi.`,
          errorCount: errorRows.length,
          rows: errorRows
        });
      }
      if (validRows.length === 0) {
        throw new BadRequestException({ message: "Không có dòng dữ liệu hợp lệ nào để nhập." });
      }

      const importBatchId = randomUUID();
      const officerMayParticipate = participantPolicyFor(currentActor, await readParticipantPolicy(tx)).manage;
      const now = await readTransactionClockV1(tx);
      const projectRows: Prisma.ApprovedProjectCreateManyInput[] = [];
      const memberRows: Prisma.ApprovedProjectMemberCreateManyInput[] = [];
      const officerRows: Prisma.ProjectManagementOfficerCreateManyInput[] = [];
      const fundingRows: Prisma.ProjectFundingRecordCreateManyInput[] = [];
      const historyRows: Prisma.ProjectHistoryCreateManyInput[] = [];
      const waiverProjectIds: string[] = [];
      const projects = [];

      for (const item of validRows) {
        const dto = item.dto!;
        const projectId = randomUUID();
        const startDate = dto.startDate ? new Date(`${dto.startDate}T00:00:00.000Z`) : new Date(Date.UTC(dto.historicalYear, 0, 1));
        const endDate = dto.endDate ? new Date(`${dto.endDate}T00:00:00.000Z`) : new Date(Date.UTC(dto.historicalYear, 11, 31));
        if (startDate > endDate) {
          throw new BadRequestException({ message: "Ngày kết thúc không được trước ngày bắt đầu." });
        }
        const approvedBudget = dto.approvedBudget ?? 0;
        const disbursedAmount = dto.disbursedAmount ?? 0;
        const settledAmount = dto.settledAmount ?? 0;
        assertFundingInvariant({ GRANT: approvedBudget, DISBURSEMENT: disbursedAmount, SETTLEMENT: settledAmount });

        projectRows.push({
          id: projectId,
          code: dto.code,
          origin: HISTORICAL_PROJECT_ORIGIN,
          historicalYear: dto.historicalYear,
          importBatchId,
          proposalId: null,
          sourceSubmissionEventId: null,
          sourceDecisionId: null,
          hostOrganizationUnitId: dto.hostOrganizationUnitId,
          title: dto.title,
          scopeSnapshot: {
            title: dto.title,
            summary: dto.summary ?? null,
            objectives: dto.objectives ?? null,
            researchFieldCode: dto.researchFieldCode ?? null,
            proposalTypeCode: dto.proposalTypeCode ?? null,
            proposalNatureCode: dto.proposalNatureCode ?? null,
            historicalYear: dto.historicalYear,
            approvalDecisionNumber: dto.approvalDecisionNumber ?? null,
            acceptanceResult: dto.acceptanceResult ?? null,
            archiveNote: dto.archiveNote ?? null,
            budgetMetadata: approvedBudget > 0 ? { approvedAmount: approvedBudget, amount: approvedBudget } : {}
          },
          planSnapshot: {
            startDate: startDate.toISOString(),
            endDate: endDate.toISOString()
          },
          status: dto.status,
          startDate,
          endDate,
          createdById: currentActor.id,
          confirmedById: currentActor.id,
          confirmedAt: now
        });

        const memberEffectiveFrom = startDate > now ? now : startDate;
        const rowMembers = [
          {
            id: randomUUID(),
            projectId,
            userId: item.piUser?.id ?? null,
            sourceMemberId: null,
            name: dto.piName?.trim() || item.piUser?.displayName || "Chủ nhiệm đề tài",
            role: "TOPIC_PI",
            participationRole: "TOPIC_PI",
            status: "ACTIVE",
            effectiveFrom: memberEffectiveFrom,
            effectiveUntil: null,
            createdById: currentActor.id
          },
          ...dto.members.map((member) => {
            const linkedUser = member.userId ? item.memberUsers?.get(member.userId) : undefined;
            return {
              id: randomUUID(),
              projectId,
              userId: linkedUser?.id ?? null,
              sourceMemberId: null,
              name: member.name || linkedUser?.displayName || "Thành viên",
              role: member.participationRole,
              participationRole: member.participationRole,
              status: "ACTIVE",
              effectiveFrom: memberEffectiveFrom,
              effectiveUntil: null,
              createdById: currentActor.id
            };
          })
        ];
        memberRows.push(...rowMembers);

        const actorIsParticipant = rowMembers.some((row) => row.userId === currentActor.id);
        if (!actorIsParticipant || officerMayParticipate) {
          officerRows.push({
            projectId,
            officerUserId: currentActor.id,
            assignedById: currentActor.id,
            status: "ACTIVE",
            effectiveFrom: now,
            effectiveUntil: null,
            reason: "Tự động phân công chuyên viên khi nhập đề tài các năm trước"
          });
          if (actorIsParticipant && officerMayParticipate) waiverProjectIds.push(projectId);
        }

        if (approvedBudget > 0) {
          fundingRows.push({
            projectId,
            entryId: randomUUID(),
            version: 1,
            kind: "GRANT",
            amount: approvedBudget,
            recordedOn: startDate,
            note: "Kinh phí được duyệt (nhập từ dữ liệu các năm trước)",
            fileRecordIds: [],
            recordedById: currentActor.id
          });
        }
        if (disbursedAmount > 0) {
          fundingRows.push({
            projectId,
            entryId: randomUUID(),
            version: 1,
            kind: "DISBURSEMENT",
            amount: disbursedAmount,
            recordedOn: endDate,
            note: "Kinh phí đã giải ngân (nhập từ dữ liệu các năm trước)",
            fileRecordIds: [],
            recordedById: currentActor.id
          });
        }
        if (settledAmount > 0) {
          fundingRows.push({
            projectId,
            entryId: randomUUID(),
            version: 1,
            kind: "SETTLEMENT",
            amount: settledAmount,
            recordedOn: endDate,
            note: "Kinh phí đã quyết toán (nhập từ dữ liệu các năm trước)",
            fileRecordIds: [],
            recordedById: currentActor.id
          });
        }

        historyRows.push({
          projectId,
          actorId: currentActor.id,
          action: "project.historical.imported",
          fromStatus: null,
          toStatus: dto.status,
          reason: `Nhập đề tài các năm trước (năm ${dto.historicalYear})`,
          afterFacts: {
            origin: HISTORICAL_PROJECT_ORIGIN,
            historicalYear: dto.historicalYear,
            code: dto.code,
            hostOrganizationUnitId: dto.hostOrganizationUnitId,
            hostOrganizationUnitName: item.unitName!,
            importBatchId
          }
        });

        projects.push({
          id: projectId,
          code: dto.code,
          title: dto.title,
          status: dto.status,
          origin: HISTORICAL_PROJECT_ORIGIN,
          historicalYear: dto.historicalYear,
          hostOrganizationUnitName: item.unitName!
        });
      }

      await tx.approvedProject.createMany({ data: projectRows });
      await tx.approvedProjectMember.createMany({ data: memberRows });
      if (officerRows.length) await tx.projectManagementOfficer.createMany({ data: officerRows });
      if (fundingRows.length) await tx.projectFundingRecord.createMany({ data: fundingRows });
      await tx.projectHistory.createMany({ data: historyRows });
      for (const waiverProjectId of waiverProjectIds) {
        await recordParticipantWaiver(tx, currentActor, { entity: "approved-project", id: waiverProjectId }, "historical-project.auto-assign-officer");
      }

      await this.auditLog.record({
        action: "import-historical-projects-batch",
        result: "success",
        actorId: currentActor.id,
        targetEntity: "approved-project-batch",
        targetEntityId: importBatchId,
        username: currentActor.username,
        reason: JSON.stringify({
          importBatchId,
          fileName: file.originalname,
          mode,
          importedCount: projects.length,
          skippedCount: errorRows.length
        })
      }, tx);

      return {
        importBatchId,
        fileName: file.originalname,
        mode,
        importedCount: projects.length,
        skippedCount: errorRows.length,
        projects,
        errors: errorRows
      };
    }, { isolationLevel: "Serializable", timeout: 60000 }).catch(async (error: unknown) => {
      const mappedError =
        readErrorProperty(error, "code") === "P2002" || isSerializationFailure(error)
          ? new ConflictException({
              code: "CONTEXT_VERSION_MISMATCH",
              message: "Có mã đề tài bị trùng hoặc dữ liệu vừa thay đổi. Vui lòng kiểm tra lại tệp Excel."
            })
          : error;
      await this.auditLog.record({
        action: "import-historical-projects-batch",
        result: "failure",
        actorId: actor.id,
        targetEntity: "approved-project-batch",
        targetEntityId: file.originalname,
        username: actor.username,
        reason: readErrorReason(mappedError)
      }).catch(() => undefined);
      throw mappedError;
    });
  }
}
