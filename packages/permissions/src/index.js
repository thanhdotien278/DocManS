export { SYSTEM_ROLES } from "./system-roles.js";
import { SYSTEM_ROLES } from "./system-roles.js";
export const AUTHORIZATION_SCHEMA_VERSION_V1 = "v1";
export const AUTHORIZATION_DECISION_CODE_ORDER_V1 = [
    "UNAUTHENTICATED",
    "ACCOUNT_INACTIVE",
    "CONTRACT_VERSION_UNSUPPORTED",
    "CONTRACT_CODE_UNKNOWN",
    "CONTEXT_UNRESOLVED",
    "CONTEXT_STALE",
    "CONTEXT_AMBIGUOUS",
    "CONTEXT_VERSION_MISMATCH",
    "ORG_SCOPE_DENIED",
    "RELATIONSHIP_INACTIVE",
    "WORKFLOW_STATE_DENIED",
    "CONFLICT_DENIED",
    "DELEGATION_INVALID",
    "ACTION_NOT_GRANTED",
    "ALLOWED"
];
export const PERMISSION_ACTION_IDS_V1 = [
    "catalog.read",
    "catalog.manage",
    "proposal.read",
    "proposal.draft.create",
    "proposal.draft.update",
    "proposal.submit",
    "proposal.review.assign",
    "proposal.review.consolidate",
    "proposal.review.finalize",
    "proposal.review.submit-package",
  "proposal.review.progress.read",
    "proposal.review.submit",
    "proposal.supplement.request",
    "proposal.completeness.check",
    "proposal.management-officer.assign",
    "proposal.management-officer.revoke",
    "proposal.decision.approve",
    "proposal.decision.reject",
    "file.read",
    "file.upload",
    "project.read",
    "project.monitor",
    "project.setup.confirm",
    "project.setup.configure",
    "project.plan.maintain",
    "project.officer.assign",
    "project.officer.revoke",
    "project.report.draft",
    "project.report.submit",
    "project.report.review",
    "project.report.request-supplement",
    "project.report.accept",
    "project.evidence.contribute",
    "project.milestone.update-progress",
    "project.adjustment.create",
    "project.adjustment.edit-draft",
    "project.adjustment.submit",
    "project.adjustment.review",
    "project.adjustment.request-supplement",
    "project.adjustment.approve",
    "project.adjustment.reject",
    "project.adjustment.withdraw",
    "project.extension.create",
    "project.extension.edit-draft",
    "project.extension.submit",
    "project.extension.validate",
    "project.extension.prepare",
    "project.extension.request-supplement",
    "project.extension.approve",
    "project.extension.reject",
    "project.extension.withdraw",
    "project.history.read",
    "project.historical.import",
    "project.historical-archive.manage",
    "ethics-dossier.read",
    "ethics-dossier.create",
    "ethics-dossier.edit",
    "ethics-dossier.submit",
    "ethics-dossier.request-supplement",
    "irb-council.read",
    "irb-council.invite",
    "irb-council.revoke",
    "irb-council.respond",
    "irb-council.submit",
    "irb-council.sign",
    "irb-council.review",
    "irb-council.conclude",
    "irb-council.submit-certificate",
    "irb-council.sign-certificate",
    "acceptance-dossier.read",
    "acceptance-dossier.create",
    "acceptance-dossier.edit",
    "acceptance-dossier.contribute",
    "acceptance-dossier.submit",
    "acceptance-dossier.request-supplement",
    "acceptance-council.invite",
    "acceptance-council.revoke",
    "acceptance-council.respond",
    "acceptance-council.submit",
    "acceptance-council.sign",
    "acceptance-council.record-result",
    "researcher-profile.activate",
    "researcher-profile.create",
    "researcher-profile.cv.read",
    "researcher-profile.cv.update",
    "researcher-profile.deactivate",
    "researcher-profile.read",
    "researcher-profile.update",
    "researcher-profile.account.create",
    "researcher-profile.account.link",
    "researcher-profile.account.unlink",
    "researcher-profile.account.reset",
    "researcher-profile.history.read",
    "researcher-profile.publication.manage",
    "researcher-profile.participation.manage",
    "researcher-profile.self.read",
    "researcher-profile.self.update"
];
export const VIEWER_RELATIONSHIP_TYPES_V1 = [
    "PROPOSAL_PI",
    "TOPIC_PI",
    "TOPIC_SECRETARY",
    "TOPIC_MEMBER",
    "REVIEWER_ASSIGNMENT",
    "COUNCIL_MEMBER",
    "COUNCIL_SCIENTIFIC_SECRETARY",
    "ETHICS_REVIEWER_ASSIGNMENT",
    "TASK_ASSIGNEE",
    "PROPOSAL_MANAGEMENT_OFFICER",
    "PROJECT_MANAGEMENT_OFFICER"
];
export const RELATIONSHIP_MULTIPLICITY_V1 = Object.fromEntries(VIEWER_RELATIONSHIP_TYPES_V1.map((type) => [type, "one"]));
export const RELATIONSHIP_FACT_STATUSES_V1 = ["ACTIVE", "SUSPENDED", "ENDED", "REVOKED"];
export function isAuthorizationDecisionCodeV1(value) {
    return typeof value === "string" && AUTHORIZATION_DECISION_CODE_ORDER_V1.includes(value);
}
export function isPermissionActionV1(value) {
    return typeof value === "string" && PERMISSION_ACTION_IDS_V1.includes(value);
}
export function isAuthorizationResolutionV1(value) {
    return value === "RESOLVED_VALUE" || value === "RESOLVED_EMPTY" || value === "NOT_APPLICABLE" || value === "UNRESOLVED" || value === "STALE" || value === "AMBIGUOUS";
}
export function isAuthorizationDimensionV1(value) {
    return value === "systemRole" || value === "organizationScope" || value === "relationship" || value === "assignment" || value === "delegation" || value === "workflowState" || value === "conflict";
}
export function isContextVersionTokenV1(value) {
    if (!value || typeof value !== "object")
        return false;
    const token = value;
    return typeof token.domain === "string" && typeof token.recordId === "string" && Number.isInteger(token.aggregateVersion) && token.aggregateVersion >= 0 && Number.isInteger(token.relationshipVersion) && token.relationshipVersion >= 0 && Number.isInteger(token.conflictVersion) && token.conflictVersion >= 0 && Number.isInteger(token.delegationVersion) && token.delegationVersion >= 0 && typeof token.policyVersion === "string";
}
export function isSourceRelationshipFactV1(value) {
    if (!value || typeof value !== "object")
        return false;
    const fact = value;
    const startsAt = Date.parse(fact.effectiveFrom);
    const endsAt = fact.effectiveUntil === null ? null : Date.parse(fact.effectiveUntil);
    return typeof fact.actorUserId === "string" && fact.actorUserId.length > 0 &&
        typeof fact.domain === "string" && fact.domain.length > 0 && typeof fact.recordId === "string" && fact.recordId.length > 0 &&
        VIEWER_RELATIONSHIP_TYPES_V1.includes(fact.type) && RELATIONSHIP_FACT_STATUSES_V1.includes(fact.status) &&
        Number.isFinite(startsAt) && (endsAt === null || (Number.isFinite(endsAt) && startsAt < endsAt)) &&
        isContextVersionTokenV1(fact.contextVersion);
}
export function isViewerAuthorizationV1(value) {
    if (!value || typeof value !== "object")
        return false;
    const capability = value;
    const relationshipTypes = Array.isArray(capability.viewerRelationships) ? capability.viewerRelationships.map((relationship) => relationship?.type) : [];
    const allowedActions = Array.isArray(capability.allowedActions) ? capability.allowedActions : [];
    const blockedActions = Array.isArray(capability.blockedActions) ? capability.blockedActions.map((action) => action?.action) : [];
    return capability.schemaVersion === AUTHORIZATION_SCHEMA_VERSION_V1 &&
        typeof capability.systemRole === "string" && SYSTEM_ROLES.includes(capability.systemRole) &&
        Array.isArray(capability.viewerRelationships) && capability.viewerRelationships.every((relationship) => typeof relationship?.type === "string" && VIEWER_RELATIONSHIP_TYPES_V1.includes(relationship.type) &&
            (relationship.status === "ACTIVE" || relationship.status === "INACTIVE") &&
            typeof relationship.effectiveFrom === "string" && (typeof relationship.effectiveUntil === "string" || relationship.effectiveUntil === null)) &&
        Array.isArray(capability.viewerRelationships) && isSortedUnique(relationshipTypes) && capability.viewerRelationships.every((relationship) => typeof relationship?.type === "string" && VIEWER_RELATIONSHIP_TYPES_V1.includes(relationship.type)) &&
        Array.isArray(capability.allowedActions) && isSortedUnique(allowedActions) && capability.allowedActions.every(isPermissionActionV1) &&
        Array.isArray(capability.blockedActions) && capability.blockedActions.every((action) => typeof action?.action === "string" && isPermissionActionV1(action.action) && isAuthorizationDecisionCodeV1(action.code) && typeof action.reason === "string") &&
        isSortedUnique(blockedActions) && !blockedActions.some((action) => allowedActions.includes(action)) &&
        typeof capability.policyVersion === "string" && typeof capability.evaluatedAsOf === "string" && isContextVersionTokenV1(capability.contextVersion);
}
function isSortedUnique(values) {
    return values.every((value, index) => index === 0 || values[index - 1] < value);
}
export function evaluatePermission(context, action, resource) {
    if (!context.userId || !context.systemRole) {
        return { allowed: false, reason: "Missing authenticated actor context." };
    }
    if (!SYSTEM_ROLES.includes(context.systemRole)) {
        return { allowed: false, reason: "Invalid system role context." };
    }
    if (context.systemRole === "SYSTEM_ADMIN" && ["user", "role", "organization", "catalog"].includes(resource) && ["read", "create", "update", "delete"].includes(action)) {
        return { allowed: true, reason: "System administrator can manage platform foundation resources." };
    }
    if (!context.organizationUnitIds?.length) {
        return { allowed: false, reason: "Missing organization scope context." };
    }
    if (resource === "dashboard" && action === "read") {
        return { allowed: true, reason: "Authenticated scoped users can read their dashboard context." };
    }
    return { allowed: false, reason: "Permission policy denies this action for the current role and scope." };
}
