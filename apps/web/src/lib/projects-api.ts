import { apiFetch } from "@/lib/csrf";
import { getApiBaseUrl } from "@/lib/session";
import { isViewerAuthorizationV1, type PermissionActionV1, type ViewerAuthorizationV1 } from "@rtms/permissions";

export type ProjectRecord = {
  id: string; code?: string | null; origin?: "proposal" | "historical_import"; historicalYear?: number | null; importBatchId?: string | null; proposalId: string | null; title: string; status: string; startDate: string | null; endDate: string | null; createdAt?: string | null;
  proposalNatureCode?: string | null; researchFieldCode?: string | null; proposalTypeCode?: string | null;
  scope: Record<string, unknown>; plan: Record<string, unknown> | null;
  progress?: { plannedPercent: number; actualPercent: number; spi: number; health: "on_track" | "at_risk" | "delayed" | "completed"; totalMilestones: number; completedMilestones: number; overdueMilestones: number; maxDaysOverdue: number; lateReports: number } | null;
  fundingSummary?: { approvedBudget: number; totalDisbursed: number; totalSettled: number } | null;
  hostOrganizationUnit?: { name: string }; officer?: { officerUserId: string; displayName?: string | null } | null;
  members: Array<{ id: string; name: string; participationRole: string; status: string; userId?: string }>;
  milestones: Array<{ id: string; title: string; description?: string | null; dueDate: string; isImportant: boolean; status: string; responsibleMemberId?: string | null; progressPercent?: number; canUpdateProgress?: boolean; overdue?: boolean; approaching?: boolean }>;
  checkpoints: Array<{ id: string; title: string; dueDate: string; status: string; milestoneId?: string | null; overdue?: boolean; approaching?: boolean }>;
  reports: Array<{ id: string; revision: number; status: string; checkpointId?: string; reportingPeriodStart?: string; reportingPeriodEnd?: string; progressResults?: string; issuesRecommendations?: string; reviewReason?: string; unresolvedIssues?: string | null; internalNote?: string | null; awaitingAction?: "officer" | "pi" | null; responseOverdue?: boolean; responseDeadline?: string; evidence?: Array<{ id: string; fileRecordId: string; file?: { originalFileName: string } }>; allowedActions: PermissionActionV1[] }>;
  requests: Array<{ id: string; requestType: "adjustment" | "extension"; status: string; revision?: number; requesterId?: string; reason?: string; proposedValues?: Record<string, unknown>; decisionNote?: string; responseDeadline?: string; approval?: { stage: string; stageLabel: string; withdrawNote: string } | null; evidence?: Array<{ id: string; fileRecordId: string; file?: { originalFileName: string } }>; allowedActions: PermissionActionV1[] }>;
  history: Array<{ id: string; action: string; reason?: string; createdAt: string }>;
  ethicsDossier?: { id: string; status: string; version?: number; submittedAt: string | null; supplementDeadline?: string | null } | null;
  irbSummary?: {
    councilId: string;
    roundNumber: number;
    status: string;
    plannedMeetingDate: string | null;
    establishedAt: string | null;
    establishmentDecisionNumber: string | null;
    finalizedConclusion: { revision: number; decision: string; finalizedAt: string | null } | null;
    certificate: { id: string; certificateNumber: string; issuedAt: string | null; validFrom: string | null; validUntil: string | null } | null;
    pendingApproval: { kind: string; stage: string; stageLabel: string } | null;
  } | null;
  irbRejection?: { conclusionId: string; roundNumber: number; dossierVersion: number; reason: string; supplementDeadline: string | null; finalizedAt: string | null } | null;
  acceptanceDossier?: { id: string; status: string; submittedAt: string | null } | null;
  liquidation?: LiquidationView | null;
  overdue: boolean; approaching: boolean; nearestDeadline: string | null; viewerAuthorization: ViewerAuthorizationV1;
};

