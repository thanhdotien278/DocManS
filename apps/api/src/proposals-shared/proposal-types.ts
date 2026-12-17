import type { SafeUserContext } from "../auth/auth.types.js";
import type { ProposalTeamRole } from "./proposal-participation.js";

export type RequestWithCurrentUser = {
  currentUser?: SafeUserContext;
};

export type RequiredPackageItem = {
  code: string;
  label: string;
  allowedMimeTypes: string[];
  maxSizeMb: number | null;
  templateFileId?: string;
  fileName?: string;
  description?: string;
};

export type ProposalStatus = "draft" | "submitted";

export type IntakeStatus = "draft" | "open" | "closed" | "expired";

export type ProposalMemberInput = {
  name: string;
  role: ProposalTeamRole;
  organization: string;
  userId?: string;
  username?: string;
  researcherProfileId?: string;
  participationRole?: ProposalTeamRole;
};

export type ProposalMemberPersistInput = {
  name: string;
  role: ProposalTeamRole;
  organization: string;
  userId: string | null;
  researcherProfileId: string | null;
  participationRole: ProposalTeamRole;
};

export type ProposalMissingItem = {
  code: string;
  label: string;
  section?: string;
};
