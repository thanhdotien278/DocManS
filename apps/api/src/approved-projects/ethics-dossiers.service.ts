import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { AuditLogService } from "../auth/audit-log.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import { notifyUsers } from "../notifications/notification-events.js";
import { readTransactionClockV1 } from "../permissions/authorization-v1.service.js";
import { recordParticipantWaiver } from "../proposal-evaluations/proposal-evaluation-support.js";
import { isRelationshipActiveAt } from "../proposals-shared/proposal-participation.js";
import { ETHICS_DOSSIER_ENTITY_TYPE } from "../modules/files/files.dto.js";
import { ApprovedProjectsService } from "./approved-projects.service.js";
import { projectContextVersion } from "./project-capability-v1.js";

type PrismaClientLike = Prisma.TransactionClient | PrismaService;
type CapabilityBlockedAction = { action: string; code: string; reason: string };
type CapabilityView = { allowedActions?: string[]; blockedActions?: CapabilityBlockedAction[]; viewerRelationships?: Array<{ type: string }> };
type EthicsSectionsShape = {
  subjects?: { types?: unknown[]; description?: unknown };
  methods?: unknown;
  riskBenefit?: unknown;
  consent?: { mode?: unknown; text?: unknown };
  dataProtection?: unknown;
  commitment?: unknown;
};
type EthicsProjectMember = {
  userId?: string | null;
  participationRole?: string | null;
  status?: string | null;
  effectiveFrom?: Date | null;
  effectiveUntil?: Date | null;
};
type EthicsProjectRecord = {
  id?: string;
  title?: string;
  proposalId?: string;
  hostOrganizationUnitId?: string;
  sourceSubmissionEventId?: string | null;
  sourceDecisionId?: string | null;
  ethicsDossier?: unknown;
  members?: EthicsProjectMember[];
};

function asPlainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export const ETHICS_DOSSIER_DRAFT = "draft";
export const ETHICS_DOSSIER_SUBMITTED = "submitted";
export const ETHICS_DOSSIER_SUPPLEMENT = "supplement_requested";
export const ETHICS_EDITABLE_STATUSES = [ETHICS_DOSSIER_DRAFT, ETHICS_DOSSIER_SUPPLEMENT];
// D-042: tệp bắt buộc; ETHICS_CONSENT được miễn khi mục 4 chọn miễn chấp thuận; ETHICS_OTHER không bắt buộc.
export const ETHICS_REQUIRED_FILES = ["ETHICS_APPLICATION", "ETHICS_PROTOCOL", "ETHICS_DATA_TOOL", "ETHICS_CONSENT"];
export const ETHICS_FILE_PURPOSES = [...ETHICS_REQUIRED_FILES, "ETHICS_OTHER"];
export const ETHICS_SUBJECT_TYPES = ["human", "animal", "biospecimen", "secondary_data"];
export const ETHICS_SECTIONS = ["subjects", "methods", "riskBenefit", "consent", "dataProtection", "commitment"] as const;
type EthicsSection = (typeof ETHICS_SECTIONS)[number];
const TEXT_MAX = 20000;

const EMPTY_SECTIONS = { subjects: { types: [], sampleSize: null, description: "" }, methods: "", riskBenefit: "", consent: { mode: "required", text: "" }, dataProtection: "", commitment: false };

/** Lỗi theo capability: action không liên quan → 403, đúng người nhưng sai trạng thái → 400 (ma trận Story 10.3). */
export function ethicsCapabilityError(capability: CapabilityView, action: string) {
  const blocked = (capability.blockedActions ?? []).find((item) => item.action === action);
  if (!blocked) return null;
  return blocked.code === "WORKFLOW_STATE_DENIED" ? new BadRequestException({ code: blocked.code, message: blocked.reason }) : new ForbiddenException({ code: blocked.code, message: blocked.reason });
}

