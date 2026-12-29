import type { SafeUserContext } from "../auth/auth.types.js";
import {
  isAcademyLeadership,
  isResearchBoardHead,
  isResearchManagementDeputyHead,
  isResearchManagementHead,
  isResearchManagementStaff
} from "../proposals-shared/proposal-access.js";
import { CONFERENCE_CLOSED_STATUSES, CONFERENCE_INVITABLE_STATUSES, CONFERENCE_PROCEEDINGS_STATUSES, CONFERENCE_PROGRAM_STATUSES, CONFERENCE_TRANSITIONS, type ConferenceStatus, type ConferenceTransition } from "./conference-workflow.js";

export type ConferenceFacts = {
  status: ConferenceStatus | string;
  hostOrganizationUnitId: string;
  activeOfficerId: string | null;
};

export type ConferenceAction =
  | "edit"
  | "officer.assign"
  | "invitation.manage"
  | "mailing.send"
  | "paper.review"
  | "export"
  | "program.manage"
  | "proceedings.manage"
  | ConferenceTransition;

export const CONFERENCE_OFFICER_ROLES = ["RESEARCH_MANAGEMENT_STAFF"];

function isClosed(conference: ConferenceFacts) {
  return (CONFERENCE_CLOSED_STATUSES as string[]).includes(conference.status);
}

export function canCreateConference(actor: SafeUserContext) {
  return isResearchManagementHead(actor);
}

export function isConferenceHead(actor: SafeUserContext) {
  return isResearchManagementHead(actor);
}

export function isConferenceOfficer(actor: SafeUserContext, conference: ConferenceFacts) {
  return !!conference.activeOfficerId && conference.activeOfficerId === actor.id && isResearchManagementStaff(actor);
}

export function canOverseeConference(actor: SafeUserContext, conference: ConferenceFacts) {
  if (isConferenceHead(actor)) return true;
  if (conference.status === "draft") return false;
  if (isResearchManagementDeputyHead(actor) || isResearchBoardHead(actor)) return true;
  return isAcademyLeadership(actor);
}

export function canReadConferenceManagement(actor: SafeUserContext, conference: ConferenceFacts) {
  return isConferenceOfficer(actor, conference) || canOverseeConference(actor, conference);
}

export type ParticipantInvitationFacts = { userId: string | null; status: string };

export function isConferenceParticipant(actor: SafeUserContext, invitation: ParticipantInvitationFacts | null | undefined) {
  return !!invitation && invitation.userId === actor.id && (invitation.status === "sent" || invitation.status === "accepted");
}

export function canConference(actor: SafeUserContext, conference: ConferenceFacts, action: ConferenceAction) {
  const head = isConferenceHead(actor);
  const officer = isConferenceOfficer(actor, conference);
  switch (action) {
    case "edit":
      return (head || officer) && !isClosed(conference);
    case "officer.assign":
      return head && !isClosed(conference);
    case "invitation.manage":
    case "mailing.send":
      return officer && (CONFERENCE_INVITABLE_STATUSES as string[]).includes(conference.status);
    case "paper.review":
      return officer && !isClosed(conference);
    case "export":
      return canReadConferenceManagement(actor, conference);
    case "program.manage":
      return officer && (CONFERENCE_PROGRAM_STATUSES as string[]).includes(conference.status);
    case "proceedings.manage":
      return officer && (CONFERENCE_PROCEEDINGS_STATUSES as string[]).includes(conference.status);
    case "close-submission":
    case "complete":
      return officer && (CONFERENCE_TRANSITIONS[action].from as string[]).includes(conference.status);
    case "cancel":
      return (head || officer) && (CONFERENCE_TRANSITIONS.cancel.from as string[]).includes(conference.status);
    default:
      return false;
  }
}

const ALL_ACTIONS: ConferenceAction[] = ["edit", "officer.assign", "invitation.manage", "mailing.send", "paper.review", "export", "program.manage", "proceedings.manage", "close-submission", "complete", "cancel"];

export function conferenceActions(actor: SafeUserContext, conference: ConferenceFacts) {
  return ALL_ACTIONS.filter((action) => canConference(actor, conference, action));
}

export function conferenceManagementFilter(actor: SafeUserContext) {
  if (isResearchManagementHead(actor)) return {};
  if (isAcademyLeadership(actor)) return { status: { not: "draft" } };
  const or: Record<string, unknown>[] = [];
  if (isResearchManagementDeputyHead(actor) || isResearchBoardHead(actor)) or.push({ status: { not: "draft" } });
  if (isResearchManagementStaff(actor)) or.push({ officers: { some: { userId: actor.id, revokedAt: null } } });
  return or.length ? { OR: or } : null;
}

export function isPaperOwner(actor: SafeUserContext, paper: { ownerId: string }) {
  return paper.ownerId === actor.id;
}