export type FundingRecord = { entryId: string; version: number; kind: "GRANT" | "DISBURSEMENT" | "SETTLEMENT"; amount: string; recordedOn: string | null; note: string | null; fileRecordIds: string[]; recordedById: string; createdAt: string };
export type FundingView = { restricted: boolean; records: FundingRecord[]; totals: { GRANT: number; DISBURSEMENT: number; SETTLEMENT: number } | null; canWrite: boolean; increases?: FundingIncreaseView };
export type FundingIncreaseView = { items: Array<{ id: string; amount: string; reason: string; status: string; decisionNote: string | null; authorName: string; fileRecordIds: string[]; createdAt: string; decidedAt: string | null }>; canPropose: boolean; signableId: string | null };
export const FUNDING_INCREASE_STATUS_LABELS: Record<string, string> = { SUBMITTED: "Đang trình", RETURNED: "Bị trả lại", REJECTED: "Bị từ chối", SIGNED: "Giám đốc đã ký" };
export type LiquidationView = { current: null | { id: string; status: string; outcome: string; report: string; decisionNote: string | null; decidedAt: string | null; recoveredAmount: string | null; approvedBudget: string | null; totalDisbursed: string | null; totalSettled: string | null; liquidationNumber: string | null; fileRecordIds: string[] }; eligible: boolean; canSign: boolean; canSubmit: boolean; note: string | null };
export const FUNDING_KIND_LABELS: Record<string, string> = { GRANT: "Kinh phí được cấp", DISBURSEMENT: "Giải ngân", SETTLEMENT: "Quyết toán" };
export const LIQUIDATION_STATUS_LABELS: Record<string, string> = { DRAFT: "Bản nháp", SUBMITTED: "Đang trình", SIGNED: "Đã ký", REJECTED: "Bị từ chối" };
export const vnd = (value: number | string) => `${Number(value).toLocaleString("vi-VN")} đ`;

