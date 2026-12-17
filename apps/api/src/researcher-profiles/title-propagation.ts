import type { Prisma } from "@prisma/client";
import { formatResearcherDisplayName } from "./researcher-display-name.js";

export type TitlePropagationResult = {
  proposalMembers: number;
  projectMembers: number;
};

export async function propagateScientistTitles(tx: Prisma.TransactionClient, profileId: string): Promise<TitlePropagationResult> {
  const result: TitlePropagationResult = { proposalMembers: 0, projectMembers: 0 };
  const profile = await tx.researcherProfile.findUnique({
    where: { id: profileId },
    select: {
      id: true,
      fullName: true,
      militaryRank: true,
      linkedUserId: true,
      academicRankCatalogItem: { select: { code: true, name: true } },
      academicDegreeCatalogItem: { select: { code: true, name: true } }
    }
  });
  if (!profile) return result;

  const displayName = formatResearcherDisplayName(profile);
  const userId = profile.linkedUserId;

  const proposalMemberDelegate = (tx as unknown as { proposalMember?: Prisma.TransactionClient["proposalMember"] }).proposalMember;
  if (proposalMemberDelegate?.updateMany) {
    const orFilters: Array<{ researcherProfileId?: string; userId?: string }> = [{ researcherProfileId: profileId }];
    if (userId) orFilters.push({ userId });
    result.proposalMembers = (
      await proposalMemberDelegate.updateMany({
        where: { status: "ACTIVE", OR: orFilters, NOT: { name: displayName } },
        data: { name: displayName }
      })
    ).count;
  }

  const projectMemberDelegate = (tx as unknown as { approvedProjectMember?: Prisma.TransactionClient["approvedProjectMember"] }).approvedProjectMember;
  if (userId && projectMemberDelegate?.updateMany) {
    result.projectMembers = (
      await projectMemberDelegate.updateMany({
        where: { userId, status: "ACTIVE", NOT: { name: displayName } },
        data: { name: displayName }
      })
    ).count;
  }

  return result;
}