export function isPiViewer(capability: CapabilityView) { return (capability.viewerRelationships ?? []).some((item) => item.type === "TOPIC_PI"); }
/** Mọi thay đổi hồ sơ đổi context đề tài, để client cũ không ghi đè hoặc nộp nội dung đã đổi. */
export async function bumpEthicsProjectContext(tx: PrismaClientLike, projectId: string, now: Date) {
  await tx.approvedProject.update({ where: { id: projectId }, data: { aggregateVersion: { increment: 1 }, authorizationContextUpdatedAt: now } });
}

/** D-042: người không phải PI sửa mục 1–5 hoặc tệp thì cam kết của PI hết hiệu lực. */
export async function resetEthicsCommitment(tx: PrismaClientLike, dossierId: string) {
  const dossier = await tx.ethicsDossier.findUnique({ where: { id: dossierId }, select: { sections: true } });
  const current = asPlainObject(dossier?.sections);
  if (current.commitment) {
    await tx.ethicsDossier.update({
      where: { id: dossierId },
      data: { sections: { ...current, commitment: false } as Prisma.InputJsonObject }
    });
  }
}

export function vietnamIsoDate(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(at);
}

/** Với mốc ngày YYYY-MM-DD (00:00Z), so theo ngày hiện tại ở Asia/Ho_Chi_Minh để tránh lệch múi giờ 00:00–06:59. */
export function isSupplementDeadlineInFuture(deadline: Date, now: Date): boolean {
  const isUtcMidnight =
    deadline.getUTCHours() === 0 &&
    deadline.getUTCMinutes() === 0 &&
    deadline.getUTCSeconds() === 0 &&
    deadline.getUTCMilliseconds() === 0;
  return isUtcMidnight ? deadline.toISOString().slice(0, 10) > vietnamIsoDate(now) : deadline.getTime() > now.getTime();
}

export function isOfficerViewer(capability: CapabilityView) { return (capability.viewerRelationships ?? []).some((item) => item.type === "PROJECT_MANAGEMENT_OFFICER"); }

function text(value: unknown, field: string) {
  if (typeof value !== "string" || value.length > TEXT_MAX) throw new BadRequestException({ code: "SECTION_INVALID", message: `${field} không hợp lệ.` });
  return value;
}

function exactKeys(value: unknown, keys: string[], field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) throw new BadRequestException({ code: "SECTION_INVALID", message: `${field} không hợp lệ.` });
  return value as Record<string, unknown>;
}

export function readEthicsSection(section: unknown, value: unknown): { section: EthicsSection; value: unknown } {
  if (!ETHICS_SECTIONS.includes(section as EthicsSection)) throw new BadRequestException({ code: "SECTION_INVALID", message: "Mục hồ sơ không hợp lệ." });
  const key = section as EthicsSection;
  if (key === "commitment") {
    if (typeof value !== "boolean") throw new BadRequestException({ code: "SECTION_INVALID", message: "Cam kết không hợp lệ." });
    return { section: key, value };
  }
  if (key === "subjects") {
    const input = exactKeys(value, ["types", "sampleSize", "description"], "Đối tượng nghiên cứu");
    const types = input.types ?? [];
    if (!Array.isArray(types) || types.some((item) => typeof item !== "string" || !ETHICS_SUBJECT_TYPES.includes(item)) || new Set(types).size !== types.length) throw new BadRequestException({ code: "SECTION_INVALID", message: "Loại đối tượng nghiên cứu không hợp lệ." });
    const sampleSize = input.sampleSize ?? null;
    if (sampleSize !== null && (typeof sampleSize !== "number" || !Number.isInteger(sampleSize) || sampleSize < 1 || sampleSize > 10_000_000)) throw new BadRequestException({ code: "SECTION_INVALID", message: "Cỡ mẫu không hợp lệ." });
    return { section: key, value: { types, sampleSize, description: text(input.description ?? "", "Mô tả đối tượng") } };
  }
  if (key === "consent") {
    const input = exactKeys(value, ["mode", "text"], "Quy trình chấp thuận");
    if (typeof input.mode !== "string" || !["required", "waived"].includes(input.mode)) throw new BadRequestException({ code: "SECTION_INVALID", message: "Hình thức chấp thuận không hợp lệ." });
    return { section: key, value: { mode: input.mode, text: text(input.text ?? "", "Nội dung chấp thuận") } };
  }
  return { section: key, value: text(value, "Nội dung mục") };
}

