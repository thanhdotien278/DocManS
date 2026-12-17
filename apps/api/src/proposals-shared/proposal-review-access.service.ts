import { Injectable } from "@nestjs/common";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { resolveProposalReviewAccess, type ProposalReviewAccess, type ReviewAssignmentLike } from "./proposal-review-access.js";
import { findCurrentSubmissionEvidence, type EvaluationProposalRecord } from "../proposal-evaluations/proposal-evaluation-support.js";

type AssignmentRow = ReviewAssignmentLike & { proposalId: string; reviewedSubmissionEventId?: string | null };

@Injectable()
export class ProposalReviewAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveConflictForProposal(userId: string | undefined, proposalId: string, asOf = new Date()) {
    if (!userId || !proposalId) {
      return { isAssignedReviewer: false, hasPersistedReview: false, unresolved: true };
    }

    try {
      const [assignments, persistedReview] = await Promise.all([
        this.prisma.proposalReviewAssignment.findMany({
          where: { proposalId, reviewerUserId: userId },
          select: { id: true, status: true, assignmentRole: true, assignedAt: true, effectiveFrom: true, effectiveUntil: true, invitationStatus: true, councilEstablishedAt: true }
        }),
        this.prisma.proposalReview.findFirst({
          where: { proposalId, reviewerUserId: userId, status: { in: ["draft", "submitted"] } },
          select: { id: true }
        })
      ]);

      return {
        isAssignedReviewer: assignments.some((assignment) => (assignment.status === "assigned" || assignment.status === "completed") && (!assignment.effectiveUntil || assignment.effectiveUntil > asOf)),
        hasPersistedReview: Boolean(persistedReview),
        unresolved: false
      };
    } catch {
      return { isAssignedReviewer: false, hasPersistedReview: false, unresolved: true };
    }
  }

  async resolveForProposal(userId: string | undefined, proposalId: string, asOf = new Date()): Promise<ProposalReviewAccess> {
    if (!userId || !proposalId) {
      return { ...resolveProposalReviewAccess(null, asOf), conflictUnresolved: true };
    }

    try {
      const [assignments, persistedReview] = await Promise.all([
        this.prisma.proposalReviewAssignment.findMany({
          where: { proposalId, reviewerUserId: userId },
          select: { id: true, status: true, assignmentRole: true, assignedAt: true, effectiveFrom: true, effectiveUntil: true, invitationStatus: true, councilEstablishedAt: true, reviewedSubmissionEventId: true }
        }),
        this.prisma.proposalReview.findFirst({
          where: { proposalId, reviewerUserId: userId, status: { in: ["draft", "submitted"] } },
          select: { id: true }
        })
      ]);

      const currentEventId = assignments.length ? await this.findCurrentSubmissionEventId(proposalId) : null;
      const currentRound = assignments.filter((assignment) => currentEventId !== null && assignment.reviewedSubmissionEventId === currentEventId);

      return { ...resolveProposalReviewAccess(currentRound as ReviewAssignmentLike[], asOf), hasPersistedReview: Boolean(persistedReview), hasReviewConflict: Boolean(persistedReview) || assignments.some((assignment) => (assignment.status === "assigned" || assignment.status === "completed") && (!assignment.effectiveUntil || assignment.effectiveUntil > asOf)), conflictUnresolved: false };
    } catch {
      return { ...resolveProposalReviewAccess(null, asOf), hasPersistedReview: false, conflictUnresolved: true };
    }
  }

  private async findCurrentSubmissionEventId(proposalId: string) {
    try {
      const proposal = await this.prisma.researchProposal.findUnique({ where: { id: proposalId } });
      return proposal ? (await findCurrentSubmissionEvidence(this.prisma, proposal as unknown as EvaluationProposalRecord)).eventId : null;
    } catch {
      return null;
    }
  }

  async resolveForProposals(userId: string | undefined, proposalIds: string[], asOf = new Date()): Promise<Map<string, ProposalReviewAccess>> {
    const resolved = new Map<string, ProposalReviewAccess>();
    if (!userId || proposalIds.length === 0) {
      return resolved;
    }

    let assignments: AssignmentRow[] = [];
    let persistedReviews: Array<{ proposalId: string }> = [];
    try {
      [assignments, persistedReviews] = await Promise.all([
        this.prisma.proposalReviewAssignment.findMany({
          where: { proposalId: { in: proposalIds }, reviewerUserId: userId },
          select: { id: true, proposalId: true, status: true, assignmentRole: true, assignedAt: true, effectiveFrom: true, effectiveUntil: true, invitationStatus: true, councilEstablishedAt: true, reviewedSubmissionEventId: true }
        }) as Promise<AssignmentRow[]>,
        this.prisma.proposalReview.findMany({
          where: { proposalId: { in: proposalIds }, reviewerUserId: userId, status: { in: ["draft", "submitted"] } },
          select: { proposalId: true }
        }) as Promise<Array<{ proposalId: string }>>
      ]);
    } catch {
      for (const proposalId of proposalIds) resolved.set(proposalId, { ...resolveProposalReviewAccess(null, asOf), hasPersistedReview: false, conflictUnresolved: true });
      return resolved;
    }

    const byProposal = new Map<string, AssignmentRow[]>();
    for (const assignment of assignments) {
      const bucket = byProposal.get(assignment.proposalId) ?? [];
      bucket.push(assignment);
      byProposal.set(assignment.proposalId, bucket);
    }

    const currentEventIds = new Map<string, string | null>();
    for (const proposalId of byProposal.keys()) currentEventIds.set(proposalId, await this.findCurrentSubmissionEventId(proposalId));
    const currentRound = (proposalId: string) => (byProposal.get(proposalId) ?? []).filter((assignment) => {
      const eventId = currentEventIds.get(proposalId);
      return eventId != null && assignment.reviewedSubmissionEventId === eventId;
    });

    const persisted = new Set(persistedReviews.map((review) => review.proposalId));
    for (const proposalId of proposalIds) {
      resolved.set(proposalId, { ...resolveProposalReviewAccess(currentRound(proposalId), asOf), hasPersistedReview: persisted.has(proposalId), hasReviewConflict: persisted.has(proposalId) || (byProposal.get(proposalId) ?? []).some((assignment) => (assignment.status === "assigned" || assignment.status === "completed") && (!assignment.effectiveUntil || assignment.effectiveUntil > asOf)), conflictUnresolved: false });
    }

    return resolved;
  }
}
