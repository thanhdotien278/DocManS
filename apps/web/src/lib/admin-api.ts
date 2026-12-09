import { apiFetch } from "@/lib/csrf";
import { getApiBaseUrl } from "@/lib/session";

export type UserPosition = { organizationUnitId: string; unitName?: string; positionCode: string; label?: string };

export type UnitTypeDefinition = { code: string; label: string; positions: Array<{ code: string; label: string; max: number }> };

export type AdminUser = {
  id: string;
  username: string;
  displayName: string;
  status: string;
  systemRole: string | null;
  unit: string;
  /** Thư công vụ: đăng nhập bằng thư và nhận mã xác thực hai lớp. */
  credentialEmail?: string | null;
  organizationUnitId?: string;
  /** Chức danh tại đơn vị (chỉ để hiển thị). */
  positions?: UserPosition[];
};

export type AdminRole = {
  id: string;
  code: string;
  label: string;
  status: string;
};

export type OrganizationUnit = {
  id: string;
  code: string;
  name: string;
  status: string;
  parentId?: string | null;
  /** INSTITUTE (Viện), DEPARTMENT (Phòng), FACULTY (Khoa), DIVISION (Bộ môn), OTHER. */
  unitType?: string;
  unitTypeLabel?: string;
  positions?: Array<{ userId: string; displayName: string; userStatus: string; positionCode: string; label: string }>;
};

export type CatalogItem = {
  id: string;
  type: string;
  code: string;
  name: string;
  description?: string | null;
  status: string;
};

export type SystemParameter = {
  id: string;
  key: string;
  value: string;
  label: string;
};

export type NotificationTemplate = {
  id: string;
  key: string;
  subject: string;
  body: string;
  status: string;
};

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...init?.headers
    }
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(readApiErrorMessage(body) ?? "Không thể xử lý yêu cầu. Vui lòng kiểm tra quyền truy cập hoặc thử lại.");
  }

  return (await response.json()) as T;
}

function readApiErrorMessage(body: unknown) {
  if (!body || typeof body !== "object") {
    return null;
  }

  const message = (body as { message?: unknown }).message;
  if (typeof message === "string") {
    return message;
  }
  if (Array.isArray(message) && message.every((item) => typeof item === "string")) {
    return message.join(" ");
  }

  return null;
}

export type UserFilterInput = {
  keyword?: string;
  search?: string;
  systemRole?: string;
  organizationId?: string;
  organization?: string;
  status?: string;
};

function userFilterQuery(filters?: UserFilterInput) {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(filters ?? {})) {
    if (value) {
      params.set(key, value);
    }
  }

  const query = params.toString();
  return query ? `?${query}` : "";
}

export async function loadAdminAccessData(filters?: UserFilterInput) {
  const [users, roles, organizationUnits] = await Promise.all([
    requestJson<{ users: AdminUser[]; total?: number }>(`/users${userFilterQuery(filters)}`),
    requestJson<{ roles: AdminRole[] }>("/roles"),
    requestJson<{ organizationUnits: OrganizationUnit[] }>("/organization-units")
  ]);

  return {
    users: users.users,
    total: users.total ?? users.users.length,
    roles: roles.roles,
    organizationUnits: organizationUnits.organizationUnits
  };
}

export async function createAdminUser(input: {
  username: string;
  displayName: string;
  password: string;
  systemRole: string;
  organizationUnitId: string;
  credentialEmail?: string;
}) {
  return requestJson<{ user: AdminUser }>("/users", {
    method: "POST",
    body: JSON.stringify(input)
  });
}

export async function updateAdminUserStatus(userId: string, status: string) {
  return requestJson<{ user: AdminUser }>(`/users/${userId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status })
  });
}

export async function loadPositionCatalog() {
  return (await requestJson<{ unitTypes: UnitTypeDefinition[] }>("/organization-units/position-catalog")).unitTypes;
}

export async function setAdminUserPositions(userId: string, positions: UserPosition[]) {
  return requestJson<{ user: AdminUser }>(`/users/${userId}/positions`, {
    method: "PUT",
    body: JSON.stringify({ positions: positions.map(({ organizationUnitId, positionCode }) => ({ organizationUnitId, positionCode })) })
  });
}

export async function updateAdminUser(
  userId: string,
  input: {
    displayName: string;
    systemRole: string;
    organizationUnitId: string;
    credentialEmail?: string;
  }
) {
  return requestJson<{ user: AdminUser }>(`/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(input)
  });
}

export async function initiateAdminPasswordReset(userId: string) {
  return requestJson<{ token: string; expiresAt: string }>(`/users/${userId}/password-reset`, {
    method: "POST",
    body: JSON.stringify({})
  });
}

export async function loadCatalogItems(type?: string) {
  const query = type ? `?type=${encodeURIComponent(type)}` : "";
  const response = await requestJson<{ items: CatalogItem[] }>(`/catalogs${query}`);
  return response.items;
}

export async function createCatalogItem(input: {
  type: string;
  code: string;
  name: string;
  description?: string;
}) {
  return requestJson<{ item: CatalogItem }>("/catalogs", {
    method: "POST",
    body: JSON.stringify(input)
  });
}