/** Đủ 6 mục, mục 1 có đối tượng, mục 6 đã tích, đủ tệp bắt buộc (D-042). */
export function ethicsDossierReadiness(sections: unknown, files: Array<{ filePurpose: string }>) {
  const parsed = asPlainObject(sections) as EthicsSectionsShape;
  const filled = (value: unknown) => typeof value === "string" && value.trim().length > 0;
  const missingSections = [
    !(parsed.subjects?.types?.length && filled(parsed.subjects?.description)) && "subjects",
    !filled(parsed.methods) && "methods",
    !filled(parsed.riskBenefit) && "riskBenefit",
    !filled(parsed.consent?.text) && "consent",
    !filled(parsed.dataProtection) && "dataProtection",
    parsed.commitment !== true && "commitment"
  ].filter(Boolean) as string[];
  const present = new Set(files.map((file) => file.filePurpose));
  const required = parsed.consent?.mode === "waived" ? ETHICS_REQUIRED_FILES.filter((code) => code !== "ETHICS_CONSENT") : ETHICS_REQUIRED_FILES;
  const missingFiles = required.filter((code) => !present.has(code));
  return { ready: !missingSections.length && !missingFiles.length, missingSections, missingFiles };
}

@Injectable()
export class EthicsDossiersService {
  constructor(private readonly prisma: PrismaService, private readonly projects: ApprovedProjectsService) {}

  async getDossier(actor: SafeUserContext, projectId: string) {
    return this.view(this.prisma, actor, projectId);
  }

  async createDossier(actor: SafeUserContext, projectId: string, input: { contextVersion?: unknown }) {
    return this.projects.mutate(actor, projectId, input.contextVersion, async (tx, currentActor, project) => {
      await this.authorizeMutation(tx, currentActor, project, "ethics-dossier.create", "create-ethics-dossier");
      const pi = (project.members ?? []).find((member: EthicsProjectMember) => member.participationRole === "TOPIC_PI" && member.userId && isRelationshipActiveAt(member, new Date()));
      if (!pi) throw new BadRequestException({ code: "WORKFLOW_STATE_DENIED", message: "Đề tài chưa có chủ nhiệm hiện hành." });
      const dossier = await tx.ethicsDossier.create({ data: {
        projectId: project.id, applicantUserId: pi.userId, hostOrganizationUnitId: project.hostOrganizationUnitId, status: ETHICS_DOSSIER_DRAFT, sections: EMPTY_SECTIONS,
        sourceContext: { projectContextVersion: projectContextVersion(project), sourceSubmissionEventId: project.sourceSubmissionEventId, sourceDecisionId: project.sourceDecisionId },
        createdById: currentActor.id
      } });
      await bumpEthicsProjectContext(tx, project.id, await readTransactionClockV1(tx));
      const facts = { dossierId: dossier.id, status: dossier.status, version: dossier.version };
      await tx.projectHistory.create({ data: { projectId: project.id, actorId: currentActor.id, action: "ethics-dossier.create", toStatus: ETHICS_DOSSIER_DRAFT, reason: "Tạo hồ sơ đạo đức", afterFacts: facts } });
      await new AuditLogService(this.prisma).record({ action: "create-ethics-dossier", result: "success", actorId: currentActor.id, targetEntity: "ethics-dossier", targetEntityId: dossier.id, username: currentActor.username, afterFacts: facts }, tx);
      return this.view(tx, currentActor, project.id);
    });
  }