const PROJECT_STATUS_LABELS: Record<string, string> = { preparing: "Chuẩn bị triển khai", executing: "Đang thực hiện", paused: "Tạm dừng", pending_acceptance: "Chờ nghiệm thu", accepted: "Đã nghiệm thu", failed: "Không đạt", closed: "Đóng/lưu trữ" };
const REPORT_STATUS_LABELS: Record<string, string> = { draft: "Bản nháp", submitted: "Đã nộp", under_review: "Đang xem xét", supplement_requested: "Yêu cầu bổ sung", accepted: "Đã chấp nhận", superseded: "Đã có bản sửa" };
const REQUEST_STATUS_LABELS: Record<string, string> = { draft: "Bản nháp", submitted: "Đã nộp", under_staff_review: "Chuyên viên đang xem xét", under_staff_validation: "Chuyên viên đang kiểm tra", ready_for_head_decision: "Đã trình tờ trình, chờ rà soát và ký", supplement_requested: "Yêu cầu bổ sung", approved: "Đã phê duyệt", rejected: "Đã từ chối", withdrawn: "Đã rút" };
const MILESTONE_STATUS_LABELS: Record<string, string> = { open: "Đang mở", completed: "Hoàn thành" };
const ROLE_LABELS: Record<string, string> = { TOPIC_PI: "Chủ nhiệm đề tài", TOPIC_MEMBER: "Thành viên", TOPIC_SECRETARY: "Thư ký" };
const MEMBER_STATUS_LABELS: Record<string, string> = { ACTIVE: "Đang tham gia", ENDED: "Đã kết thúc" };
const HISTORY_ACTION_LABELS: Record<string, string> = {
  "project.funding.record": "Ghi số liệu kinh phí", "project.funding-increase.submit": "Lập đề nghị nâng kinh phí", "project.funding-increase.return": "Trả lại đề nghị nâng kinh phí", "project.funding-increase.approve": "Ký đề nghị nâng kinh phí", "project.funding-increase.reject": "Từ chối đề nghị nâng kinh phí", "project.liquidation.submit": "Trình biên bản thanh lý", "project.liquidation.approve": "Ký biên bản thanh lý", "project.liquidation.reject": "Từ chối biên bản thanh lý",
  "project.created": "Tạo đề tài", "project.milestone.progress": "Cập nhật tiến độ mốc", "project.historical.imported": "Nhập đề tài các năm trước", "project.historical-archive.upload": "Tải hồ sơ lưu trữ đề tài năm trước", "project.historical-archive.metadata": "Cập nhật mô tả hồ sơ lưu trữ đề tài năm trước", "project.historical-archive.delete": "Xoá hồ sơ lưu trữ đề tài năm trước", "project.officer.assign": "Phân công chuyên viên", "project.officer.revoke": "Thu hồi phân công chuyên viên",
  "project.setup.configure": "Thiết lập mốc", "project.setup.confirm": "Xác nhận bắt đầu thực hiện", "project.plan.maintain": "Cập nhật mốc thường",
  "project.report.draft": "Tạo bản nháp báo cáo", "project.report.edit-draft": "Cập nhật báo cáo", "project.report.submit": "Nộp báo cáo",
  "project.report.review": "Bắt đầu xem xét báo cáo", "project.report.request-supplement": "Yêu cầu bổ sung báo cáo", "project.report.accept": "Chấp nhận báo cáo",
  "ethics-dossier.create": "Tạo hồ sơ đạo đức", "ethics-dossier.submit": "Nộp hồ sơ đạo đức", "ethics-dossier.request-supplement": "Yêu cầu bổ sung hồ sơ đạo đức",
  "acceptance-dossier.create": "Tạo hồ sơ nghiệm thu", "acceptance-dossier.submit": "Nộp hồ sơ nghiệm thu", "acceptance-dossier.request-supplement": "Yêu cầu bổ sung hồ sơ nghiệm thu",
  "acceptance-dossier.file.upload": "Tải tệp hồ sơ nghiệm thu", "acceptance-dossier.file.metadata": "Cập nhật tệp hồ sơ nghiệm thu", "acceptance-dossier.file.delete": "Xóa tệp hồ sơ nghiệm thu",
  "project.acceptance.submit": "Chuyển sang chờ nghiệm thu", "project.acceptance.request-supplement": "Trả về thực hiện để bổ sung hồ sơ nghiệm thu",
  "acceptance-council.invite": "Mời thành viên hội đồng nghiệm thu", "acceptance-council.revoke": "Thu hồi lời mời hội đồng nghiệm thu",
  "acceptance-council.accept": "Nhận lời hội đồng nghiệm thu", "acceptance-council.decline": "Từ chối lời mời hội đồng nghiệm thu",
  "acceptance-council.submit": "Trình thành lập hội đồng nghiệm thu", "acceptance-council.reject": "Không phê duyệt hội đồng nghiệm thu",
  "acceptance-council.establish": "Thành lập hội đồng nghiệm thu", "project.acceptance.result": "Ghi kết quả nghiệm thu",
  "irb-council.draft": "Lưu bản nháp hội đồng đạo đức (IRB)", "irb-council.invite": "Mời thành viên hội đồng đạo đức (IRB)",
  "irb-council.revoke": "Thu hồi lời mời hội đồng đạo đức (IRB)", "irb-council.accept": "Nhận lời tham gia hội đồng đạo đức (IRB)",
  "irb-council.decline": "Từ chối lời mời hội đồng đạo đức (IRB)", "irb-council.submit": "Trình thành lập hội đồng đạo đức (IRB)",
  "irb-council.return": "Trả lại tờ trình thành lập hội đồng IRB", "irb-council.reject": "Từ chối tờ trình thành lập hội đồng IRB",
  "irb-council.establish": "Thành lập hội đồng đạo đức (IRB)", "irb-council.review.submit": "Gửi nhận xét hội đồng đạo đức (IRB)",
  "irb-council.conclude": "Chốt kết luận hội đồng đạo đức (IRB)",
  "irb-certificate.submit": "Trình cấp Giấy chứng nhận đạo đức (IRB)",
  "irb-certificate.return": "Trả lại tờ trình Giấy chứng nhận IRB",
  "irb-certificate.issue": "Cấp Giấy chứng nhận đạo đức (IRB)"
};
const REQUEST_ACTION_LABELS: Record<string, string> = { create: "Tạo yêu cầu", "edit-draft": "Cập nhật yêu cầu", submit: "Nộp yêu cầu", review: "Bắt đầu xem xét yêu cầu", validate: "Kiểm tra hành chính", prepare: "Lập tờ trình", "request-supplement": "Yêu cầu bổ sung", approve: "Phê duyệt", reject: "Từ chối", withdraw: "Rút yêu cầu" };
export const projectStatusLabel = (value: string) => PROJECT_STATUS_LABELS[value] ?? value;
export const reportStatusLabel = (value: string) => REPORT_STATUS_LABELS[value] ?? value;
export const requestStatusLabel = (value: string) => REQUEST_STATUS_LABELS[value] ?? value;
export const milestoneStatusLabel = (value: string) => MILESTONE_STATUS_LABELS[value] ?? value;
export const participationRoleLabel = (value: string) => ROLE_LABELS[value] ?? value;
export const memberStatusLabel = (value: string) => MEMBER_STATUS_LABELS[value] ?? value;
export function historyActionLabel(value: string) {
  const request = /^project\.(adjustment|extension)\.(.+)$/.exec(value);
  if (request) return `${REQUEST_ACTION_LABELS[request[2]] ?? request[2]} ${request[1] === "extension" ? "gia hạn" : "điều chỉnh"}`;
  return HISTORY_ACTION_LABELS[value] ?? value;
}

export function projectCapability(project: ProjectRecord) {
  const value = project.viewerAuthorization;
  return isViewerAuthorizationV1(value) && value.contextVersion.domain === "approved-project" && value.contextVersion.recordId === project.id ? value : null;
}

