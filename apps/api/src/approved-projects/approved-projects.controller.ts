import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiTags } from "@nestjs/swagger";
import { requireRoles } from "../auth/roles.guard.js";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import { uploadInterceptorOptions } from "../modules/files/upload-limits.js";
import type { RequestWithCurrentUser } from "../proposals-shared/proposal-types.js";
import { acceptanceCouncilInvitePipe, acceptanceCouncilRespondPipe, acceptanceResultPipe, assignProjectOfficerPipe, createProjectPipe, ethicsSectionPipe, ethicsSupplementPipe, irbConclusionPipe, irbCouncilDraftPipe, irbCouncilInvitePipe, irbCouncilRespondPipe, irbReviewPipe, projectDecisionPipe, projectFundingIncreasePipe, projectFundingPipe, projectLiquidationPipe, projectMilestoneProgressPipe, projectMutationPipe, projectPlanItemPipe, projectReportPipe, projectReportReviewPipe, projectReportSubmissionPipe, projectRequestPipe, projectWithdrawPipe, readRequestType, revokeProjectOfficerPipe, type EthicsSupplementDto, type IrbConclusionDto, type IrbCouncilDraftDto, type IrbCouncilInviteDto, type IrbCouncilRespondDto, type IrbReviewDto, type ProjectDecisionDto } from "./approved-projects.dto.js";
import { createHistoricalProjectPipe, type CreateHistoricalProjectDto } from "./historical-projects.dto.js";
import { HistoricalProjectsService } from "./historical-projects.service.js";
import { ApprovedProjectsService } from "./approved-projects.service.js";
import { AcceptanceCouncilService } from "./acceptance-council.service.js";
import { AcceptanceDossiersService } from "./acceptance-dossiers.service.js";
import { EthicsDossiersService } from "./ethics-dossiers.service.js";
import { IrbCouncilService } from "./irb-council.service.js";

function filters(value: Record<string, string>) {
  const parse = (input?: string) => input === undefined ? undefined : input === "true" ? true : input === "false" ? false : (() => { throw new BadRequestException({ message: "Bộ lọc không hợp lệ." }); })();
  const origin = value.origin === undefined || value.origin === "" ? undefined : (value.origin === "proposal" || value.origin === "historical_import" ? value.origin : (() => { throw new BadRequestException({ message: "Bộ lọc nguồn đề tài không hợp lệ." }); })());
  let year: number | undefined;
  if (value.year !== undefined && value.year !== "") {
    if (!/^\d{4}$/.test(value.year)) throw new BadRequestException({ message: "Bộ lọc năm thực hiện không hợp lệ." });
    year = Number(value.year);
  }
  return { overdue: parse(value.overdue), approaching: parse(value.approaching), origin, year };
}

@Controller("api/v1/projects")
@UseGuards(SessionAuthGuard)
@ApiTags("Projects")
export class ApprovedProjectsController {
  constructor(private readonly projects: ApprovedProjectsService, private readonly ethics: EthicsDossiersService, private readonly acceptance: AcceptanceDossiersService, private readonly council: AcceptanceCouncilService, private readonly irbCouncil: IrbCouncilService, private readonly historical: HistoricalProjectsService) {}

  @Get()
  async list(@Req() req: RequestWithCurrentUser, @Query() query: Record<string, string>) {
    const [projects, canImportHistorical] = await Promise.all([
      this.projects.listProjects(req.currentUser!, filters(query)),
      this.historical.canImport(req.currentUser!)
    ]);
    return { projects, canImportHistorical };
  }

  @Get("funding/summary")
  async fundingSummary(@Req() req: RequestWithCurrentUser) { return { summary: await this.projects.fundingSummary(req.currentUser!) }; }

  @Get("acceptance-council/my-seats")
  async myAcceptanceSeats(@Req() req: RequestWithCurrentUser) { return { seats: await this.council.mySeats(req.currentUser!) }; }

