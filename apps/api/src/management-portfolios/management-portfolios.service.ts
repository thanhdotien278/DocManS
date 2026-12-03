import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { AuditLogService } from "../auth/audit-log.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { notifyUsers } from "../notifications/notification-events.js";
import { readTransactionClockV1 } from "../permissions/authorization-v1.service.js";
import {
  getOrganizationScopeIds,
  isResearchBoardHead,
  isResearchManagementHead
} from "../proposals-shared/proposal-access.js";
import {
  MANAGEMENT_OFFICER_STATUS,
  replaceProposalManagementOfficer
} from "../proposals-shared/proposal-management-officer.service.js";
import {
  countActiveProposalsByOfficer,
  FINISHED_PROPOSAL_STATUSES,
  resolvePortfolioOfficerForProposal
} from "./management-portfolio-resolver.js";
import {
  normalizeCreateManagementPortfolioInput,
  type CreateManagementPortfolioDto
} from "./management-portfolios.dto.js";

const ACTIVE_PROJECT_STATUSES = ["preparing", "executing", "paused"];

function countByOfficer(rows: Array<{ officerUserId: string }>) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.officerUserId, (counts.get(row.officerUserId) ?? 0) + 1);
  }
  return counts;
}

@Injectable()
export class ManagementPortfoliosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService
  ) {}

  private assertAuthorized(actor: SafeUserContext | undefined) {
    if (!actor || (!isResearchManagementHead(actor) && !isResearchBoardHead(actor))) {
      throw new ForbiddenException({
        message: "Chỉ Trưởng phòng KHQS hoặc Trưởng ban QLKH mới có quyền quản lý mảng phụ trách."
      });
    }
  }

  private async loadCatalogs() {
    const items = await this.prisma.catalogItem.findMany({
      where: {
        status: "active",
        deletedAt: null,
        type: { in: ["proposal-type", "proposal-nature"] }
      },
      select: { type: true, code: true, name: true },
      orderBy: { name: "asc" }
    });

    const levels: Array<{ code: string; name: string }> = [];
    const natures: Array<{ code: string; name: string }> = [];
    const levelMap = new Map<string, string>();
    const natureMap = new Map<string, string>();

    for (const item of items) {
      if (item.type === "proposal-type") {
        levels.push({ code: item.code, name: item.name });
        levelMap.set(item.code, item.name);
      } else if (item.type === "proposal-nature") {
        natures.push({ code: item.code, name: item.name });
        natureMap.set(item.code, item.name);
      }
    }

    return { catalogs: { levels, natures }, levelMap, natureMap };
  }

  async list(actor: SafeUserContext) {
    this.assertAuthorized(actor);
    const callerScopeIds = getOrganizationScopeIds(actor);
    const { catalogs, levelMap, natureMap } = await this.loadCatalogs();

    if (callerScopeIds.length === 0) {
      return { officers: [], unassignedCount: 0, catalogs };
    }

    const now = new Date();
    const [officerRows, unassignedCount] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          status: "active",
          systemRole: "RESEARCH_MANAGEMENT_STAFF",
          organizationScopes: { some: { organizationUnitId: { in: callerScopeIds } } }
        },
        select: {
          id: true,
          displayName: true,
          username: true,
          unit: true,
          managementPortfolios: {
            where: { revokedAt: null },
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              proposalTypeCode: true,
              proposalNatureCode: true,
              createdAt: true
            }
          }
        },
        orderBy: [{ displayName: "asc" }, { id: "asc" }]
      }),
      this.prisma.researchProposal.count({
        where: {
          hostOrganizationUnitId: { in: callerScopeIds },
          status: { notIn: FINISHED_PROPOSAL_STATUSES },
          managementOfficers: {
            none: {
              status: "ACTIVE",
              effectiveFrom: { lte: now },
              OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }]
            }
          }
        }
      })
    ]);

    const officerIds = officerRows.map((o) => o.id);
    const [proposalCounts, projectOfficerRows] = officerIds.length
      ? await Promise.all([
          countActiveProposalsByOfficer(this.prisma, officerIds, now),
          this.prisma.projectManagementOfficer.findMany({
            where: {
              officerUserId: { in: officerIds },
              status: "ACTIVE",
              effectiveFrom: { lte: now },
              OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
              project: { status: { in: ACTIVE_PROJECT_STATUSES } }
            },
            select: { officerUserId: true }
          })
        ])
      : [new Map<string, number>(), []];

    const projectCounts = countByOfficer(projectOfficerRows);

    const officers = officerRows.map((officer) => ({
      userId: officer.id,
      displayName: officer.displayName,
      username: officer.username,
      unit: officer.unit,
      activeProposalCount: proposalCounts.get(officer.id) ?? 0,
      activeProjectCount: projectCounts.get(officer.id) ?? 0,
      portfolios: officer.managementPortfolios.map((portfolio) => ({
        id: portfolio.id,
        proposalTypeCode: portfolio.proposalTypeCode,
        proposalTypeLabel: portfolio.proposalTypeCode ? levelMap.get(portfolio.proposalTypeCode) ?? null : null,
        proposalNatureCode: portfolio.proposalNatureCode,
        proposalNatureLabel: portfolio.proposalNatureCode ? natureMap.get(portfolio.proposalNatureCode) ?? null : null,
        createdAt: portfolio.createdAt
      }))
    }));

    return { officers, unassignedCount, catalogs };
  }

  async create(actor: SafeUserContext, input: CreateManagementPortfolioDto) {
    this.assertAuthorized(actor);
    const { officerUserId, proposalTypeCode, proposalNatureCode } = normalizeCreateManagementPortfolioInput(input);

    if (!proposalTypeCode && !proposalNatureCode) {
      throw new BadRequestException({
        message: "Phải chọn ít nhất một tiêu chí: cấp đề tài hoặc tính chất đề tài."
      });
    }

    const officer = await this.prisma.user.findUnique({
      where: { id: officerUserId },
      select: {
        id: true,
        status: true,
        systemRole: true,
        organizationScopes: { select: { organizationUnitId: true } }
      }
    });

    if (!officer || officer.status !== "active" || officer.systemRole !== "RESEARCH_MANAGEMENT_STAFF") {
      throw new BadRequestException({
        message: "Chuyên viên QLKH không tồn tại, không hoạt động hoặc không đúng vai trò."
      });
    }

    const callerScopeIds = getOrganizationScopeIds(actor);
    if (!officer.organizationScopes.some((scope) => callerScopeIds.includes(scope.organizationUnitId))) {
      throw new ForbiddenException({
        message: "Không có quyền cấu hình mảng phụ trách cho chuyên viên ngoài phạm vi đơn vị."
      });
    }

    const [typeItem, natureItem] = await Promise.all([
      proposalTypeCode
        ? this.prisma.catalogItem.findFirst({
            where: { type: "proposal-type", code: proposalTypeCode, status: "active", deletedAt: null },
            select: { code: true, name: true }
          })
        : null,
      proposalNatureCode
        ? this.prisma.catalogItem.findFirst({
            where: { type: "proposal-nature", code: proposalNatureCode, status: "active", deletedAt: null },
            select: { code: true, name: true }
          })
        : null
    ]);

    if (proposalTypeCode && !typeItem) {
      throw new BadRequestException({ message: "Mã cấp đề tài không hợp lệ hoặc không còn hiệu lực." });
    }
    if (proposalNatureCode && !natureItem) {
      throw new BadRequestException({ message: "Mã tính chất đề tài không hợp lệ hoặc không còn hiệu lực." });
    }

    const existing = await this.prisma.managementPortfolio.findFirst({
      where: {
        officerUserId,
        proposalTypeCode,
        proposalNatureCode,
        revokedAt: null
      },
      select: { id: true }
    });

    if (existing) {
      throw new ConflictException({ message: "Mảng phụ trách này đã được gán cho chuyên viên." });
    }

    let created;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const record = await tx.managementPortfolio.create({
          data: {
            officerUserId,
            proposalTypeCode,
            proposalNatureCode,
            assignedById: actor.id
          }
        });

        await this.auditLog.record(
          {
            action: "create-management-portfolio",
            result: "success",
            actorId: actor.id,
            username: actor.username,
            targetEntity: "management-portfolio",
            targetEntityId: record.id,
            reason: JSON.stringify({ officerUserId, proposalTypeCode, proposalNatureCode })
          },
          tx
        );

        return record;
      });
    } catch (error) {
      if ((error as { code?: string })?.code === "P2002") {
        throw new ConflictException({ message: "Mảng phụ trách này đã được gán cho chuyên viên." });
      }
      throw error;
    }

    return {
      portfolio: {
        id: created.id,
        officerUserId: created.officerUserId,
        proposalTypeCode: created.proposalTypeCode,
        proposalTypeLabel: typeItem?.name ?? null,
        proposalNatureCode: created.proposalNatureCode,
        proposalNatureLabel: natureItem?.name ?? null,
        assignedById: created.assignedById,
        createdAt: created.createdAt
      }
    };
  }

  async revoke(actor: SafeUserContext, id: string) {
    this.assertAuthorized(actor);

    const existing = await this.prisma.managementPortfolio.findUnique({
      where: { id },
      include: {
        officer: {
          select: {
            organizationScopes: { select: { organizationUnitId: true } }
          }
        }
      }
    });

    if (!existing || existing.revokedAt !== null) {
      throw new NotFoundException({ message: "Không tìm thấy mảng phụ trách đang hiệu lực." });
    }

    const callerScopeIds = getOrganizationScopeIds(actor);
    if (!existing.officer.organizationScopes.some((scope) => callerScopeIds.includes(scope.organizationUnitId))) {
      throw new ForbiddenException({
        message: "Không có quyền gỡ mảng phụ trách của chuyên viên ngoài phạm vi đơn vị."
      });
    }

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.managementPortfolio.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: actor.id }
      });

      if (updated.count === 0) {
        throw new NotFoundException({ message: "Không tìm thấy mảng phụ trách đang hiệu lực." });
      }

      await this.auditLog.record(
        {
          action: "revoke-management-portfolio",
          result: "success",
          actorId: actor.id,
          username: actor.username,
          targetEntity: "management-portfolio",
          targetEntityId: id,
          reason: JSON.stringify({
            officerUserId: existing.officerUserId,
            proposalTypeCode: existing.proposalTypeCode,
            proposalNatureCode: existing.proposalNatureCode
          })
        },
        tx
      );
    });

    return { ok: true };
  }

  async assignUnassigned(actor: SafeUserContext) {
    this.assertAuthorized(actor);
    const callerScopeIds = getOrganizationScopeIds(actor);

    if (callerScopeIds.length === 0) {
      return { assignedCount: 0, skippedCount: 0, assignments: [] };
    }

    return this.prisma.$transaction(async (tx) => {
      const now = await readTransactionClockV1(tx);
      const proposals = await tx.researchProposal.findMany({
        where: {
          hostOrganizationUnitId: { in: callerScopeIds },
          status: { notIn: FINISHED_PROPOSAL_STATUSES },
          managementOfficers: {
            none: {
              status: MANAGEMENT_OFFICER_STATUS.active,
              effectiveFrom: { lte: now },
              OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }]
            }
          }
        },
        select: {
          id: true,
          code: true,
          title: true,
          ownerId: true,
          hostOrganizationUnitId: true,
          proposalTypeCode: true,
          proposalNatureCode: true
        },
        orderBy: [{ submittedAt: "asc" }, { createdAt: "asc" }, { id: "asc" }]
      });

      if (proposals.length === 0) {
        return { assignedCount: 0, skippedCount: 0, assignments: [] };
      }

      const activeOfficers = await tx.user.findMany({
        where: {
          status: "active",
          systemRole: "RESEARCH_MANAGEMENT_STAFF",
          organizationScopes: { some: { organizationUnitId: { in: callerScopeIds } } }
        },
        select: { id: true }
      });

      const officerIds = activeOfficers.map((officer) => officer.id);
      const workloadOverrides = await countActiveProposalsByOfficer(tx, officerIds, now);
      for (const id of officerIds) {
        if (!workloadOverrides.has(id)) workloadOverrides.set(id, 0);
      }

      let skippedCount = 0;
      const assignments: Array<{
        proposalId: string;
        proposalCode: string | null;
        officerUserId: string;
        officerDisplayName: string;
      }> = [];

      for (const proposal of proposals) {
        const matched = await resolvePortfolioOfficerForProposal(tx, proposal, { now, workloadOverrides });
        if (!matched) {
          skippedCount += 1;
          continue;
        }

        const officer = await replaceProposalManagementOfficer(tx as unknown as PrismaService, {
          proposalId: proposal.id,
          officerUserId: matched.officerUserId,
          assignedById: actor.id,
          reason: "Phân công hàng loạt theo mảng phụ trách",
          now
        });

        workloadOverrides.set(matched.officerUserId, (workloadOverrides.get(matched.officerUserId) ?? 0) + 1);

        await this.auditLog.record(
          {
            action: "assign-proposal-management-officer",
            result: "success",
            actorId: actor.id,
            username: actor.username,
            targetEntity: "proposal-management-officer",
            targetEntityId: officer.id,
            reason: JSON.stringify({
              proposalId: proposal.id,
              officerUserId: matched.officerUserId,
              trigger: "bulk-assign-portfolio",
              specificity: matched.specificity
            })
          },
          tx
        );

        await notifyUsers(tx, {
          userIds: [matched.officerUserId],
          exclude: [actor.id],
          type: "proposal.officer-assigned",
          title: "Bạn được giao phụ trách hồ sơ",
          body: proposal.title,
          link: `/proposals/${proposal.id}`,
          sourceType: "proposal",
          sourceId: proposal.id,
          idempotencyKey: `officer:${officer.id}`
        });

        assignments.push({
          proposalId: proposal.id,
          proposalCode: proposal.code ?? null,
          officerUserId: matched.officerUserId,
          officerDisplayName: matched.officerDisplayName
        });
      }

      return { assignedCount: assignments.length, skippedCount, assignments };
    });
  }
}