export function canProject(project: ProjectRecord, action: PermissionActionV1) { return !!projectCapability(project)?.allowedActions.includes(action); }
export function canItem(item: { allowedActions?: PermissionActionV1[] }, action: PermissionActionV1) { return !!item.allowedActions?.includes(action); }
export function projectDenial(project: ProjectRecord, action: PermissionActionV1) { return projectCapability(project)?.blockedActions.find((item) => item.action === action)?.reason ?? "Quyền thao tác chưa được xác minh. Vui lòng tải lại."; }

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(`${getApiBaseUrl()}${path}`, { ...init, credentials: "include", headers: { "Content-Type": "application/json", ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(typeof body.message === "string" ? body.message : "Không thể xử lý thao tác đề tài."), { code: body.code as string | undefined, status: response.status, body });
  return body as T;
}

export type ProjectListFilters = { overdue?: boolean; approaching?: boolean; origin?: "proposal" | "historical_import"; year?: number };

export async function listProjectsWithMeta(filters?: ProjectListFilters) {
  const query = new URLSearchParams();
  if (filters?.overdue !== undefined) query.set("overdue", String(filters.overdue));
  if (filters?.approaching !== undefined) query.set("approaching", String(filters.approaching));
  if (filters?.origin) query.set("origin", filters.origin);
  if (filters?.year !== undefined) query.set("year", String(filters.year));
  const result = await json<{ projects: ProjectRecord[]; canImportHistorical?: boolean }>(`/projects${query.size ? `?${query}` : ""}`);
  return { projects: result.projects, canImportHistorical: Boolean(result.canImportHistorical) };
}

export async function listProjects(filters?: ProjectListFilters) {
  return (await listProjectsWithMeta(filters)).projects;
}

export async function getProject(id: string) { return (await json<{ project: ProjectRecord }>(`/projects/${id}`)).project; }
export async function createProject(proposalId: string, contextVersion: unknown) { return json<{ project: { id: string } }>("/projects", { method: "POST", body: JSON.stringify({ proposalId, contextVersion }) }); }
export async function projectOfficerCandidates(id: string) { return (await json<{ users: Array<{ id: string; displayName: string; username: string }> }>(`/projects/${id}/officer-candidates`)).users; }
export async function projectAction(id: string, path: string, body: Record<string, unknown>, method = "POST") { return json<Record<string, unknown>>(`/projects/${id}/${path}`, { method, body: JSON.stringify(body) }); }

export async function uploadProjectFile(project: ProjectRecord, file: File, purpose = "PROJECT_EVIDENCE", description?: string) {
  const capability = projectCapability(project);
  if (!capability) throw new Error("Ngữ cảnh quyền không hợp lệ. Vui lòng tải lại.");
  const form = new FormData();
  form.set("file", file);
  form.set("relatedEntityType", "approved_project");
  form.set("relatedEntityId", project.id);
  form.set("filePurpose", purpose);
  if (description?.trim()) form.set("description", description.trim());
  form.set("contextVersion", JSON.stringify(capability.contextVersion));
  const response = await apiFetch(`${getApiBaseUrl()}/files`, { method: "POST", credentials: "include", body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.file?.id) throw new Error(typeof body.message === "string" ? body.message : "Không thể tải minh chứng.");
  return body.file as { id: string; fileName: string };
}

export async function updateProjectFile(project: ProjectRecord, fileId: string, description: string | null) {
  const capability = projectCapability(project);
  if (!capability) throw new Error("Ngữ cảnh quyền không hợp lệ. Vui lòng tải lại.");
  const response = await apiFetch(`${getApiBaseUrl()}/files/${encodeURIComponent(fileId)}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ description: description?.trim() ? description.trim() : null, contextVersion: capability.contextVersion })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.message === "string" ? body.message : "Không thể cập nhật mô tả tệp.");
  return body;
}

export async function deleteProjectFile(project: ProjectRecord, fileId: string) {
  const capability = projectCapability(project);
  if (!capability) throw new Error("Ngữ cảnh quyền không hợp lệ. Vui lòng tải lại.");
  const response = await apiFetch(`${getApiBaseUrl()}/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contextVersion: capability.contextVersion })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.message === "string" ? body.message : "Không thể xoá tệp.");
  return body;
}

export async function getProjectFunding(id: string) { return (await json<{ funding: FundingView }>(`/projects/${id}/funding`)).funding; }

export function projectFileUrl(fileId: string) { return `${getApiBaseUrl()}/files/${fileId}/download`; }
export async function listProjectFiles(id: string) { return (await json<{ files: Array<{ id: string; fileName: string; description?: string | null; uploadedById: string; uploadedByName?: string | null; filePurpose: string; sizeBytes?: number; createdAt?: string; canEdit?: boolean; canDelete?: boolean }> }>(`/files?relatedEntityType=approved_project&relatedEntityId=${encodeURIComponent(id)}`)).files; }