  async updateSection(actor: SafeUserContext, projectId: string, input: { section?: unknown; value?: unknown; contextVersion?: unknown }) {
    const { section, value } = readEthicsSection(input.section, input.value);
    return this.projects.mutate(actor, projectId, input.contextVersion, async (tx, currentActor, project) => {
      const capability = await this.authorizeMutation(tx, currentActor, project, "ethics-dossier.edit", "edit-ethics-dossier");
      if (section === "commitment" && !isPiViewer(capability)) throw new ForbiddenException({ code: "ACTION_NOT_GRANTED", message: "Chỉ chủ nhiệm đề tài được xác nhận cam kết đạo đức." });
      const dossier = await tx.ethicsDossier.findUnique({ where: { projectId: project.id } });
      if (!dossier) throw new NotFoundException({ message: "Đề tài chưa có hồ sơ đạo đức." });
      const resetCommitment = section !== "commitment" && !isPiViewer(capability);
      const updated = await tx.ethicsDossier.update({ where: { id: dossier.id }, data: { sections: { ...asPlainObject(dossier.sections), [section]: value, ...(resetCommitment ? { commitment: false } : {}) } as Prisma.InputJsonObject } });
      await bumpEthicsProjectContext(tx, project.id, await readTransactionClockV1(tx));
      await new AuditLogService(this.prisma).record({ action: "edit-ethics-dossier-section", result: "success", actorId: currentActor.id, targetEntity: "ethics-dossier", targetEntityId: dossier.id, username: currentActor.username, reason: section, afterFacts: { dossierId: updated.id, status: updated.status, version: updated.version } }, tx);
      return this.view(tx, currentActor, project.id);
    });
  }

  async submit(actor: SafeUserContext, projectId: string, input: { contextVersion?: unknown }) {
    return this.projects.mutate(actor, projectId, input.contextVersion, async (tx, currentActor, project) => {
      await this.authorizeMutation(tx, currentActor, project, "ethics-dossier.submit", "submit-ethics-dossier");
      const dossier = await tx.ethicsDossier.findUnique({ where: { projectId: project.id } });
      if (!dossier) throw new NotFoundException({ message: "Đề tài chưa có hồ sơ đạo đức." });
      const files = await this.activeFiles(tx, dossier.id);
      const readiness = ethicsDossierReadiness(dossier.sections, files);
      if (!readiness.ready) throw new BadRequestException({ code: "READINESS_INCOMPLETE", message: "Hồ sơ đạo đức chưa đủ điều kiện nộp.", missingSections: readiness.missingSections, missingFiles: readiness.missingFiles });
      const now = await readTransactionClockV1(tx);
      const fromStatus = dossier.status;
      const isResubmit = fromStatus === ETHICS_DOSSIER_SUPPLEMENT;
      const nextVersion = isResubmit ? dossier.version + 1 : dossier.version;
      const snapshot = {
        version: nextVersion,
        sections: dossier.sections,
        files: files.map((file) => ({ id: file.id, filePurpose: file.filePurpose, fileName: file.originalFileName })),
        projectContextVersion: projectContextVersion(project),
        sourceSubmissionEventId: project.sourceSubmissionEventId,
        sourceDecisionId: project.sourceDecisionId
      };
      const updated = await tx.ethicsDossier.update({
        where: { id: dossier.id },
        data: { status: ETHICS_DOSSIER_SUBMITTED, version: nextVersion, submittedAt: now, submittedById: currentActor.id, supplementDeadline: null }
      });
      await bumpEthicsProjectContext(tx, project.id, now);
      await tx.ethicsDossierSubmission.create({ data: { dossierId: dossier.id, version: nextVersion, actorId: currentActor.id, snapshot, submittedAt: now } });
      const facts = { dossierId: dossier.id, status: ETHICS_DOSSIER_SUBMITTED, version: nextVersion };
      await tx.projectHistory.create({
        data: {
          projectId: project.id,
          actorId: currentActor.id,
          action: "ethics-dossier.submit",
          fromStatus,
          toStatus: ETHICS_DOSSIER_SUBMITTED,
          reason: isResubmit ? "Nộp lại hồ sơ đạo đức" : "Nộp hồ sơ đạo đức",
          afterFacts: facts
        }
      });
      await new AuditLogService(this.prisma).record({
        action: "submit-ethics-dossier",
        result: "success",
        actorId: currentActor.id,
        targetEntity: "ethics-dossier",
        targetEntityId: dossier.id,
        username: currentActor.username,
        beforeFacts: { status: fromStatus, version: dossier.version },
        afterFacts: facts
      }, tx);
      // D-042: báo CV phụ trách; đề tài chưa có CV phụ trách thì báo TB đang hoạt động.
      const officer = await this.projects.currentOfficer(tx, project.id);
      // CV phụ trách tự nộp thì báo PI hiện hành (D-042).
      const activePi = (project.members ?? []).find((member: EthicsProjectMember) => member.participationRole === "TOPIC_PI" && member.userId && isRelationshipActiveAt(member, now))?.userId ?? dossier.applicantUserId;
      const recipients = officer?.officerUserId === currentActor.id ? [activePi] : officer ? [officer.officerUserId] : (await tx.user.findMany({ where: { systemRole: "RESEARCH_BOARD_HEAD", status: "active" }, select: { id: true } })).map((user: { id: string }) => user.id);
      await notifyUsers(tx, {
        userIds: recipients,
        exclude: [currentActor.id],
        type: "ethics-dossier.submitted",
        title: isResubmit ? "Hồ sơ đạo đức đã được nộp lại" : "Hồ sơ đạo đức đã được nộp",
        body: isResubmit ? `${project.title} (Phiên bản ${nextVersion})` : project.title,
        link: `/projects/${project.id}/ethics-dossier`,
        sourceType: "ethics_dossier",
        sourceId: dossier.id,
        idempotencyKey: `ethics-dossier:${dossier.id}:v${updated.version}`
      });
      if (isResubmit) {
        await tx.ethicsDossierSupplementRequest.updateMany({
          where: { dossierId: dossier.id, resolvedAt: null },
          data: { resolvedAt: now, resolvedVersion: nextVersion }
        });
        await this.syncIrbAfterResubmit(tx, currentActor, project, officer?.officerUserId ?? null, nextVersion, now);
      }
      return this.view(tx, currentActor, project.id);
    });
  }

