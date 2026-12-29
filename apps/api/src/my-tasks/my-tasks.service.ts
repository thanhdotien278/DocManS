import { Injectable } from "@nestjs/common";
import { ApprovalRoutingService } from "../approvals/approval-routing.service.js";
import { AcceptanceCouncilService } from "../approved-projects/acceptance-council.service.js";
import { ApprovedProjectsService } from "../approved-projects/approved-projects.service.js";
import { IrbCouncilService } from "../approved-projects/irb-council.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import { DAY_MS, vietnamIsoDate } from "../dashboard/vietnam-time.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { pendingApprovalStages } from "../proposals-shared/approval-routing.js";
import { ProposalReviewAssignmentsService } from "../proposal-evaluations/proposal-review-assignments.service.js";
import { isRelationshipActiveAt } from "../proposals-shared/proposal-participation.js";
import { ResearchProposalsService } from "../research-proposals/research-proposals.service.js";

// Chỉ khai các trường dùng ở đây; các danh sách nguồn trả kiểu lỏng.
type Viewer = { viewerAuthorization?: { allowedActions?: string[] } };
type ProposalRow = Viewer & {
  id: string;
  title: string;
  status: string;
  managementOfficer?: { current?: { officerUserId: string } | null };
  reviewWorkflow?: { councilEstablished: boolean };
};
type ProjectRow = Viewer & {
  id: string;
  title: string;
  status: string;
  officer?: object | null;
  members: { userId: string | null; participationRole: string; status: string; effectiveFrom: string | null; effectiveUntil: string | null }[];
  reports: { id: string; status: string; awaitingAction: string | null; allowedActions: string[]; supersedesReportId: string | null; responseDeadline: string | null; checkpointId: string | null }[];
  requests: { id: string; requestType: string; status: string; decisionNote: string | null; responseDeadline: string | null; allowedActions: string[] }[];
  checkpoints: { id: string; title: string; status: string; dueDate: string | null }[];
  milestones: { id: string; title: string; dueDate: string | null; canUpdateProgress: boolean }[];
};
type AssignmentRow = { id: string; proposalId: string; proposal: { title: string; status: string }; dueDate: string | null; invitationStatus: string; status: string; access: string; scoring: boolean; myReviewStatus: string | null };
type AcceptanceSeatRow = { memberId: string; projectId: string; projectTitle: string; invitationStatus: string };
type IrbSeatRow = AcceptanceSeatRow & { canRespond: boolean; councilStatus: string; councilRole: string; latestConclusionStatus: string | null; reviewsLocked: boolean; myReviewStatus: string | null };
type Task = {
  id: string;
  taskType: string;
  categoryLabel: string;
  title: string;
  recordType: "research_proposal" | "approved_project";
  recordId: string;
  recordTitle: string;
  due?: Date | string | null;
  href: string;
};

const REPORTED = ["submitted", "under_review", "accepted"];
const UNASSIGNED_PROPOSAL = ["submitted", "resubmitted", "under_review", "supplement_requested", "ready_for_approval"];
const REPORT_DUE_WINDOW_DAYS = 14;
// listProjects trả ngày dạng chuỗi ISO, còn isRelationshipActiveAt chỉ nhận Date.
const toDate = (value: string | null) => (value ? new Date(value) : null);

/**
 * "Việc của tôi": tính động, không có bảng tasks. Quyền lấy lại từ các danh sách nghiệp vụ sẵn có
 * (allowedActions / hàng đợi của chính người gọi), không viết luật quyền thứ hai ở đây.
 */