export async function updateCatalogItem(
  itemId: string,
  input: {
    name?: string;
    description?: string;
    status?: string;
  }
) {
  return requestJson<{ item: CatalogItem }>(`/catalogs/${itemId}`, {
    method: "PATCH",
    body: JSON.stringify(input)
  });
}

export async function softDeleteCatalogItem(itemId: string) {
  return requestJson<{ item: CatalogItem }>(`/catalogs/${itemId}`, {
    method: "DELETE"
  });
}

export async function loadAdminConfig() {
  const [parameters, templates] = await Promise.all([
    requestJson<{ parameters: SystemParameter[] }>("/config/system-parameters"),
    requestJson<{ templates: NotificationTemplate[] }>("/config/notification-templates")
  ]);

  return {
    parameters: parameters.parameters,
    templates: templates.templates
  };
}

export async function updateSystemParameter(input: { key: string; value: string; label: string }) {
  return requestJson<{ parameter: SystemParameter }>("/config/system-parameters", {
    method: "PUT",
    body: JSON.stringify(input)
  });
}

export async function updateNotificationTemplate(input: { key: string; subject: string; body: string }) {
  return requestJson<{ template: NotificationTemplate }>("/config/notification-templates", {
    method: "PUT",
    body: JSON.stringify(input)
  });
}

export async function loadAllOrganizationUnits() {
  return (await requestJson<{ organizationUnits: OrganizationUnit[] }>("/organization-units?includeInactive=true")).organizationUnits;
}

export async function createOrganizationUnit(input: { code: string; name: string; unitType?: string }) {
  return requestJson<{ organizationUnit: OrganizationUnit }>("/organization-units", {
    method: "POST",
    body: JSON.stringify(input)
  });
}

export async function updateOrganizationUnit(unitId: string, input: { name: string; parentId?: string; unitType?: string }) {
  return requestJson<{ organizationUnit: OrganizationUnit }>(`/organization-units/${unitId}`, {
    method: "PATCH",
    body: JSON.stringify(input)
  });
}

export async function updateOrganizationUnitStatus(unitId: string, status: string) {
  return requestJson<{ organizationUnit: OrganizationUnit }>(`/organization-units/${unitId}`, {
    method: "PATCH",
    body: JSON.stringify({ status })
  });
}

export type CouncilFormationConfig = {
  councilType: string;
  councilTypeLabel: string;
  allowedRoles: string[];
  memberCount: number;
  minMemberCount: number;
  maxMemberCount: number;
  enforced: boolean;
  isDefault: boolean;
  corrupt?: boolean;
  updatedAt: string | null;
};

export type CouncilSelectableRole = { code: string; label: string };

export async function loadCouncilFormationConfig() {
  return requestJson<{ configs: CouncilFormationConfig[]; selectableRoles: CouncilSelectableRole[] }>("/config/council-formation");
}

export async function updateCouncilFormationConfig(councilType: string, input: { allowedRoles: string[]; memberCount: number }) {
  return requestJson<{ config: CouncilFormationConfig }>(`/config/council-formation/${encodeURIComponent(councilType)}`, {
    method: "PUT",
    body: JSON.stringify(input)
  });
}

export type ParticipantPolicyEntry = { pi: boolean; view: boolean; manage: boolean };
export type ParticipantPolicyConfig = {
  policy: Record<string, ParticipantPolicyEntry>;
  roles: Array<{ code: string; label: string }>;
  isDefault: boolean;
  updatedAt: string | null;
};

export async function loadParticipantPolicy() {
  return requestJson<ParticipantPolicyConfig>("/config/participant-policy");
}

export async function updateParticipantPolicy(policy: Record<string, ParticipantPolicyEntry>) {
  return requestJson<ParticipantPolicyConfig>("/config/participant-policy", {
    method: "PUT",
    body: JSON.stringify({ policy })
  });
}

export type AdminDashboardOverview = {
  generatedAt: string;
  accounts: { total: number; byStatus: Record<string, number>; mustChangePassword: number; roleIssues: number };
  roles: Array<{ code: string; label: string; active: number }>;
  pendingAccounts: Array<{
    id: string;
    username: string | null;
    displayName: string;
    status: string;
    systemRole: string | null;
    roleLabel: string | null;
    unit: string;
    createdAt: string;
  }>;
  sessions: { active: number; users: number };
  logins: {
    days: Array<{ date: string; success: number; failure: number }>;
    success24h: number;
    failure24h: number;
    failedAccounts: Array<{ username: string | null; displayName: string; status: string; failures: number; lastAt: string }>;
    unknownAccountFailures: number;
  };
  units: { active: number; withAccounts: number; top: Array<{ id: string; name: string; active: number }>; noPrimaryUnit: number };
  catalogs: Array<{ type: string; active: number }>;
  recentAdminActions: Array<{ id: string; action: string; label: string; actor: string; targetEntity: string | null; timestamp: string }>;
};

export async function loadAdminDashboard() {
  return requestJson<AdminDashboardOverview>("/admin/dashboard");
}