  /** Story 22.6: TP, TB hoặc CV phụ trách yêu cầu bổ sung hồ sơ y đức đã nộp trước khi hội đồng IRB thành lập. */
  async requestSupplement(actor: SafeUserContext, projectId: string, input: { reason?: string; deadline?: Date | string | null; responseDeadline?: Date | string | null; contextVersion?: unknown }) {
    return this.projects.mutate(actor, projectId, input.contextVersion, async (tx, currentActor, project) => {
      const capability = await this.authorizeMutation(tx, currentActor, project, "ethics-dossier.request-supplement", "request-ethics-dossier-supplement");
      const now = await readTransactionClockV1(tx);
      await this.projects.assertNoEvaluationConflict(tx, currentActor.id, project.proposalId);
      if (isPiViewer(capability) && isOfficerViewer(capability)) {
        await this.projects.assertOfficer(tx, currentActor, project, "request-ethics-dossier-supplement");
      } else if (!isOfficerViewer(capability) && (project.members ?? []).some((member: EthicsProjectMember) => member.userId === currentActor.id && isRelationshipActiveAt(member, now))) {
        await recordParticipantWaiver(tx, currentActor, { entity: "approved-project", id: project.id }, "request-ethics-dossier-supplement");
      }
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      if (!reason) throw new BadRequestException({ code: "SUPPLEMENT_REASON_REQUIRED", message: "Nhập lý do yêu cầu bổ sung hồ sơ đạo đức." });
      const rawDeadline = input.deadline ?? input.responseDeadline;
      if (!rawDeadline) throw new BadRequestException({ code: "DEADLINE_INVALID", message: "Chọn hạn bổ sung ở tương lai." });
      const deadline = new Date(rawDeadline);
      if (Number.isNaN(deadline.getTime()) || !isSupplementDeadlineInFuture(deadline, now)) {
        throw new BadRequestException({ code: "DEADLINE_INVALID", message: "Hạn bổ sung phải ở tương lai." });
      }
      const dossier = await tx.ethicsDossier.findUnique({ where: { projectId: project.id } });
      if (!dossier) throw new NotFoundException({ message: "Đề tài chưa có hồ sơ đạo đức." });
      const nextSections = { ...asPlainObject(dossier.sections), commitment: false } as Prisma.InputJsonObject;
      const supReq = await tx.ethicsDossierSupplementRequest.create({
        data: {
          dossierId: dossier.id,
          projectId: project.id,
          version: dossier.version,
          source: "staff_check",
          conclusionId: null,
          requestedById: currentActor.id,
          reason,
          deadline
        }
      });
      await tx.ethicsDossier.update({
        where: { id: dossier.id },
        data: { status: ETHICS_DOSSIER_SUPPLEMENT, supplementDeadline: deadline, sections: nextSections }
      });
      await bumpEthicsProjectContext(tx, project.id, now);
      const facts = { dossierId: dossier.id, status: ETHICS_DOSSIER_SUPPLEMENT, version: dossier.version, deadline: deadline.toISOString() };
      await tx.projectHistory.create({
        data: { projectId: project.id, actorId: currentActor.id, action: "ethics-dossier.request-supplement", fromStatus: ETHICS_DOSSIER_SUBMITTED, toStatus: ETHICS_DOSSIER_SUPPLEMENT, reason, afterFacts: facts }
      });
      await new AuditLogService(this.prisma).record({
        action: "request-ethics-dossier-supplement",
        result: "success",
        actorId: currentActor.id,
        targetEntity: "ethics-dossier",
        targetEntityId: dossier.id,
        username: currentActor.username,
        reason,
        beforeFacts: { status: ETHICS_DOSSIER_SUBMITTED, version: dossier.version },
        afterFacts: facts
      }, tx);
      const activePi = (project.members ?? []).find((member: EthicsProjectMember) => member.participationRole === "TOPIC_PI" && member.userId && isRelationshipActiveAt(member, now))?.userId ?? dossier.applicantUserId;
      await notifyUsers(tx, {
        userIds: [activePi],
        exclude: [currentActor.id],
        type: "ethics-dossier.supplement-requested",
        title: "Hồ sơ đạo đức cần bổ sung",
        body: project.title,
        link: `/projects/${project.id}/ethics-dossier`,
        sourceType: "ethics_dossier",
        sourceId: dossier.id,
        idempotencyKey: `ethics-dossier-supplement:${supReq.id}`
      });
      return this.view(tx, currentActor, project.id);
    });
  }

