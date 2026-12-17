import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import type { RequestWithCurrentUser } from "../proposals-shared/proposal-types.js";
import { PROPOSAL_DECISIONS, ProposalDecisionsService } from "./proposal-decisions.service.js";
import { ProposalEvaluationCouncilService } from "./proposal-evaluation-council.service.js";
import { ProposalEvaluationSummaryService } from "./proposal-evaluation-summary.service.js";
import {
  assignProposalReviewerPipe,
  decideEvaluationCouncilPipe,
  respondReviewInvitationPipe,
  submitEvaluationCouncilPipe,
  type DecideEvaluationCouncilDto,
  type RespondReviewInvitationDto,
  type SubmitEvaluationCouncilDto,
  proposalDecisionPipe,
  revokeReviewAssignmentPipe,
  saveEvaluationSummaryPipe,
  submitCompletedPackagePipe,
  finalizeEvaluationSummaryPipe,
  saveProposalReviewPipe,
  type AssignProposalReviewerDto,
  type ProposalDecisionDto,
  type RevokeReviewAssignmentDto,
  type SaveEvaluationSummaryDto,
  type SaveProposalReviewDto
} from "./proposal-evaluations.dto.js";
import { ProposalReviewAssignmentsService } from "./proposal-review-assignments.service.js";
import { ProposalReviewsService } from "./proposal-reviews.service.js";

@Controller("api/v1/research-proposals")
@UseGuards(SessionAuthGuard)
@ApiTags("Proposal Evaluations")
export class ProposalEvaluationsController {
  constructor(
    private readonly assignments: ProposalReviewAssignmentsService,
    private readonly reviews: ProposalReviewsService,
    private readonly summaries: ProposalEvaluationSummaryService,
    private readonly decisions: ProposalDecisionsService,
    private readonly councils: ProposalEvaluationCouncilService
  ) {}

  @Get("review-assignments/mine")
  async listMyAssignments(@Req() request: RequestWithCurrentUser) {
    return { assignments: await this.assignments.listMyAssignments(request.currentUser!) };
  }

  @Get(":id/assignable-reviewers")
  async candidates(@Req() request: RequestWithCurrentUser, @Param("id") id: string, @Query("q") query?: string, @Query("position") position?: string) {
    return this.assignments.candidates(request.currentUser!, id, query, position);
  }

  @Get(":id/review-assignments")
  async listAssignments(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return { assignments: await this.assignments.listAssignments(request.currentUser!, id) };
  }

  @Post(":id/review-assignments")
  async assignReviewer(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(assignProposalReviewerPipe) body: AssignProposalReviewerDto
  ) {
    return { assignment: await this.assignments.assignReviewer(request.currentUser!, id, body) };
  }

  @Post(":id/review-assignments/:assignmentId/revoke")
  async revokeAssignment(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Param("assignmentId") assignmentId: string,
    @Body(revokeReviewAssignmentPipe) body: RevokeReviewAssignmentDto
  ) {
    return { assignment: await this.assignments.revokeAssignment(request.currentUser!, id, assignmentId, { reason: body.note, contextVersion: body.contextVersion }) };
  }

  @Post(":id/review-assignments/:assignmentId/respond")
  async respondToInvitation(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Param("assignmentId") assignmentId: string,
    @Body(respondReviewInvitationPipe) body: RespondReviewInvitationDto
  ) {
    return { invitation: await this.assignments.respondToInvitation(request.currentUser!, id, assignmentId, body) };
  }

  @Get(":id/evaluation-council")
  async getCouncil(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return { council: await this.councils.getCouncil(request.currentUser!, id) };
  }

  @Get(":id/evaluation-council/reviews")
  async getSecretaryReviews(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return this.councils.getSecretaryReviews(request.currentUser!, id);
  }

  @Post(":id/evaluation-council/submit")
  async submitCouncil(@Req() request: RequestWithCurrentUser, @Param("id") id: string, @Body(submitEvaluationCouncilPipe) body: SubmitEvaluationCouncilDto) {
    return this.councils.submitCouncil(request.currentUser!, id, body);
  }

  @Post(":id/evaluation-council/decide")
  async decideCouncil(@Req() request: RequestWithCurrentUser, @Param("id") id: string, @Body(decideEvaluationCouncilPipe) body: DecideEvaluationCouncilDto) {
    return this.councils.decideCouncil(request.currentUser!, id, body);
  }

  @Get(":id/review-package")
  async getReviewPackage(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return { reviewPackage: await this.assignments.getReviewPackage(request.currentUser!, id) };
  }

  @Get(":id/my-review")
  async getMyReview(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return { review: await this.reviews.getMyReview(request.currentUser!, id) };
  }

  @Put(":id/my-review")
  async saveMyReview(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(saveProposalReviewPipe) body: SaveProposalReviewDto
  ) {
    return { review: await this.reviews.saveMyReview(request.currentUser!, id, body) };
  }

  @Post(":id/my-review/submit")
  async submitMyReview(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(saveProposalReviewPipe) body: SaveProposalReviewDto
  ) {
    return { review: await this.reviews.submitMyReview(request.currentUser!, id, body) };
  }

  @Get(":id/review-progress")
  async getReviewProgress(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return { progress: await this.summaries.getReviewProgress(request.currentUser!, id) };
  }

  @Put(":id/evaluation-summary")
  async saveEvaluationSummary(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(saveEvaluationSummaryPipe) body: SaveEvaluationSummaryDto
  ) {
    return this.summaries.saveEvaluationSummary(request.currentUser!, id, body);
  }

  @Post(":id/evaluation-summary/submit")
  async submitCompletedPackage(@Req() request: RequestWithCurrentUser, @Param("id") id: string, @Body(submitCompletedPackagePipe) body: { contextVersion: unknown }) {
    return this.summaries.submitCompletedPackage(request.currentUser!, id, body);
  }

  @Post(":id/evaluation-summary/finalize")
  async finalizeEvaluationSummary(@Req() request: RequestWithCurrentUser, @Param("id") id: string, @Body(finalizeEvaluationSummaryPipe) body: { contextVersion: unknown }) {
    return this.summaries.finalizeEvaluationSummary(request.currentUser!, id, body);
  }

  @Get(":id/decision-package")
  async getDecisionPackage(@Req() request: RequestWithCurrentUser, @Param("id") id: string) {
    return { decisionPackage: await this.decisions.getDecisionPackage(request.currentUser!, id) };
  }

  @Post(":id/approve")
  async approveProposal(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(proposalDecisionPipe) body: ProposalDecisionDto
  ) {
    return this.decisions.decide(request.currentUser!, id, PROPOSAL_DECISIONS.approved, body);
  }

  @Post(":id/reject")
  async rejectProposal(
    @Req() request: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body(proposalDecisionPipe) body: ProposalDecisionDto
  ) {
    return this.decisions.decide(request.currentUser!, id, PROPOSAL_DECISIONS.rejected, body);
  }
}
