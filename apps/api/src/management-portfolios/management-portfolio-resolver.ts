import type { Prisma } from "@prisma/client";
import type { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { MANAGEMENT_OFFICER_STATUS } from "../proposals-shared/proposal-management-officer.service.js";

export const FINISHED_PROPOSAL_STATUSES = ["draft", "approved", "rejected"];

export type PortfolioProposalInput = {
  id: string;
  ownerId: string;
  hostOrganizationUnitId: string;
  proposalTypeCode: string | null;
  proposalNatureCode: string | null;
};

export type ResolvedPortfolioOfficer = {
  officerUserId: string;
  officerDisplayName: string;
  assignedById: string;
  specificity: 1 | 2;
  activeProposalCount: number;
};

type PortfolioPrismaClient = PrismaService | Prisma.TransactionClient;

export async function countActiveProposalsByOfficer(
  prismaOrTx: PortfolioPrismaClient,
  officerIds: string[],
  now = new Date()
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (officerIds.length === 0) return counts;

  const rows = await prismaOrTx.proposalManagementOfficer.findMany({
    where: {
      officerUserId: { in: officerIds },
      status: MANAGEMENT_OFFICER_STATUS.active,
      effectiveFrom: { lte: now },
      OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
      proposal: { status: { notIn: FINISHED_PROPOSAL_STATUSES } }
    },
    select: { officerUserId: true }
  });
  for (const row of rows) {
    counts.set(row.officerUserId, (counts.get(row.officerUserId) ?? 0) + 1);
  }
  return counts;
}

function portfolioSpecificity(
  portfolio: { proposalTypeCode: string | null; proposalNatureCode: string | null },
  proposal: { proposalTypeCode: string | null; proposalNatureCode: string | null }
): 0 | 1 | 2 {
  if (
    portfolio.proposalTypeCode !== null &&
    portfolio.proposalNatureCode !== null &&
    portfolio.proposalTypeCode === proposal.proposalTypeCode &&
    portfolio.proposalNatureCode === proposal.proposalNatureCode
  ) {
    return 2;
  }
  if (
    (portfolio.proposalTypeCode !== null &&
      portfolio.proposalNatureCode === null &&
      portfolio.proposalTypeCode === proposal.proposalTypeCode) ||
    (portfolio.proposalNatureCode !== null &&
      portfolio.proposalTypeCode === null &&
      portfolio.proposalNatureCode === proposal.proposalNatureCode)
  ) {
    return 1;
  }
  return 0;
}

/**
 * Chọn chuyên viên QLKH phù hợp nhất theo `ManagementPortfolio` cho một hồ sơ:
 * 1. Đang hiệu lực, CV active (`RESEARCH_MANAGEMENT_STAFF`), thuộc đơn vị chủ trì của hồ sơ.
 * 2. Loại bỏ ứng viên có xung đột lợi ích (PI, thành viên active, phản biện).
 * 3. Ưu tiên độ cụ thể cao nhất (khớp cả cấp & tính chất = 2 > khớp 1 tiêu chí = 1).
 * 4. Cân bằng tải theo số hồ sơ đang xử lý (`activeProposalCount`), tie-break theo tên (vi) và id.
 */
export async function resolvePortfolioOfficerForProposal(
  prismaOrTx: PortfolioPrismaClient,
  proposal: PortfolioProposalInput,
  options?: { now?: Date; workloadOverrides?: Map<string, number> }
): Promise<ResolvedPortfolioOfficer | null> {
  if (typeof (prismaOrTx as { managementPortfolio?: { findMany?: unknown } })?.managementPortfolio?.findMany !== "function") {
    return null;
  }

  const now = options?.now ?? new Date();
  const portfolios = await prismaOrTx.managementPortfolio.findMany({
    where: {
      revokedAt: null,
      officer: {
        status: "active",
        systemRole: "RESEARCH_MANAGEMENT_STAFF",
        organizationScopes: { some: { organizationUnitId: proposal.hostOrganizationUnitId } }
      }
    },
    select: {
      officerUserId: true,
      proposalTypeCode: true,
      proposalNatureCode: true,
      assignedById: true,
      officer: { select: { displayName: true } }
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }]
  });

  const byOfficer = new Map<
    string,
    { officerUserId: string; officerDisplayName: string; assignedById: string; specificity: 1 | 2 }
  >();
  for (const portfolio of portfolios) {
    const specificity = portfolioSpecificity(portfolio, proposal);
    if (specificity === 0) continue;
    const existing = byOfficer.get(portfolio.officerUserId);
    if (!existing || specificity > existing.specificity) {
      byOfficer.set(portfolio.officerUserId, {
        officerUserId: portfolio.officerUserId,
        officerDisplayName: portfolio.officer.displayName,
        assignedById: portfolio.assignedById,
        specificity
      });
    }
  }

  if (byOfficer.size === 0) return null;

  const candidateIds = [...byOfficer.keys()].filter((id) => id !== proposal.ownerId);
  if (candidateIds.length === 0) return null;

  const [memberConflicts, assignmentConflicts, reviewConflicts] = await Promise.all([
    prismaOrTx.proposalMember.findMany({
      where: {
        proposalId: proposal.id,
        userId: { in: candidateIds },
        status: "ACTIVE",
        effectiveFrom: { lte: now },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }]
      },
      select: { userId: true }
    }),
    prismaOrTx.proposalReviewAssignment.findMany({
      where: {
        proposalId: proposal.id,
        reviewerUserId: { in: candidateIds },
        status: { in: ["assigned", "completed"] },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }]
      },
      select: { reviewerUserId: true }
    }),
    prismaOrTx.proposalReview.findMany({
      where: {
        proposalId: proposal.id,
        reviewerUserId: { in: candidateIds },
        status: { in: ["draft", "submitted"] }
      },
      select: { reviewerUserId: true }
    })
  ]);

  const conflictedIds = new Set<string>([proposal.ownerId]);
  for (const row of memberConflicts) {
    if (row.userId) conflictedIds.add(row.userId);
  }
  for (const row of assignmentConflicts) conflictedIds.add(row.reviewerUserId);
  for (const row of reviewConflicts) conflictedIds.add(row.reviewerUserId);

  const eligible = [...byOfficer.values()].filter((candidate) => !conflictedIds.has(candidate.officerUserId));
  if (eligible.length === 0) return null;

  const maxSpecificity = eligible.reduce((max, candidate) => (candidate.specificity > max ? candidate.specificity : max), 1 as 1 | 2);
  const topCandidates = eligible.filter((candidate) => candidate.specificity === maxSpecificity);

  const overrides = options?.workloadOverrides;
  const missingIds = topCandidates.map((candidate) => candidate.officerUserId).filter((id) => !overrides || !overrides.has(id));
  const dbCounts = await countActiveProposalsByOfficer(prismaOrTx, missingIds, now);

  const ranked = topCandidates.map((candidate) => ({
    ...candidate,
    activeProposalCount: overrides?.has(candidate.officerUserId)
      ? overrides.get(candidate.officerUserId)!
      : dbCounts.get(candidate.officerUserId) ?? 0
  }));

  ranked.sort((a, b) => {
    if (a.activeProposalCount !== b.activeProposalCount) {
      return a.activeProposalCount - b.activeProposalCount;
    }
    const nameCompare = a.officerDisplayName.localeCompare(b.officerDisplayName, "vi");
    if (nameCompare !== 0) return nameCompare;
    return a.officerUserId.localeCompare(b.officerUserId);
  });

  return ranked[0] ?? null;
}