  private async syncIrbAfterResubmit(tx: Prisma.TransactionClient, actor: SafeUserContext, project: EthicsProjectRecord, officerUserId: string | null, nextVersion: number, now: Date) {
    const projectId = project.id ?? "";
    const activeCouncil = await tx.irbCouncil.findFirst({
      where: { projectId, status: { not: "superseded" } },
      orderBy: { roundNumber: "desc" },
      include: {
        members: { where: { invitationStatus: "accepted" }, select: { userId: true, councilRole: true } },
        conclusions: { orderBy: { revision: "desc" } }
      }
    });
    if (!activeCouncil) return;
    if (activeCouncil.status === "draft") {
      await tx.irbCouncil.update({ where: { id: activeCouncil.id }, data: { dossierVersion: nextVersion } });
      return;
    }
    if (activeCouncil.status !== "established") return;
    const latest = activeCouncil.conclusions[0];
    if (!latest || latest.status !== "finalized") return;

    if (latest.decision === "approved_with_conditions") {
      await tx.irbCouncil.update({ where: { id: activeCouncil.id }, data: { dossierVersion: nextVersion } });
      const secretary = activeCouncil.members.find((row) => row.councilRole === "council_secretary");
      await tx.irbConclusion.create({
        data: {
          councilId: activeCouncil.id,
          projectId,
          revision: latest.revision + 1,
          dossierVersion: nextVersion,
          decision: "approved",
          riskLevel: latest.riskLevel,
          researchSubjects: latest.researchSubjects,
          meetingDate: latest.meetingDate,
          summaryComment: latest.summaryComment,
          conditionsOrRequirements: null,
          supplementDeadline: null,
          returnReason: null,
          status: "draft",
          createdById: secretary?.userId ?? latest.createdById
        }
      });
      if (secretary?.userId) {
        await notifyUsers(tx, {
          userIds: [secretary.userId],
          exclude: [actor.id],
          type: "irb-council.dossier-resubmitted",
          title: "Chủ nhiệm đã nộp lại hồ sơ đạo đức để xem xét kết luận IRB",
          body: `${project.title ?? ""} — Phiên bản ${nextVersion}`,
          link: `/projects/${projectId}/irb-council`,
          sourceType: "irb_council",
          sourceId: projectId,
          idempotencyKey: `irb-resubmitted:${activeCouncil.id}:v${nextVersion}`
        });
      }
      return;
    }

    if (latest.decision === "rejected") {
      await tx.irbCouncil.update({ where: { id: activeCouncil.id }, data: { status: "superseded" } });
      await tx.approvedProject.update({
        where: { id: projectId },
        data: { relationshipVersion: { increment: 1 }, authorizationContextUpdatedAt: now }
      });
      const supersedeFacts = { councilId: activeCouncil.id, roundNumber: activeCouncil.roundNumber, nextDossierVersion: nextVersion };
      await tx.projectHistory.create({
        data: {
          projectId,
          actorId: actor.id,
          action: "irb-council.supersede",
          fromStatus: "established",
          toStatus: "superseded",
          reason: "Chuyển vòng hội đồng IRB cũ sang superseded sau khi nộp lại hồ sơ đạo đức",
          afterFacts: supersedeFacts
        }
      });
      await new AuditLogService(this.prisma).record({
        action: "supersede-irb-council",
        result: "success",
        actorId: actor.id,
        targetEntity: "irb-council",
        targetEntityId: activeCouncil.id,
        username: actor.username,
        beforeFacts: { status: "established", roundNumber: activeCouncil.roundNumber },
        afterFacts: { status: "superseded", ...supersedeFacts }
      }, tx);
      const managers = await tx.user.findMany({
        where: { systemRole: { in: ["RESEARCH_MANAGEMENT_HEAD", "RESEARCH_BOARD_HEAD"] }, status: "active" },
        select: { id: true }
      });
      await notifyUsers(tx, {
        userIds: [officerUserId, ...managers.map((m) => m.id)],
        exclude: [actor.id],
        type: "irb-council.new-round-ready",
        title: "Hồ sơ đạo đức đã nộp lại sau kết luận Không thông qua",
        body: `${project.title ?? ""} — Phiên bản ${nextVersion} sẵn sàng lập vòng hội đồng IRB mới`,
        link: `/projects/${projectId}/irb-council`,
        sourceType: "irb_council",
        sourceId: projectId,
        idempotencyKey: `irb-new-round:${activeCouncil.id}:v${nextVersion}`
      });
    }
  }

