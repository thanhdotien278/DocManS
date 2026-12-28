export { SYSTEM_ROLES } from "./system-roles.js";
export type { SystemRole } from "./system-roles.js";
import type { SystemRole } from "./system-roles.js";
export declare const AUTHORIZATION_SCHEMA_VERSION_V1: "v1";
export declare const AUTHORIZATION_DECISION_CODE_ORDER_V1: readonly ["UNAUTHENTICATED", "ACCOUNT_INACTIVE", "CONTRACT_VERSION_UNSUPPORTED", "CONTRACT_CODE_UNKNOWN", "CONTEXT_UNRESOLVED", "CONTEXT_STALE", "CONTEXT_AMBIGUOUS", "CONTEXT_VERSION_MISMATCH", "ORG_SCOPE_DENIED", "RELATIONSHIP_INACTIVE", "WORKFLOW_STATE_DENIED", "CONFLICT_DENIED", "DELEGATION_INVALID", "ACTION_NOT_GRANTED", "ALLOWED"];
export declare const PERMISSION_ACTION_IDS_V1: readonly ["catalog.read", "catalog.manage", "proposal.read", "proposal.draft.create", "proposal.draft.update", "proposal.submit", "proposal.review.assign", "proposal.review.consolidate", "proposal.review.finalize", "proposal.review.submit-package", "proposal.review.progress.read", "proposal.review.submit", "proposal.supplement.request", "proposal.completeness.check", "proposal.management-officer.assign", "proposal.management-officer.revoke", "proposal.decision.approve", "proposal.decision.reject", "file.read", "file.upload", "project.read", "project.monitor", "project.setup.confirm", "project.setup.configure", "project.plan.maintain", "project.officer.assign", "project.officer.revoke", "project.report.draft", "project.report.submit", "project.report.review", "project.report.request-supplement", "project.report.accept", "project.evidence.contribute", "project.milestone.update-progress", "project.adjustment.create", "project.adjustment.edit-draft", "project.adjustment.submit", "project.adjustment.review", "project.adjustment.request-supplement", "project.adjustment.approve", "project.adjustment.reject", "project.adjustment.withdraw", "project.extension.create", "project.extension.edit-draft", "project.extension.submit", "project.extension.validate", "project.extension.prepare", "project.extension.request-supplement", "project.extension.approve", "project.extension.reject", "project.extension.withdraw", "project.history.read", "project.historical.import", "project.historical-archive.manage", "ethics-dossier.read", "ethics-dossier.create", "ethics-dossier.edit", "ethics-dossier.submit", "ethics-dossier.request-supplement", "irb-council.read", "irb-council.invite", "irb-council.revoke", "irb-council.respond", "irb-council.submit", "irb-council.sign", "irb-council.review", "irb-council.conclude", "irb-council.submit-certificate", "irb-council.sign-certificate", "acceptance-dossier.read", "acceptance-dossier.create", "acceptance-dossier.edit", "acceptance-dossier.contribute", "acceptance-dossier.submit", "acceptance-dossier.request-supplement", "acceptance-council.invite", "acceptance-council.revoke", "acceptance-council.respond", "acceptance-council.submit", "acceptance-council.sign", "acceptance-council.record-result", "researcher-profile.activate", "researcher-profile.create", "researcher-profile.cv.read", "researcher-profile.cv.update", "researcher-profile.deactivate", "researcher-profile.read", "researcher-profile.update", "researcher-profile.account.create", "researcher-profile.account.link", "researcher-profile.account.unlink", "researcher-profile.account.reset", "researcher-profile.history.read", "researcher-profile.publication.manage", "researcher-profile.participation.manage", "researcher-profile.self.read", "researcher-profile.self.update"];
export type AuthorizationDecisionCodeV1 = (typeof AUTHORIZATION_DECISION_CODE_ORDER_V1)[number];
export type PermissionActionV1 = (typeof PERMISSION_ACTION_IDS_V1)[number];
export type AuthorizationResolutionV1 = "RESOLVED_VALUE" | "RESOLVED_EMPTY" | "NOT_APPLICABLE" | "UNRESOLVED" | "STALE" | "AMBIGUOUS";
export type AuthorizationDimensionV1 = "systemRole" | "organizationScope" | "relationship" | "assignment" | "delegation" | "workflowState" | "conflict";
export type ContextVersionTokenV1 = {
    domain: string;
    recordId: string;
    aggregateVersion: number;
    relationshipVersion: number;
    conflictVersion: number;
    delegationVersion: number;
    policyVersion: string;
};
export declare const VIEWER_RELATIONSHIP_TYPES_V1: readonly ["PROPOSAL_PI", "TOPIC_PI", "TOPIC_SECRETARY", "TOPIC_MEMBER", "REVIEWER_ASSIGNMENT", "COUNCIL_MEMBER", "COUNCIL_SCIENTIFIC_SECRETARY", "ETHICS_REVIEWER_ASSIGNMENT", "TASK_ASSIGNEE", "PROPOSAL_MANAGEMENT_OFFICER", "PROJECT_MANAGEMENT_OFFICER"];
export type ViewerRelationshipTypeV1 = (typeof VIEWER_RELATIONSHIP_TYPES_V1)[number];
export declare const RELATIONSHIP_MULTIPLICITY_V1: Record<ViewerRelationshipTypeV1, "one">;
export declare const RELATIONSHIP_FACT_STATUSES_V1: readonly ["ACTIVE", "SUSPENDED", "ENDED", "REVOKED"];
export type RelationshipFactStatusV1 = (typeof RELATIONSHIP_FACT_STATUSES_V1)[number];
export type SourceRelationshipFactV1 = {
    type: ViewerRelationshipTypeV1;
    actorUserId: string;
    domain: string;
    recordId: string;
    status: RelationshipFactStatusV1;
    effectiveFrom: string;
    effectiveUntil: string | null;
    contextVersion: ContextVersionTokenV1;
};
export type ViewerRelationshipV1 = {
    type: ViewerRelationshipTypeV1;
    status: "ACTIVE" | "INACTIVE";
    effectiveFrom: string;
    effectiveUntil: string | null;
};
export type BlockedActionV1 = {
    action: PermissionActionV1;
    code: AuthorizationDecisionCodeV1;
    reason: string;
};
export type ViewerAuthorizationV1 = {
    schemaVersion: "v1";
    systemRole: SystemRole;
    viewerRelationships: ViewerRelationshipV1[];
    allowedActions: PermissionActionV1[];
    blockedActions: BlockedActionV1[];
    policyVersion: string;
    evaluatedAsOf: string;
    contextVersion: ContextVersionTokenV1;
    accessReasons?: string[];
};
export type AuthorizationContextV1 = {
    schemaVersion: "v1";
    requestId: string;
    correlationId: string;
    asOf: string;
    actor: {
        userId: string;
        systemRole: string;
        organizationIds: string[];
        accountStatus: "ACTIVE" | "INACTIVE";
    };
    target: {
        domain: string;
        recordId: string;
        organizationId: string;
        aggregateVersion: number;
    };
    action: string;
};
export type AuthorizationRuleOutcomeV1 = {
    dimension: AuthorizationDimensionV1;
    resolution: AuthorizationResolutionV1;
    allowed?: boolean;
    code?: AuthorizationDecisionCodeV1;
    reason: string;
};
export type AuthorizationAuditOutcomeV1 = Omit<AuthorizationRuleOutcomeV1, "reason"> & {
    reason: string;
};
export type AuthorizationAuditV1 = {
    schemaVersion: "v1";
    requestId: string;
    correlationId: string;
    actorUserId: string;
    target: AuthorizationContextV1["target"];
    action: string;
    asOf: string;
    policyVersion: string;
    contextVersions: ContextVersionTokenV1[];
    outcomes: AuthorizationAuditOutcomeV1[];
    primaryDecisionCode: AuthorizationDecisionCodeV1;
};
export declare function isAuthorizationDecisionCodeV1(value: unknown): value is AuthorizationDecisionCodeV1;
export declare function isPermissionActionV1(value: unknown): value is PermissionActionV1;
export declare function isAuthorizationResolutionV1(value: unknown): value is AuthorizationResolutionV1;
export declare function isAuthorizationDimensionV1(value: unknown): value is AuthorizationDimensionV1;
export declare function isContextVersionTokenV1(value: unknown): value is ContextVersionTokenV1;
export declare function isSourceRelationshipFactV1(value: unknown): value is SourceRelationshipFactV1;
export declare function isViewerAuthorizationV1(value: unknown): value is ViewerAuthorizationV1;
export type PermissionAction = "read" | "create" | "update" | "delete" | "submit" | "approve" | "reject" | "assign" | "export";
export type PermissionResource = "workspace" | "user" | "role" | "organization" | "catalog" | "research-proposal" | "approved-project" | "task" | "file" | "dashboard" | "report";
export type PermissionContext = {
    userId?: string;
    systemRole?: import("./system-roles.js").SystemRole;
    organizationUnitIds?: string[];
};
export type PermissionDecision = {
    allowed: boolean;
    reason: string;
};
export declare function evaluatePermission(context: PermissionContext, action: PermissionAction, resource: PermissionResource): PermissionDecision;