  @Get("irb-council/my-seats")
  async myIrbSeats(@Req() req: RequestWithCurrentUser) { return { seats: await this.irbCouncil.mySeats(req.currentUser!) }; }

  @Get("monitor")
  async monitor(@Req() req: RequestWithCurrentUser, @Query() query: Record<string, string>) { return { projects: await this.projects.listMonitoring(req.currentUser!, filters(query)) }; }

  @Get("historical/meta")
  async historicalMeta(@Req() req: RequestWithCurrentUser) { return this.historical.getImportMeta(req.currentUser!); }

  @Get("historical/researchers")
  async historicalResearchers(@Req() req: RequestWithCurrentUser, @Query("q") q?: string) { return { users: await this.historical.searchResearchers(req.currentUser!, typeof q === "string" ? q : "") }; }

  @Get("historical/template")
  async historicalTemplate(@Req() req: RequestWithCurrentUser, @Res() res: { setHeader: (name: string, value: string) => void; send: (body: Buffer) => void }) {
    const file = await this.historical.generateExcelTemplate(req.currentUser!);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Post("historical")
  async createHistorical(@Req() req: RequestWithCurrentUser, @Body(createHistoricalProjectPipe) body: CreateHistoricalProjectDto) {
    return { project: await this.historical.createSingle(req.currentUser!, body) };
  }

  @Post("historical/excel/preview")
  @UseGuards(requireRoles("RESEARCH_MANAGEMENT_STAFF"))
  @UseInterceptors(FileInterceptor("file", uploadInterceptorOptions()))
  async previewHistoricalExcel(@Req() req: RequestWithCurrentUser, @UploadedFile() file?: { originalname: string; mimetype: string; size: number; buffer: Buffer }) {
    if (!file) throw new BadRequestException({ message: "Chưa chọn tệp Excel tải lên." });
    return this.historical.previewExcelImport(req.currentUser!, file);
  }

  @Post("historical/excel/commit")
  @UseGuards(requireRoles("RESEARCH_MANAGEMENT_STAFF"))
  @UseInterceptors(FileInterceptor("file", uploadInterceptorOptions()))
  async commitHistoricalExcel(@Req() req: RequestWithCurrentUser, @Body("mode") mode?: string, @UploadedFile() file?: { originalname: string; mimetype: string; size: number; buffer: Buffer }) {
    if (!file) throw new BadRequestException({ message: "Chưa chọn tệp Excel tải lên." });
    return this.historical.commitExcelImport(req.currentUser!, file, mode);
  }

  @Post()
  async create(@Req() req: RequestWithCurrentUser, @Body(createProjectPipe) body: any) { return { project: await this.projects.createFromApprovedProposal(req.currentUser!, body.proposalId, body) }; }

  @Get(":id")
  async detail(@Req() req: RequestWithCurrentUser, @Param("id") id: string) { return { project: await this.projects.getProject(req.currentUser!, id) }; }

  @Get(":id/officer-candidates")
  async candidates(@Req() req: RequestWithCurrentUser, @Param("id") id: string) { return { users: await this.projects.listOfficerCandidates(req.currentUser!, id) }; }

  @Post(":id/officer")
  async assign(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(assignProjectOfficerPipe) body: any) { return { officer: await this.projects.assignOfficer(req.currentUser!, id, body) }; }

  @Post(":id/officer/revoke")
  async revoke(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(revokeProjectOfficerPipe) body: any) { return { officer: await this.projects.revokeOfficer(req.currentUser!, id, body) }; }

  @Post(":id/setup")
  async setup(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body() body: any) { return { setup: await this.projects.configureSetup(req.currentUser!, id, body ?? {}) }; }

  @Post(":id/setup/confirm")
  async confirm(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectMutationPipe) body: any) { return { project: await this.projects.confirmSetup(req.currentUser!, id, body) }; }