  /** Kiểm tra theo thứ tự: quyền → trùng hồ sơ → trạng thái; CV đi thêm `assertOfficer` (phạm vi, D-041, xung đột phản biện). */
  private async authorizeMutation(tx: PrismaClientLike, actor: SafeUserContext, project: EthicsProjectRecord, action: string, operation: string) {
    const { capability } = await this.projects.loadAuthorized(tx, actor, project.id ?? "");
    const denial = ethicsCapabilityError(capability, action);
    if (denial instanceof ForbiddenException) throw denial;
    if (action === "ethics-dossier.create" && project.ethicsDossier) throw new ConflictException({ code: "ETHICS_DOSSIER_EXISTS", message: "Đề tài đã có hồ sơ đạo đức." });
    if (action !== "ethics-dossier.create" && !project.ethicsDossier) throw new NotFoundException({ message: "Đề tài chưa có hồ sơ đạo đức." });
    if (denial) throw denial;
    if (!isPiViewer(capability) && isOfficerViewer(capability)) await this.projects.assertOfficer(tx, actor, project, operation);
    return capability;
  }

  private activeFiles(tx: PrismaClientLike, dossierId: string) {
    return tx.fileRecord.findMany({ where: { relatedEntityType: ETHICS_DOSSIER_ENTITY_TYPE, relatedEntityId: dossierId, status: "active", deletedAt: null }, orderBy: { createdAt: "asc" } });
  }

