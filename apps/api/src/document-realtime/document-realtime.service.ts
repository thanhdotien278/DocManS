import { HttpException, HttpStatus, Injectable, Optional, type MessageEvent, type OnModuleDestroy } from "@nestjs/common";
import { EMPTY, Observable, Subject, catchError, concatMap, defer, filter, finalize, interval, map, merge, of, takeUntil } from "rxjs";
import { ApprovedProjectsService } from "../approved-projects/approved-projects.service.js";
import { AuditLogService } from "../auth/audit-log.service.js";
import { AuthService } from "../auth/auth.service.js";
import type { SafeUserContext } from "../auth/auth.types.js";
import { canReadConferenceManagement, isConferenceParticipant } from "../conferences/conference-access.js";
import { CONFERENCE_INCLUDE, conferenceFacts } from "../conferences/conference-support.js";
import { logJson } from "../infrastructure/observability/log.js";
import { PrismaService } from "../infrastructure/prisma/prisma.service.js";
import {
  ACCEPTANCE_DOSSIER_ENTITY_TYPE,
  APPROVED_PROJECT_ENTITY_TYPE,
  ETHICS_DOSSIER_ENTITY_TYPE,
  FUNDING_VOUCHER_PURPOSE,
  RESEARCH_PROPOSAL_ENTITY_TYPE,
  SCIENTIFIC_CONFERENCE_ENTITY_TYPE
} from "../modules/files/files.dto.js";
import {
  canReadProposal,
  isLeadership,
  isResearchBoardHead,
  isResearchManagementHead,
  isResearchManagementStaff
} from "../proposals-shared/proposal-access.js";
import { ProposalManagementOfficerService } from "../proposals-shared/proposal-management-officer.service.js";
import { ProposalReviewAccessService } from "../proposals-shared/proposal-review-access.service.js";
import { ProposalParticipationService } from "../research-proposals/proposal-participation.service.js";
import type { DocumentRealtimeEnvelope, DocumentRealtimeEvent } from "./document-realtime.types.js";

const MANAGER_ROLES: readonly string[] = [
  "RESEARCH_MANAGEMENT_STAFF",
  "RESEARCH_BOARD_HEAD",
  "RESEARCH_MANAGEMENT_HEAD",
  "SYSTEM_ADMIN"
];

const DEFAULT_HEARTBEAT_MS = 25_000;
const DEFAULT_MAX_STREAMS_PER_USER = 5;
const DEFAULT_MAX_TOTAL_STREAMS = 500;