export type HistoricalImportMeta = {
  canImport: boolean;
  currentYear: number;
  minYear: number;
  allowedStatuses: Array<{ value: string; label: string }>;
  organizationUnits: Array<{ id: string; code: string; name: string }>;
  catalogs: {
    proposalTypes: Array<{ code: string; name: string }>;
    researchFields: Array<{ code: string; name: string }>;
    proposalNatures: Array<{ code: string; name: string }>;
  };
  recentProjects: Array<{
    id: string;
    code: string | null;
    title: string;
    status: string;
    historicalYear: number | null;
    importBatchId: string | null;
    createdAt: string | null;
    hostOrganizationUnit?: { id: string; code: string; name: string } | null;
  }>;
};

export type HistoricalExcelPreviewResponse = {
  fileName: string;
  totalRows: number;
  validCount: number;
  errorCount: number;
  rows: Array<{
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
  }>;
};

export type HistoricalExcelCommitResponse = {
  importBatchId: string;
  fileName: string;
  mode: "all_or_nothing" | "skip_errors";
  importedCount: number;
  skippedCount: number;
  projects: Array<{ id: string; code: string | null; title: string; status: string; historicalYear: number | null; hostOrganizationUnitName: string }>;
  errors: HistoricalExcelPreviewResponse["rows"];
};

export async function getHistoricalImportMeta() { return json<HistoricalImportMeta>("/projects/historical/meta"); }
export async function searchHistoricalResearchers(q: string) { return (await json<{ users: Array<{ id: string; username: string; displayName: string; unit: string | null }> }>(`/projects/historical/researchers?q=${encodeURIComponent(q)}`)).users; }
export async function createHistoricalProject(payload: Record<string, unknown>) { return json<{ project: { id: string; code: string | null; title: string; status: string; historicalYear: number | null } }>("/projects/historical", { method: "POST", body: JSON.stringify(payload) }); }
export function historicalExcelTemplateUrl() { return `${getApiBaseUrl()}/projects/historical/template`; }