  private async view(tx: PrismaClientLike, actor: SafeUserContext, projectId: string) {
    const { project, capability } = await this.projects.loadAuthorized(tx, actor, projectId, { ethicsDossierReader: true });
    const readDenial = ethicsCapabilityError(capability, "ethics-dossier.read");
    if (readDenial) throw new ForbiddenException({ code: "ACTION_NOT_GRANTED", message: "Không có quyền xem hồ sơ đạo đức." });
    const ethicsActions = <T extends string | { action: string }>(list: T[]) => list.filter((item) => (typeof item === "string" ? item : item.action).startsWith("ethics-dossier."));
    const base = {
      contextVersion: projectContextVersion(project),
      readsProject: capability.allowedActions.includes("project.read"),
      canViewIrbCouncil: capability.allowedActions.includes("irb-council.read"),
      allowedActions: ethicsActions(capability.allowedActions),
      blockedActions: ethicsActions(capability.blockedActions)
    };
    const dossier = await tx.ethicsDossier.findUnique({
      where: { projectId },
      include: {
        applicant: { select: { id: true, displayName: true } },
        hostOrganizationUnit: { select: { id: true, code: true, name: true } },
        submittedBy: { select: { id: true, displayName: true } },
        submissions: { include: { actor: { select: { id: true, displayName: true } } }, orderBy: { version: "desc" } },
        supplementRequests: { include: { requestedBy: { select: { id: true, displayName: true } } }, orderBy: { createdAt: "desc" } }
      }
    });
    if (!dossier) return { ...base, dossier: null };
    const files = await this.activeFiles(tx, dossier.id);
    const pinnedFileIds = new Set<string>();
    for (const sub of dossier.submissions ?? []) {
      const subFiles = (sub.snapshot as { files?: Array<{ id?: string }> } | null)?.files ?? [];
      for (const item of subFiles) if (item?.id) pinnedFileIds.add(item.id);
    }
    const editable = ETHICS_EDITABLE_STATUSES.includes(dossier.status) && base.allowedActions.includes("ethics-dossier.edit");
    const supplementRequests = (dossier.supplementRequests ?? []).map((row) => ({
      id: row.id,
      version: row.version,
      source: row.source,
      conclusionId: row.conclusionId ?? null,
      reason: row.reason,
      deadline: row.deadline.toISOString(),
      requestedBy: row.requestedBy ?? null,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      resolvedVersion: row.resolvedVersion ?? null,
      createdAt: row.createdAt.toISOString()
    }));
    const activeSupplementRequest = dossier.status === ETHICS_DOSSIER_SUPPLEMENT ? (supplementRequests.find((row) => !row.resolvedAt) ?? supplementRequests[0] ?? null) : null;
    return {
      ...base,
      dossier: {
        id: dossier.id, projectId: dossier.projectId, status: dossier.status, version: dossier.version, sections: dossier.sections, sourceContext: dossier.sourceContext,
        applicant: dossier.applicant, hostOrganizationUnit: dossier.hostOrganizationUnit, createdAt: dossier.createdAt.toISOString(),
        submittedAt: dossier.submittedAt?.toISOString() ?? null, submittedBy: dossier.submittedBy ?? null,
        supplementDeadline: dossier.supplementDeadline?.toISOString() ?? null,
        activeSupplementRequest,
        supplementRequests,
        readOnly: !editable,
        readiness: ethicsDossierReadiness(dossier.sections, files),
        files: files.map((file) => {
          const pinned = pinnedFileIds.has(file.id);
          return { id: file.id, filePurpose: file.filePurpose, version: file.version, fileName: file.originalFileName, mimeType: file.mimeType, sizeBytes: file.sizeBytes, uploadedById: file.uploadedById, createdAt: file.createdAt.toISOString(), pinned, canDelete: editable && !pinned };
        }),
        submissions: dossier.submissions.map((row) => ({ id: row.id, version: row.version, actorId: row.actorId, actorName: row.actor?.displayName ?? null, submittedAt: row.submittedAt.toISOString(), snapshot: row.snapshot }))
      }
    };
  }
}