@Injectable()
export class MyTasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly proposals: ResearchProposalsService,
    private readonly projects: ApprovedProjectsService,
    private readonly approvals: ApprovalRoutingService,
    private readonly reviews: ProposalReviewAssignmentsService,
    private readonly acceptanceCouncils: AcceptanceCouncilService,
    private readonly irbCouncils: IrbCouncilService
  ) {}

  async list(actor: SafeUserContext, now = new Date()) {
    // shortcut: tải toàn bộ danh sách người dùng được xem rồi lọc trong bộ nhớ; chuyển sang truy vấn riêng khi trang chậm.
    const tasks = actor.systemRole === "SYSTEM_ADMIN" || actor.systemRole === "STUDENT_USER" ? [] : (await Promise.all([
      this.proposalTasks(actor),
      this.projectTasks(actor, now),
      this.approvalTasks(actor),
      this.invitationTasks(actor)
    ])).flat();

    const today = Date.parse(vietnamIsoDate(now));
    const items = tasks.map(({ due, ...task }) => {
      const dueDate = due ? vietnamIsoDate(new Date(due)) : null;
      const days = dueDate ? Math.round((Date.parse(dueDate) - today) / DAY_MS) : null;
      const isOverdue = days !== null && days < 0;
      return { ...task, dueDate, isOverdue, overdueDays: isOverdue ? -days! : null, remainingDays: isOverdue ? null : days };
    });
    // Quá hạn lâu nhất trước, rồi hạn gần nhất, việc không có hạn sau cùng (ngày ISO so sánh được bằng chuỗi).
    items.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));

    return {
      summary: {
        pending: items.length,
        overdue: items.filter((item) => item.isOverdue).length,
        dueIn7Days: items.filter((item) => item.remainingDays !== null && item.remainingDays <= 7).length,
        updatedAt: now.toISOString()
      },
      items
    };
  }

  private async proposalTasks(actor: SafeUserContext): Promise<Task[]> {
    const rows = (await this.proposals.listProposals(actor)) as ProposalRow[];
    const tasks: Task[] = [];
    const supplements = rows.filter((row) => row.status === "supplement_requested" && row.viewerAuthorization?.allowedActions?.includes("proposal.submit"));
    const deadlines = new Map<string, Date>();
    if (supplements.length) {
      const requests = await this.prisma.proposalSupplementRequest.findMany({ where: { proposalId: { in: supplements.map((row) => row.id) } }, orderBy: { requestedAt: "asc" }, select: { proposalId: true, dueDate: true } });
      for (const request of requests) deadlines.set(request.proposalId, request.dueDate);
    }

    // Hội đồng đang trình ký: việc đang nằm ở người duyệt. Bị trả lại thì hiện lại.
    const isHead = actor.systemRole === "RESEARCH_MANAGEMENT_HEAD" || actor.systemRole === "RESEARCH_BOARD_HEAD";
    const pending = await pendingApprovalStages(this.prisma, "proposal", rows.filter((row) => isHead || row.managementOfficer?.current?.officerUserId === actor.id).map((row) => row.id));

    for (const row of rows) {
      const can = (action: string) => Boolean(row.viewerAuthorization?.allowedActions?.includes(action));
      const add = (taskType: string, categoryLabel: string, title: string, due?: Date) =>
        tasks.push({ id: `${taskType}:${row.id}`, taskType, categoryLabel, title, recordType: "research_proposal", recordId: row.id, recordTitle: row.title, due, href: `/proposals/${row.id}` });
      const officerId = row.managementOfficer?.current?.officerUserId;

      if (can("proposal.submit")) {
        if (row.status === "draft") add("proposal_submit", "Hồ sơ", "Hoàn thiện và nộp hồ sơ");
        if (row.status === "supplement_requested") add("proposal_supplement", "Hồ sơ", "Bổ sung hồ sơ đề xuất", deadlines.get(row.id));
      }
      if (officerId === actor.id) {
        if (can("proposal.completeness.check")) add("proposal_check", "Xét duyệt", "Kiểm tra tính đầy đủ của hồ sơ");
        else if (can("proposal.review.submit-package")) add("proposal_package", "Xét duyệt", "Trình hồ sơ lên cấp phê duyệt");
        else if (can("proposal.review.finalize")) add("proposal_finalize", "Xét duyệt", "Chốt bản tổng hợp đánh giá");
        else if (can("proposal.review.consolidate")) add("proposal_consolidate", "Xét duyệt", "Tổng hợp đánh giá hồ sơ");
      }
      // Ai được phép mời thành viên (cấu hình council_formation) đều thấy; chuyên viên chỉ với hồ sơ mình phụ trách.
      if ((isHead || officerId === actor.id) && can("proposal.review.assign") && !row.reviewWorkflow?.councilEstablished && !pending.get(row.id)?.EVALUATION_COUNCIL) add("proposal_council", "Xét duyệt", "Lập hội đồng đánh giá hồ sơ");
      if (isHead && !officerId && UNASSIGNED_PROPOSAL.includes(row.status) && can("proposal.management-officer.assign")) add("assign_proposal_officer", "Phân công", "Phân công chuyên viên phụ trách hồ sơ");
    }
    return tasks;
  }

  private async projectTasks(actor: SafeUserContext, now: Date): Promise<Task[]> {
    const rows = (await this.projects.listProjects(actor, { skipUnresolved: true })) as ProjectRow[];
    const today = Date.parse(vietnamIsoDate(now));
    const tasks: Task[] = [];

    for (const project of rows) {
      const can = (action: string) => Boolean(project.viewerAuthorization?.allowedActions?.includes(action));
      const add = (taskType: string, categoryLabel: string, title: string, key = project.id, due?: Date | string | null) =>
        tasks.push({ id: `${taskType}:${key}`, taskType, categoryLabel, title, recordType: "approved_project", recordId: project.id, recordTitle: project.title, due, href: `/projects/${project.id}` });
      const isPi = project.members.some((member) => member.userId === actor.id && member.participationRole === "TOPIC_PI" && isRelationshipActiveAt({ status: member.status, effectiveFrom: toDate(member.effectiveFrom), effectiveUntil: toDate(member.effectiveUntil) }, now));
      const executing = project.status === "executing";

      if (project.status === "preparing" && can("project.setup.confirm")) add("project_setup", "Thiết lập", "Thiết lập và xác nhận mốc thực hiện");
      if (!project.officer && ["preparing", "executing"].includes(project.status) && can("project.officer.assign")) add("assign_project_officer", "Phân công", "Phân công chuyên viên phụ trách đề tài");

      for (const report of project.reports) {
        if (report.awaitingAction === "officer" && (report.allowedActions.includes("project.report.review") || report.allowedActions.includes("project.report.accept"))) add("report_review", "Xét duyệt", "Xét báo cáo tiến độ", report.id);
        if (report.awaitingAction === "pi" && isPi && executing) {
          const source = report.status === "draft" ? project.reports.find((item) => item.id === report.supersedesReportId) : report;
          add("report_supplement", "Báo cáo", "Bổ sung báo cáo tiến độ", report.id, source?.responseDeadline);
        }
      }
      for (const request of project.requests) {
        const extension = request.requestType === "extension";
        const actions: string[] = request.allowedActions;
        const name = extension ? "gia hạn" : "điều chỉnh";
        if (actions.some((action) => /\.(review|validate|prepare)$/.test(action))) add(extension ? "extension_validate" : "adjustment_review", "Xét duyệt", `Thẩm định đề nghị ${name}`, request.id);
        // Lưu bản sửa đưa đề nghị về draft; decisionNote phân biệt nó với bản nháp chưa từng nộp.
        const reworking = request.status === "supplement_requested" || (request.status === "draft" && request.decisionNote);
        if (reworking && actions.some((action) => /\.(edit-draft|submit)$/.test(action))) add("request_supplement", "Đề nghị", `Bổ sung đề nghị ${name}`, request.id, request.responseDeadline);
      }
      if (!executing) continue;
      if (isPi) {
        for (const checkpoint of project.checkpoints) {
          if (checkpoint.status === "completed" || !checkpoint.dueDate) continue;
          const taken = project.reports.some((report) => report.checkpointId === checkpoint.id && (REPORTED.includes(report.status) || report.awaitingAction === "pi"));
          if (!taken && Date.parse(vietnamIsoDate(new Date(checkpoint.dueDate))) - today <= REPORT_DUE_WINDOW_DAYS * DAY_MS) add("report_due", "Báo cáo", `Nộp báo cáo đến hạn: ${checkpoint.title}`, checkpoint.id, checkpoint.dueDate);
        }
      }
      for (const milestone of project.milestones) {
        if (milestone.canUpdateProgress) add("milestone_progress", "Tiến độ", `Cập nhật tiến độ cho mốc: ${milestone.title}`, milestone.id, milestone.dueDate);
      }
    }
    return tasks;
  }

  private async approvalTasks(actor: SafeUserContext): Promise<Task[]> {
    const { submissions } = await this.approvals.queue(actor);
    return submissions.map((item) => ({
      id: `approval_decision:${item.id}`,
      taskType: "approval_decision",
      categoryLabel: "Phê duyệt",
      title: item.kindLabel,
      recordType: item.subjectType === "project" ? "approved_project" as const : "research_proposal" as const,
      recordId: item.subjectId,
      recordTitle: item.title,
      href: item.actionHref
    }));
  }

  private async invitationTasks(actor: SafeUserContext): Promise<Task[]> {
    const [assignments, acceptanceSeats, irbSeats] = await Promise.all([
      this.reviews.listMyAssignments(actor) as Promise<AssignmentRow[]>,
      this.acceptanceCouncils.mySeats(actor) as Promise<AcceptanceSeatRow[]>,
      this.irbCouncils.mySeats(actor) as Promise<IrbSeatRow[]>
    ]);
    const tasks: Task[] = [];
    const invite = "/invitation-to-review";
    const add = (taskType: string, title: string, key: string, recordType: Task["recordType"], recordId: string, recordTitle: string, href: string, due?: string | null) =>
      tasks.push({ id: `${taskType}:${key}`, taskType, categoryLabel: "Phản biện", title, recordType, recordId, recordTitle, href, due: due || null });

    for (const item of assignments) {
      if (item.invitationStatus === "invited") add("proposal_review_invite", "Trả lời lời mời đánh giá hồ sơ", item.id, "research_proposal", item.proposalId, item.proposal.title, invite, item.dueDate);
      else if (item.access === "granted" && item.scoring && item.status === "assigned" && item.myReviewStatus !== "submitted" && item.proposal.status === "under_review") add("proposal_review", "Chấm phiếu phản biện", item.id, "research_proposal", item.proposalId, item.proposal.title, `/proposals/${item.proposalId}`, item.dueDate);
    }
    for (const seat of acceptanceSeats) {
      if (seat.invitationStatus === "invited") add("acceptance_council_invite", "Trả lời lời mời hội đồng nghiệm thu", seat.memberId, "approved_project", seat.projectId, seat.projectTitle, invite);
    }
    for (const seat of irbSeats) {
      if (seat.canRespond) add("irb_council_invite", "Trả lời lời mời hội đồng đạo đức", seat.memberId, "approved_project", seat.projectId, seat.projectTitle, invite);
      else if (seat.invitationStatus === "accepted" && seat.councilStatus === "established" && seat.latestConclusionStatus !== "finalized") {
        const href = `/projects/${seat.projectId}/irb-council`;
        if (seat.councilRole === "council_secretary") add("irb_conclusion", "Lập kết luận hội đồng đạo đức", seat.memberId, "approved_project", seat.projectId, seat.projectTitle, href);
        else if (!seat.reviewsLocked && seat.myReviewStatus !== "submitted") add("irb_review", "Gửi nhận xét hội đồng đạo đức", seat.memberId, "approved_project", seat.projectId, seat.projectTitle, href);
      }
    }
    return tasks;
  }
}