export async function previewHistoricalExcel(file: File) {
  const form = new FormData();
  form.set("file", file);
  const response = await apiFetch(`${getApiBaseUrl()}/projects/historical/excel/preview`, { method: "POST", credentials: "include", body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.message === "string" ? body.message : "Không thể kiểm tra tệp Excel.");
  return body as HistoricalExcelPreviewResponse;
}

export async function commitHistoricalExcel(file: File, mode: "all_or_nothing" | "skip_errors") {
  const form = new FormData();
  form.set("file", file);
  form.set("mode", mode);
  const response = await apiFetch(`${getApiBaseUrl()}/projects/historical/excel/commit`, { method: "POST", credentials: "include", body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(typeof body.message === "string" ? body.message : "Không thể nhập danh sách đề tài."), { code: body.code, body });
  return body as HistoricalExcelCommitResponse;
}

export type EthicsSections = {
  subjects: { types: string[]; sampleSize: number | null; description: string };
  methods: string; riskBenefit: string; consent: { mode: "required" | "waived"; text: string }; dataProtection: string; commitment: boolean;
};
export type EthicsSectionKey = keyof EthicsSections;
export type EthicsFile = { id: string; filePurpose: string; fileName: string; uploadedById: string; createdAt: string; pinned?: boolean; canDelete: boolean };
export type EthicsSupplementRequestItem = {
  id: string; version: number; source: string; conclusionId: string | null; reason: string; deadline: string;
  requestedBy: { id: string; displayName: string } | null; resolvedAt: string | null; resolvedVersion: number | null; createdAt: string;
};
export type EthicsSubmissionItem = {
  id: string; version: number; actorId: string; actorName?: string | null; submittedAt: string;
  snapshot: { sections?: EthicsSections; files?: Array<{ id: string; filePurpose: string; fileName?: string }> };
};
export type EthicsDossierView = {
  contextVersion: unknown; readsProject?: boolean; canViewIrbCouncil?: boolean; allowedActions: string[]; blockedActions: Array<{ action: string; code?: string; reason: string }>;
  dossier: null | {
    id: string; projectId: string; status: string; version: number; sections: EthicsSections; readOnly: boolean;
    applicant: { id: string; displayName: string } | null; hostOrganizationUnit: { name: string } | null;
    createdAt: string; submittedAt: string | null; submittedBy: { id: string; displayName: string } | null;
    supplementDeadline?: string | null;
    activeSupplementRequest?: EthicsSupplementRequestItem | null;
    supplementRequests?: EthicsSupplementRequestItem[];
    readiness: { ready: boolean; missingSections: string[]; missingFiles: string[] };
    files: EthicsFile[];
    submissions: EthicsSubmissionItem[];
  };
};
export const ETHICS_SECTION_LABELS: Record<string, string> = { subjects: "1. Đối tượng nghiên cứu", methods: "2. Phương pháp và can thiệp", riskBenefit: "3. Đánh giá nguy cơ – lợi ích", consent: "4. Quy trình chấp thuận tham gia", dataProtection: "5. Bảo mật và lưu trữ dữ liệu", commitment: "6. Cam kết tuân thủ đạo đức của chủ nhiệm" };
export const ETHICS_FILE_LABELS: Record<string, string> = { ETHICS_APPLICATION: "Đơn đề nghị xét duyệt đạo đức", ETHICS_PROTOCOL: "Đề cương nghiên cứu", ETHICS_CONSENT: "Bản cung cấp thông tin và phiếu chấp thuận", ETHICS_DATA_TOOL: "Công cụ thu thập số liệu", ETHICS_OTHER: "Tài liệu khác" };
export const ETHICS_SUBJECT_LABELS: Record<string, string> = { human: "Người", animal: "Động vật", biospecimen: "Mẫu sinh phẩm", secondary_data: "Dữ liệu thứ cấp" };
export const ethicsDossierStatusLabel = (value: string) => value === "submitted" ? "Đã nộp" : value === "supplement_requested" ? "Cần bổ sung" : value === "draft" ? "Nháp" : value;
export function tomorrowVietnamIsoDate(at = new Date()): string {
  const vnToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(at);
  const next = new Date(`${vnToday}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}
type DossierActions = Pick<EthicsDossierView, "allowedActions" | "blockedActions">;
export const ethicsCan = (view: DossierActions, action: string) => view.allowedActions.includes(action);
export const ethicsDenial = (view: DossierActions, action: string) => view.blockedActions.find((item) => item.action === action)?.reason ?? "Quyền thao tác chưa được xác minh. Vui lòng tải lại.";

const ethicsPath = (projectId: string) => `/projects/${projectId}/ethics-dossier`;
export async function getEthicsDossier(projectId: string) { return (await json<{ ethicsDossier: EthicsDossierView }>(ethicsPath(projectId))).ethicsDossier; }
export async function createEthicsDossier(projectId: string, contextVersion: unknown) { return (await json<{ ethicsDossier: EthicsDossierView }>(ethicsPath(projectId), { method: "POST", body: JSON.stringify({ contextVersion }) })).ethicsDossier; }
export async function saveEthicsSection<K extends EthicsSectionKey>(projectId: string, section: K, value: EthicsSections[K], contextVersion: unknown) { return (await json<{ ethicsDossier: EthicsDossierView }>(ethicsPath(projectId), { method: "PATCH", body: JSON.stringify({ section, value, contextVersion }) })).ethicsDossier; }
export async function submitEthicsDossier(projectId: string, contextVersion: unknown) { return (await json<{ ethicsDossier: EthicsDossierView }>(`${ethicsPath(projectId)}/submit`, { method: "POST", body: JSON.stringify({ contextVersion }) })).ethicsDossier; }
export async function requestEthicsSupplement(projectId: string, reason: string, deadline: string, contextVersion: unknown) { return (await json<{ ethicsDossier: EthicsDossierView }>(`${ethicsPath(projectId)}/supplement`, { method: "POST", body: JSON.stringify({ reason, deadline, contextVersion }) })).ethicsDossier; }
export async function uploadEthicsFile(dossierId: string, file: File, purpose: string, contextVersion: unknown, relatedEntityType = "ethics_dossier") {
  const form = new FormData();
  form.set("file", file);
  form.set("relatedEntityType", relatedEntityType);
  form.set("relatedEntityId", dossierId);
  form.set("filePurpose", purpose);
  form.set("contextVersion", JSON.stringify(contextVersion));
  const response = await apiFetch(`${getApiBaseUrl()}/files`, { method: "POST", credentials: "include", body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.file?.id) throw Object.assign(new Error(typeof body.message === "string" ? body.message : "Không thể tải tệp hồ sơ."), { code: body.code as string | undefined, status: response.status, body });
  return body.file as { id: string; fileName: string };
}
export async function deleteEthicsFile(fileId: string, contextVersion: unknown) { await json(`/files/${fileId}`, { method: "DELETE", body: JSON.stringify({ contextVersion }) }); }

export type AcceptanceProduct = { name: string; type: string; description: string };
export type AcceptanceSections = { results: string; products: AcceptanceProduct[]; summary: string; milestoneNotes: Record<string, string> };
export type AcceptanceSectionKey = keyof AcceptanceSections;
export type AcceptanceMissing = { missingSections: string[]; missingMilestoneNotes: string[]; missingFiles: string[]; openRequests: string[]; pendingReports: string[] };
export type AcceptanceDossierView = {
  contextVersion: unknown; projectStatus: string; irbRejection?: ProjectRecord["irbRejection"]; allowedActions: string[]; blockedActions: Array<{ action: string; code?: string; reason: string }>;
  dossier: null | {
    id: string; projectId: string; status: string; version: number; sections: AcceptanceSections; readOnly: boolean;
    createdAt: string; submittedAt: string | null; submittedBy: { id: string; displayName: string } | null;
    supplementRequest: null | { reason: string; responseDeadline: string | null; requestedBy: { id: string; displayName: string } | null; requestedAt: string };
    milestones: Array<{ milestoneId: string; title: string; dueDate: string | null; status: string; note: string | null }>;
    readiness: AcceptanceMissing & { ready: boolean };
    files: Array<{ id: string; filePurpose: string; fileName: string; uploadedById: string; createdAt: string; canDelete: boolean }>;
    submissions: Array<{ id: string; version: number; actorId: string; submittedAt: string; snapshot: { files?: Array<{ id: string; filePurpose: string }> } }>;
  };
};
export const ACCEPTANCE_SECTION_LABELS: Record<string, string> = { results: "1. Kết quả đạt được so với mục tiêu", products: "2. Danh sách sản phẩm", summary: "3. Tóm tắt báo cáo tổng kết", milestoneNotes: "4. Giải trình mốc chưa hoàn thành" };
export const ACCEPTANCE_MINUTES = "ACCEPTANCE_MINUTES";
export const ACCEPTANCE_FILE_LABELS: Record<string, string> = { ACCEPTANCE_FINAL_REPORT: "Báo cáo tổng kết", ACCEPTANCE_PRODUCT_EVIDENCE: "Minh chứng sản phẩm", ACCEPTANCE_OTHER: "Tài liệu khác", ACCEPTANCE_CONTRIBUTION: "Tệp đóng góp của thành viên", [ACCEPTANCE_MINUTES]: "Biên bản họp hội đồng" };
export const acceptanceDossierStatusLabel = (value: string) => value === "supplement_requested" ? "Cần bổ sung" : ethicsDossierStatusLabel(value);

const acceptancePath = (projectId: string) => `/projects/${projectId}/acceptance-dossier`;
type AcceptanceBody = { acceptanceDossier: AcceptanceDossierView };
export async function getAcceptanceDossier(projectId: string) { return (await json<AcceptanceBody>(acceptancePath(projectId))).acceptanceDossier; }
export async function createAcceptanceDossier(projectId: string, contextVersion: unknown) { return (await json<AcceptanceBody>(acceptancePath(projectId), { method: "POST", body: JSON.stringify({ contextVersion }) })).acceptanceDossier; }
export async function saveAcceptanceSection<K extends AcceptanceSectionKey>(projectId: string, section: K, value: AcceptanceSections[K], contextVersion: unknown) { return (await json<AcceptanceBody>(acceptancePath(projectId), { method: "PATCH", body: JSON.stringify({ section, value, contextVersion }) })).acceptanceDossier; }
export async function submitAcceptanceDossier(projectId: string, contextVersion: unknown) { return (await json<AcceptanceBody>(`${acceptancePath(projectId)}/submit`, { method: "POST", body: JSON.stringify({ contextVersion }) })).acceptanceDossier; }
export async function requestAcceptanceSupplement(projectId: string, reason: string, responseDeadline: string, contextVersion: unknown) { return (await json<AcceptanceBody>(`${acceptancePath(projectId)}/supplement`, { method: "POST", body: JSON.stringify({ reason, responseDeadline, contextVersion }) })).acceptanceDossier; }
export const uploadAcceptanceFile =(dossierId: string, file: File, purpose: string, contextVersion: unknown) => uploadEthicsFile(dossierId, file, purpose, contextVersion, "acceptance_dossier");

export type AcceptanceCouncilRole = "council_chair" | "council_secretary" | "committee_member";
export type AcceptanceCouncilMember = {
  id: string; userId: string; displayName: string; username: string; unit: string; councilRole: AcceptanceCouncilRole; councilRoleLabel: string;
  invitationStatus: "invited" | "accepted" | "declined" | "revoked"; declineReason: string | null; revokeReason: string | null;
  invitedAt: string; respondedAt: string | null; revokedAt: string | null; councilEstablishedAt: string | null;
  militaryRank?: string | null; academicTitle?: string | null; position?: string | null; profileType?: string | null; externalAffiliation?: string | null;
};
export type AcceptanceCouncilView = {
  contextVersion: unknown; projectTitle: string; projectCode?: string | null; piName?: string | null; hostOrganizationUnitName?: string | null;
  proposalTypeCode?: string | null; startDate?: string | null; endDate?: string | null;
  projectStatus: string; readsProject: boolean; readsApproval: boolean; dossierId: string | null;
  config: { memberCount: number; structure: Record<AcceptanceCouncilRole, number> };
  establishedAt: string | null; decisionNumber?: string | null; decidedAt?: string | null; decidedByName?: string | null; decidedByRole?: string | null;
  products?: Array<{ name?: string; type?: string; description?: string }> | null;
  blockers: string[]; members: AcceptanceCouncilMember[];
  approval: null | { id: string; stage: string; stageLabel: string; status: string; statusLabel: string; lastNote: string | null };
  result: null | { outcome: string; comment: string | null; minutesFileId: string | null; recordedAt: string };
  allowedActions: string[]; blockedActions: Array<{ action: string; code?: string; reason: string }>;
};
export type AcceptanceCouncilSeat = { memberId: string; projectId: string; projectTitle: string; projectStatus: string; councilRole: AcceptanceCouncilRole; councilRoleLabel: string; invitationStatus: "invited" | "accepted"; invitedAt: string; establishedAt: string | null };
export const ACCEPTANCE_COUNCIL_ROLES: AcceptanceCouncilRole[] = ["council_chair", "council_secretary", "committee_member"];
export const ACCEPTANCE_COUNCIL_ROLE_LABELS: Record<AcceptanceCouncilRole, string> = { council_chair: "Chủ tịch", council_secretary: "Thư ký", committee_member: "Ủy viên" };
export const INVITATION_STATUS_LABELS: Record<string, string> = { invited: "Chờ phản hồi", accepted: "Đã nhận lời", declined: "Đã từ chối", revoked: "Đã thu hồi" };
export const ACCEPTANCE_RESULT_LABELS: Record<string, string> = { accepted: "Đạt", failed: "Không đạt" };

const councilPath = (projectId: string) => `/projects/${projectId}/acceptance-council`;
type CouncilBody = { acceptanceCouncil: AcceptanceCouncilView };
const post = (path: string, body: Record<string, unknown>) => json<CouncilBody>(path, { method: "POST", body: JSON.stringify(body) });
export async function getAcceptanceCouncil(projectId: string) { return (await json<CouncilBody>(councilPath(projectId))).acceptanceCouncil; }
export async function listMyAcceptanceSeats() { return (await json<{ seats: AcceptanceCouncilSeat[] }>("/projects/acceptance-council/my-seats")).seats; }
export async function acceptanceCouncilCandidates(projectId: string, query: string) { return (await json<{ users: Array<{ id: string; displayName: string; username: string; unit: string | null }> }>(`${councilPath(projectId)}/candidates?q=${encodeURIComponent(query)}`)).users; }
export async function inviteAcceptanceMember(projectId: string, userId: string, councilRole: AcceptanceCouncilRole, contextVersion: unknown) { return (await post(`${councilPath(projectId)}/members`, { userId, councilRole, contextVersion })).acceptanceCouncil; }
export async function revokeAcceptanceMember(projectId: string, memberId: string, reason: string, contextVersion: unknown) { return (await post(`${councilPath(projectId)}/members/${memberId}/revoke`, { reason, contextVersion })).acceptanceCouncil; }
export async function respondAcceptanceInvitation(projectId: string, memberId: string, decision: "accept" | "decline", reason?: string) { return (await post(`${councilPath(projectId)}/members/${memberId}/respond`, { decision, reason })).acceptanceCouncil; }
export async function submitAcceptanceCouncil(projectId: string, note: string, contextVersion: unknown) { return (await post(`${councilPath(projectId)}/submit`, { note: note || undefined, contextVersion })).acceptanceCouncil; }
export async function decideAcceptanceCouncil(projectId: string, decision: "approve" | "reject", reason: string, contextVersion: unknown, decisionNumber?: string) { return (await post(`${councilPath(projectId)}/${decision}`, { reason: reason || undefined, decisionNumber: decisionNumber?.trim() || undefined, contextVersion })).acceptanceCouncil; }
export async function recordAcceptanceResult(projectId: string, outcome: "accepted" | "failed", comment: string, contextVersion: unknown) { return (await post(`${councilPath(projectId)}/result`, { outcome, comment, contextVersion })).acceptanceCouncil; }