function readPositiveLimit(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

@Injectable()
export class DocumentRealtimeService implements OnModuleDestroy {
  private readonly events$ = new Subject<DocumentRealtimeEnvelope>();
  private readonly destroy$ = new Subject<void>();
  private readonly activeStreamsByUser = new Map<string, number>();
  private activeStreams = 0;
  private destroyed = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly approvedProjects?: ApprovedProjectsService,
    @Optional() private readonly participation?: ProposalParticipationService,
    @Optional() private readonly reviewAccess?: ProposalReviewAccessService,
    @Optional() private readonly managementOfficers?: ProposalManagementOfficerService,
    @Optional() private readonly authService?: AuthService
  ) {}

  onModuleDestroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.destroy$.next();
    this.destroy$.complete();
    this.events$.complete();
  }

  publish(envelope: DocumentRealtimeEnvelope) {
    if (this.destroyed) return;
    try {
      this.events$.next(envelope);
    } catch (error) {
      logJson("warn", "document_realtime_publish_failed", {
        eventType: envelope?.type,
        entityType: envelope?.entityType,
        entityId: envelope?.entityId,
        error: (error as Error)?.message
      });
    }
  }

  private assertStreamCapacity(userId: string) {
    const maxPerUser = readPositiveLimit(process.env.SSE_MAX_STREAMS_PER_USER, DEFAULT_MAX_STREAMS_PER_USER);
    const maxTotal = readPositiveLimit(process.env.SSE_MAX_TOTAL_STREAMS, DEFAULT_MAX_TOTAL_STREAMS);
    const userCount = this.activeStreamsByUser.get(userId) ?? 0;
    if (userCount >= maxPerUser || this.activeStreams >= maxTotal) {
      throw new HttpException(
        { message: "Quá nhiều kết nối thông báo thời gian thực. Vui lòng đóng bớt tab và thử lại." },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  streamForUser(
    actor: SafeUserContext,
    heartbeatMs = DEFAULT_HEARTBEAT_MS,
    sessionToken?: string | null
  ): Observable<MessageEvent> {
    if (this.destroyed) {
      return EMPTY;
    }

    // Kiểm tra trước khi trả Observable để NestJS @Sse trả HTTP 429 thay vì mở header event-stream rồi ngắt.
    this.assertStreamCapacity(actor.id);

    return defer(() => {
      this.assertStreamCapacity(actor.id);
      this.activeStreams += 1;
      this.activeStreamsByUser.set(actor.id, (this.activeStreamsByUser.get(actor.id) ?? 0) + 1);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        this.activeStreams = Math.max(0, this.activeStreams - 1);
        const remaining = (this.activeStreamsByUser.get(actor.id) ?? 1) - 1;
        if (remaining > 0) this.activeStreamsByUser.set(actor.id, remaining);
        else this.activeStreamsByUser.delete(actor.id);
      };

      const streamClose$ = new Subject<void>();
      const closeStream = () => {
        streamClose$.next();
        streamClose$.complete();
      };

      const connected$ = defer(() =>
        of<MessageEvent>({
          type: "connected",
          data: { connectedAt: new Date().toISOString() }
        })
      );

      const heartbeat$ =
        heartbeatMs > 0
          ? interval(heartbeatMs).pipe(
              concatMap(async (): Promise<MessageEvent | null> => {
                if (sessionToken) {
                  const live = await this.resolveCurrentActor(actor, sessionToken).catch(() => null);
                  if (!live) {
                    closeStream();
                    return null;
                  }
                }
                return {
                  type: "heartbeat",
                  data: { ts: new Date().toISOString() }
                };
              }),
              filter((msg): msg is MessageEvent => msg !== null)
            )
          : EMPTY;

      const events$ = this.events$.pipe(
        concatMap(async (envelope) => {
          try {
            const result = await this.evaluateDelivery(actor, envelope, sessionToken);
            if (result.sessionInvalid) {
              closeStream();
              return null;
            }
            return result.allowed ? result.event : null;
          } catch {
            return null;
          }
        }),
        filter((event): event is DocumentRealtimeEvent => event !== null),
        map(
          (event): MessageEvent => ({
            type: event.type,
            id: event.eventId,
            data: event
          })
        ),
        catchError(() => EMPTY)
      );

      return merge(connected$, heartbeat$, events$).pipe(
        takeUntil(merge(this.destroy$, streamClose$)),
        finalize(release)
      );
    });
  }

  async canDeliverTo(actor: SafeUserContext, envelope: DocumentRealtimeEnvelope): Promise<boolean> {
    try {
      const result = await this.evaluateDelivery(actor, envelope);
      return result.allowed;
    } catch {
      return false;
    }
  }

  async deliverEventForUser(actor: SafeUserContext, envelope: DocumentRealtimeEnvelope): Promise<DocumentRealtimeEvent | null> {
    try {
      const result = await this.evaluateDelivery(actor, envelope);
      return result.allowed ? result.event : null;
    } catch {
      return null;
    }
  }

  private getApprovedProjectsService() {
    return this.approvedProjects ?? new ApprovedProjectsService(this.prisma, new AuditLogService(this.prisma));
  }

  private getParticipation() {
    return this.participation ?? new ProposalParticipationService(this.prisma);
  }

  private getReviewAccess() {
    return this.reviewAccess ?? new ProposalReviewAccessService(this.prisma);
  }

  private getManagementOfficers() {
    return this.managementOfficers ?? new ProposalManagementOfficerService(this.prisma);
  }

  private async resolveCurrentActor(actor: SafeUserContext, sessionToken?: string | null): Promise<SafeUserContext | null> {
    if (!actor?.id) return null;
    if (sessionToken && this.authService) {
      const sessionUser = await this.authService.getUserForSession(sessionToken);
      if (!sessionUser || sessionUser.id !== actor.id || sessionUser.mustChangePassword) {
        return null;
      }
      return sessionUser;
    }
    if (typeof (this.prisma as { user?: { findUnique?: unknown } })?.user?.findUnique !== "function") {
      return actor;
    }
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      include: { organizationScopes: { include: { organizationUnit: true } } }
    });
    if (!user || user.status !== "active" || !user.systemRole || user.mustChangePassword) return null;
    return {
      id: user.id,
      username: user.username ?? "",
      displayName: user.displayName,
      systemRole: user.systemRole as SafeUserContext["systemRole"],
      unit: user.unit,
      organizationScopes: (user.organizationScopes ?? [])
        .filter((scope) => scope.organizationUnit?.status === "active")
        .map((scope) => ({
          id: scope.organizationUnit.id,
          code: scope.organizationUnit.code,
          name: scope.organizationUnit.name
        }))
    };
  }

  private async evaluateDelivery(
    actor: SafeUserContext,
    envelope: DocumentRealtimeEnvelope,
    sessionToken?: string | null
  ): Promise<{ allowed: boolean; event: DocumentRealtimeEvent | null; sessionInvalid?: boolean }> {
    const deny = { allowed: false, event: null };
    try {
      const currentActor = await this.resolveCurrentActor(actor, sessionToken);
      if (!currentActor) return { allowed: false, event: null, sessionInvalid: true };

      const { meta, ...baseEvent } = envelope;

      if (envelope.type === "document.changed") {
        if (MANAGER_ROLES.includes(currentActor.systemRole)) {
          return { allowed: true, event: baseEvent };
        }
        if (envelope.action === "deleted" && meta?.previousStatus === "INACTIVE") {
          return deny;
        }
        if (envelope.action === "deleted" || (envelope.action === "status_changed" && envelope.status !== "ACTIVE")) {
          return {
            allowed: true,
            event: {
              eventId: envelope.eventId,
              type: "document.changed",
              scope: "scientific_document",
              entityType: "scientific_document",
              entityId: envelope.documentId,
              documentId: envelope.documentId,
              action: "removed",
              occurredAt: envelope.occurredAt
            }
          };
        }
        if (envelope.status !== "ACTIVE") {
          return deny;
        }
        return { allowed: true, event: baseEvent };
      }

      if (envelope.entityType === APPROVED_PROJECT_ENTITY_TYPE) {
        const projects = this.getApprovedProjectsService();
        if (envelope.type === "entity_file.changed") {
          if (meta?.filePurpose === FUNDING_VOUCHER_PURPOSE) {
            const funding = await projects.getFunding(currentActor, envelope.entityId);
            return funding.restricted ? deny : { allowed: true, event: baseEvent };
          }
          if (["LEADERSHIP_APPROVAL_AUTHORITY", "RESEARCH_OVERSIGHT_AUTHORITY"].includes(currentActor.systemRole)) {
            return deny;
          }
          const project = await projects.getProject(currentActor, envelope.entityId);
          const fullAccess =
            project.viewerAuthorization?.viewerRelationships?.some((rel: { type: string }) => rel.type === "TOPIC_PI") ||
            ["RESEARCH_MANAGEMENT_STAFF", "RESEARCH_MANAGEMENT_HEAD"].includes(currentActor.systemRole);
          if (!fullAccess && meta?.uploadedById !== currentActor.id) {
            return deny;
          }
          return { allowed: true, event: baseEvent };
        }
        await projects.getProject(currentActor, envelope.entityId);
        return { allowed: true, event: baseEvent };
      }

      if (envelope.entityType === ETHICS_DOSSIER_ENTITY_TYPE) {
        const dossier = await this.prisma.ethicsDossier.findUnique({
          where: { id: envelope.entityId },
          select: { projectId: true }
        });
        if (!dossier) return deny;
        const { capability } = await this.getApprovedProjectsService().loadAuthorized(this.prisma, currentActor, dossier.projectId);
        return capability.allowedActions?.includes("ethics-dossier.read") ? { allowed: true, event: baseEvent } : deny;
      }

      if (envelope.entityType === ACCEPTANCE_DOSSIER_ENTITY_TYPE) {
        const dossier = await this.prisma.acceptanceDossier.findUnique({
          where: { id: envelope.entityId },
          select: { projectId: true }
        });
        if (!dossier) return deny;
        const { capability } = await this.getApprovedProjectsService().loadAuthorized(this.prisma, currentActor, dossier.projectId, {
          dossierReader: true
        });
        return capability.allowedActions?.includes("acceptance-dossier.read") ? { allowed: true, event: baseEvent } : deny;
      }

      if (envelope.entityType === RESEARCH_PROPOSAL_ENTITY_TYPE) {
        const proposal = await this.prisma.researchProposal.findUnique({
          where: { id: envelope.entityId },
          select: { id: true, ownerId: true, status: true, hostOrganizationUnitId: true, createdAt: true }
        });
        if (!proposal) return deny;
        const asOf = new Date();
        const [participation, reviewAccess, officer] = await Promise.all([
          this.getParticipation().resolveForProposal(currentActor.id, proposal, undefined, asOf),
          this.getReviewAccess().resolveForProposal(currentActor.id, proposal.id, asOf),
          this.getManagementOfficers().resolveForProposal(proposal.id, asOf)
        ]);
        if (!canReadProposal(currentActor, proposal, participation, reviewAccess, officer)) {
          return deny;
        }
        if (envelope.type === "entity_file.changed" && meta?.filePurpose === "COUNCIL_MINUTES") {
          const canReadMinutes =
            !participation.isParticipant &&
            (isResearchManagementHead(currentActor) ||
              isResearchBoardHead(currentActor) ||
              isLeadership(currentActor) ||
              reviewAccess.assignmentRole === "council_secretary" ||
              (isResearchManagementStaff(currentActor) && officer.officer?.officerUserId === currentActor.id));
          if (!canReadMinutes) return deny;
        }
        const redactActor =
          Boolean(reviewAccess?.isAssignedReviewer || reviewAccess?.hasReviewConflict || reviewAccess?.conflictUnresolved) &&
          !participation?.isParticipant;
        return {
          allowed: true,
          event: redactActor ? { ...baseEvent, actorId: "", actorName: "" } : baseEvent
        };
      }

      if (envelope.entityType === SCIENTIFIC_CONFERENCE_ENTITY_TYPE) {
        const conference = await this.prisma.scientificConference.findUnique({
          where: { id: envelope.entityId },
          include: CONFERENCE_INCLUDE
        });
        if (!conference) return deny;
        const facts = conferenceFacts(conference);
        if (canReadConferenceManagement(currentActor, facts)) {
          return { allowed: true, event: baseEvent };
        }
        if (conference.status === "draft") {
          return deny;
        }
        const allowedStatuses =
          meta?.conferenceAccessMode === "proceedings" || meta?.conferenceAccessMode === "paper"
            ? ["accepted"]
            : ["sent", "accepted"];
        const invitation = await this.prisma.conferenceInvitation.findFirst({
          where: { conferenceId: envelope.entityId, userId: currentActor.id, status: { in: allowedStatuses } },
          select: { userId: true, status: true }
        });
        if (!isConferenceParticipant(currentActor, invitation)) {
          return deny;
        }
        if (meta?.conferenceAccessMode === "paper" && meta.paperOwnerId !== currentActor.id) {
          return deny;
        }
        return { allowed: true, event: baseEvent };
      }

      return deny;
    } catch {
      return deny;
    }
  }
}