  @Patch(":id/milestones/:itemId")
  async editMilestone(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("itemId") itemId: string, @Body(projectPlanItemPipe) body: any) { return { milestone: await this.projects.editPlanItem(req.currentUser!, id, "milestone", itemId, body) }; }

  @Patch(":id/milestones/:itemId/progress")
  async milestoneProgress(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("itemId") itemId: string, @Body(projectMilestoneProgressPipe) body: any) { return { milestone: await this.projects.updateMilestoneProgress(req.currentUser!, id, itemId, body) }; }

  @Patch(":id/checkpoints/:itemId")
  async editCheckpoint(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("itemId") itemId: string, @Body(projectPlanItemPipe) body: any) { return { checkpoint: await this.projects.editPlanItem(req.currentUser!, id, "checkpoint", itemId, body) }; }

  @Post(":id/reports")
  async draftReport(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectReportPipe) body: any) { return { report: await this.projects.createReportDraft(req.currentUser!, id, body) }; }

  @Patch(":id/reports/:reportId")
  async editReport(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("reportId") reportId: string, @Body(projectReportPipe) body: any) { return { report: await this.projects.updateReportDraft(req.currentUser!, id, { ...body, reportId }) }; }

  @Post(":id/reports/:reportId/submit")
  async submitReport(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("reportId") reportId: string, @Body(projectReportSubmissionPipe) body: any) { return { report: await this.projects.submitReport(req.currentUser!, id, { ...body, reportId }) }; }

  @Post(":id/reports/:reportId/review")
  async reviewReport(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("reportId") reportId: string, @Body(projectDecisionPipe) body: any) { return { report: await this.projects.reviewReport(req.currentUser!, id, { ...body, reportId }) }; }

  @Post(":id/reports/:reportId/supplement")
  async supplementReport(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("reportId") reportId: string, @Body(projectReportReviewPipe) body: any) { return { report: await this.projects.requestReportSupplement(req.currentUser!, id, { ...body, reportId }) }; }

  @Post(":id/reports/:reportId/accept")
  async acceptReport(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("reportId") reportId: string, @Body(projectReportReviewPipe) body: any) { return { report: await this.projects.acceptReport(req.currentUser!, id, { ...body, reportId }) }; }

  @Post(":id/requests/:type")
  async draftRequest(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("type") type: string, @Body(projectRequestPipe) body: any) { const kind = readRequestType(type); return { request: kind === "adjustment" ? await this.projects.createAdjustment(req.currentUser!, id, body) : await this.projects.createExtension(req.currentUser!, id, body) }; }

  @Patch(":id/requests/:type/:requestId")
  async editRequest(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("type") type: string, @Param("requestId") requestId: string, @Body(projectRequestPipe) body: any) { return { request: await this.projects.editRequestDraft(req.currentUser!, id, readRequestType(type), { ...body, requestId }) }; }

  @Post(":id/requests/:type/:requestId/submit")
  async submitRequest(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("type") type: string, @Param("requestId") requestId: string, @Body(projectReportSubmissionPipe) body: any) { return { request: await this.projects.submitRequest(req.currentUser!, id, readRequestType(type), { ...body, requestId }) }; }

  @Post(":id/requests/adjustment/:requestId/review")
  async reviewAdjustment(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("requestId") requestId: string, @Body(projectDecisionPipe) body: any) { return { request: await this.projects.reviewAdjustment(req.currentUser!, id, { ...body, requestId }) }; }

  @Post(":id/requests/extension/:requestId/validate")
  async validateExtension(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("requestId") requestId: string, @Body(projectDecisionPipe) body: any) { return { request: await this.projects.validateExtension(req.currentUser!, id, { ...body, requestId }) }; }

  @Post(":id/requests/:type/:requestId/prepare")
  async prepare(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("type") type: string, @Param("requestId") requestId: string, @Body(projectDecisionPipe) body: any) { return { request: await this.projects.prepareRequest(req.currentUser!, id, readRequestType(type), { ...body, requestId }) }; }

  @Post(":id/requests/:type/:requestId/supplement")
  async supplementRequest(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("type") type: string, @Param("requestId") requestId: string, @Body(projectDecisionPipe) body: any) { return { request: await this.projects.requestSupplement(req.currentUser!, id, readRequestType(type), { ...body, requestId }) }; }

  @Post(":id/requests/:type/:requestId/approve")
  async approve(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("type") type: string, @Param("requestId") requestId: string, @Body(projectDecisionPipe) body: any) { return { request: await this.projects.decideRequest(req.currentUser!, id, readRequestType(type), "approve", { ...body, requestId }) }; }

  @Post(":id/requests/:type/:requestId/reject")
  async reject(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("type") type: string, @Param("requestId") requestId: string, @Body(projectDecisionPipe) body: any) { return { request: await this.projects.decideRequest(req.currentUser!, id, readRequestType(type), "reject", { ...body, requestId }) }; }

  @Post(":id/requests/:type/:requestId/withdraw")
  async withdraw(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("type") type: string, @Param("requestId") requestId: string, @Body(projectWithdrawPipe) body: any) { return { request: await this.projects.withdrawRequest(req.currentUser!, id, readRequestType(type), { ...body, requestId }) }; }

  @Get(":id/ethics-dossier")
  async ethicsDossier(@Req() req: RequestWithCurrentUser, @Param("id") id: string) { return { ethicsDossier: await this.ethics.getDossier(req.currentUser!, id) }; }

  @Post(":id/ethics-dossier")
  async createEthicsDossier(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectMutationPipe) body: any) { return { ethicsDossier: await this.ethics.createDossier(req.currentUser!, id, body) }; }

  @Patch(":id/ethics-dossier")
  async editEthicsDossier(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(ethicsSectionPipe) body: any) { return { ethicsDossier: await this.ethics.updateSection(req.currentUser!, id, body) }; }

  @Post(":id/ethics-dossier/submit")
  async submitEthicsDossier(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectMutationPipe) body: any) { return { ethicsDossier: await this.ethics.submit(req.currentUser!, id, body) }; }

  @Post(":id/ethics-dossier/supplement")
  async requestEthicsDossierSupplement(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(ethicsSupplementPipe) body: EthicsSupplementDto) { return { ethicsDossier: await this.ethics.requestSupplement(req.currentUser!, id, body) }; }

  @Get(":id/irb-council")
  async irbCouncilDetail(@Req() req: RequestWithCurrentUser, @Param("id") id: string) { return { irbCouncil: await this.irbCouncil.getCouncil(req.currentUser!, id) }; }

  @Patch(":id/irb-council")
  async saveIrbCouncilDraft(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(irbCouncilDraftPipe) body: IrbCouncilDraftDto) { return { irbCouncil: await this.irbCouncil.saveDraft(req.currentUser!, id, body) }; }

  @Get(":id/irb-council/candidates")
  async irbCouncilCandidates(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Query("q") q?: string) { return { users: await this.irbCouncil.candidates(req.currentUser!, id, typeof q === "string" ? q : "") }; }

  @Post(":id/irb-council/members")
  async inviteIrbMember(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(irbCouncilInvitePipe) body: IrbCouncilInviteDto) { return { irbCouncil: await this.irbCouncil.invite(req.currentUser!, id, body) }; }

  @Post(":id/irb-council/members/:memberId/revoke")
  async revokeIrbMember(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("memberId") memberId: string, @Body(projectWithdrawPipe) body: ProjectDecisionDto) { return { irbCouncil: await this.irbCouncil.revoke(req.currentUser!, id, memberId, body) }; }

  @Post(":id/irb-council/members/:memberId/respond")
  async respondIrbInvitation(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("memberId") memberId: string, @Body(irbCouncilRespondPipe) body: IrbCouncilRespondDto) { return { irbCouncil: await this.irbCouncil.respond(req.currentUser!, id, memberId, body) }; }

  @Post(":id/irb-council/submit")
  async submitIrbCouncil(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: ProjectDecisionDto) { return { irbCouncil: await this.irbCouncil.submit(req.currentUser!, id, body) }; }

  @Post(":id/irb-council/approve")
  async approveIrbCouncil(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: ProjectDecisionDto) { return { irbCouncil: await this.irbCouncil.decide(req.currentUser!, id, "approve", body) }; }

  @Post(":id/irb-council/return")
  async returnIrbCouncil(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: ProjectDecisionDto) { return { irbCouncil: await this.irbCouncil.decide(req.currentUser!, id, "return", body) }; }

  @Post(":id/irb-council/reject")
  async rejectIrbCouncil(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: ProjectDecisionDto) { return { irbCouncil: await this.irbCouncil.decide(req.currentUser!, id, "reject", body) }; }

  @Patch(":id/irb-council/review")
  async saveIrbReviewDraft(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(irbReviewPipe) body: IrbReviewDto) { return { irbCouncil: await this.irbCouncil.saveReviewDraft(req.currentUser!, id, body) }; }

  @Post(":id/irb-council/review/submit")
  async submitIrbReview(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(irbReviewPipe) body: IrbReviewDto) { return { irbCouncil: await this.irbCouncil.submitReview(req.currentUser!, id, body) }; }

  @Patch(":id/irb-council/conclusion")
  async saveIrbConclusionDraft(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(irbConclusionPipe) body: IrbConclusionDto) { return { irbCouncil: await this.irbCouncil.saveConclusionDraft(req.currentUser!, id, body) }; }

  @Post(":id/irb-council/conclusion/finalize")
  async finalizeIrbConclusion(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(irbConclusionPipe) body: IrbConclusionDto) { return { irbCouncil: await this.irbCouncil.finalizeConclusion(req.currentUser!, id, body) }; }

  @Post(":id/irb-council/certificate/submit")
  async submitIrbCertificate(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: ProjectDecisionDto) { return { irbCouncil: await this.irbCouncil.submitCertificate(req.currentUser!, id, body) }; }

  @Post(":id/irb-council/certificate/approve")
  async approveIrbCertificate(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: ProjectDecisionDto) { return { irbCouncil: await this.irbCouncil.decideCertificate(req.currentUser!, id, "approve", body) }; }

  @Post(":id/irb-council/certificate/return")
  async returnIrbCertificate(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: ProjectDecisionDto) { return { irbCouncil: await this.irbCouncil.decideCertificate(req.currentUser!, id, "return", body) }; }

  @Get(":id/acceptance-dossier")
  async acceptanceDossier(@Req() req: RequestWithCurrentUser, @Param("id") id: string) { return { acceptanceDossier: await this.acceptance.getDossier(req.currentUser!, id) }; }

  @Post(":id/acceptance-dossier")
  async createAcceptanceDossier(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectMutationPipe) body: any) { return { acceptanceDossier: await this.acceptance.createDossier(req.currentUser!, id, body) }; }

  @Patch(":id/acceptance-dossier")
  async editAcceptanceDossier(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(ethicsSectionPipe) body: any) { return { acceptanceDossier: await this.acceptance.updateSection(req.currentUser!, id, body) }; }

  @Post(":id/acceptance-dossier/submit")
  async submitAcceptanceDossier(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectMutationPipe) body: any) { return { acceptanceDossier: await this.acceptance.submit(req.currentUser!, id, body) }; }

  @Post(":id/acceptance-dossier/supplement")
  async requestAcceptanceDossierSupplement(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectReportReviewPipe) body: any) { return { acceptanceDossier: await this.acceptance.requestSupplement(req.currentUser!, id, body) }; }

  @Get(":id/acceptance-council")
  async acceptanceCouncil(@Req() req: RequestWithCurrentUser, @Param("id") id: string) { return { acceptanceCouncil: await this.council.getCouncil(req.currentUser!, id) }; }

  @Get(":id/acceptance-council/candidates")
  async acceptanceCouncilCandidates(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Query("q") q?: string) { return { users: await this.council.candidates(req.currentUser!, id, typeof q === "string" ? q : "") }; }

  @Post(":id/acceptance-council/members")
  async inviteAcceptanceMember(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(acceptanceCouncilInvitePipe) body: any) { return { acceptanceCouncil: await this.council.invite(req.currentUser!, id, body) }; }

  @Post(":id/acceptance-council/members/:memberId/revoke")
  async revokeAcceptanceMember(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("memberId") memberId: string, @Body(projectWithdrawPipe) body: any) { return { acceptanceCouncil: await this.council.revoke(req.currentUser!, id, memberId, body) }; }

  @Post(":id/acceptance-council/members/:memberId/respond")
  async respondAcceptanceInvitation(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("memberId") memberId: string, @Body(acceptanceCouncilRespondPipe) body: any) { return { acceptanceCouncil: await this.council.respond(req.currentUser!, id, memberId, body) }; }

  @Post(":id/acceptance-council/submit")
  async submitAcceptanceCouncil(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: any) { return { acceptanceCouncil: await this.council.submit(req.currentUser!, id, body) }; }

  @Post(":id/acceptance-council/approve")
  async approveAcceptanceCouncil(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: any) { return { acceptanceCouncil: await this.council.decide(req.currentUser!, id, "approve", body) }; }

  @Post(":id/acceptance-council/reject")
  async rejectAcceptanceCouncil(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectDecisionPipe) body: any) { return { acceptanceCouncil: await this.council.decide(req.currentUser!, id, "reject", body) }; }

  @Post(":id/acceptance-council/result")
  async recordAcceptanceResult(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(acceptanceResultPipe) body: any) { return { acceptanceCouncil: await this.council.recordResult(req.currentUser!, id, body) }; }

  @Get(":id/funding")
  async funding(@Req() req: RequestWithCurrentUser, @Param("id") id: string) { return { funding: await this.projects.getFunding(req.currentUser!, id) }; }

  @Post(":id/funding")
  async recordFunding(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectFundingPipe) body: any) { return { funding: await this.projects.recordFunding(req.currentUser!, id, body) }; }

  @Post(":id/funding-increases")
  async submitFundingIncrease(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectFundingIncreasePipe) body: any) { return { increase: await this.projects.submitFundingIncrease(req.currentUser!, id, body) }; }

  @Post(":id/funding-increases/:increaseId/approve")
  async approveFundingIncrease(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("increaseId") increaseId: string, @Body(projectDecisionPipe) body: any) { return { increase: await this.projects.decideFundingIncrease(req.currentUser!, id, "approve", { ...body, increaseId }) }; }

  @Post(":id/funding-increases/:increaseId/reject")
  async rejectFundingIncrease(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("increaseId") increaseId: string, @Body(projectDecisionPipe) body: any) { return { increase: await this.projects.decideFundingIncrease(req.currentUser!, id, "reject", { ...body, increaseId }) }; }

  @Post(":id/liquidation")
  async submitLiquidation(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Body(projectLiquidationPipe) body: any) { return { liquidation: await this.projects.submitLiquidation(req.currentUser!, id, body) }; }

  @Post(":id/liquidation/:liquidationId/approve")
  async approveLiquidation(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("liquidationId") liquidationId: string, @Body(projectDecisionPipe) body: any) { return { liquidation: await this.projects.decideLiquidation(req.currentUser!, id, "approve", { ...body, liquidationId }) }; }

  @Post(":id/liquidation/:liquidationId/reject")
  async rejectLiquidation(@Req() req: RequestWithCurrentUser, @Param("id") id: string, @Param("liquidationId") liquidationId: string, @Body(projectDecisionPipe) body: any) { return { liquidation: await this.projects.decideLiquidation(req.currentUser!, id, "reject", { ...body, liquidationId }) }; }
}
