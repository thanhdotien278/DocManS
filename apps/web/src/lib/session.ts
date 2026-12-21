import type { SystemRole } from "@rtms/permissions";

export const AUTH_SESSION_COOKIE = "rtms_session";
export const SECURE_AUTH_SESSION_COOKIE = "__Host-rtms_session";
export const PUBLIC_ROUTES = ["/login", "/password-reset", "/forgot-password", "/register", "/conference-invitation"];

export type CurrentUser = {
  mustChangePassword?: boolean;
  loginOtp?: { required: boolean; enabled: boolean; modeActive?: boolean };
  researcherProfileId?: string;
  positions?: string[];
  id: string;
  username: string;
  displayName: string;
  systemRole: SystemRole;
  unit: string;
  displayFullName?: string;
  displayUnit?: string;
  organizationScopes?: Array<{
    id: string;
    code: string;
    name: string;
  }>;
};

export type ShellAccount = {
  mustChangePassword?: boolean;
  researcherProfileId?: string;
  id: string;
  username: string;
  name: string;
  systemRole: CurrentUser["systemRole"];
  systemRoleLabel: string;
  unit: string;
  positions: string[];
  initials: string;
  organizationScopes?: CurrentUser["organizationScopes"];
  loginOtp?: CurrentUser["loginOtp"];
};

export function getApiBaseUrl() {
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
}

export function toShellAccount(user: CurrentUser): ShellAccount {
  return {
    mustChangePassword: user.mustChangePassword,
    researcherProfileId: user.researcherProfileId,
    id: user.id,
    username: user.username,
    name: user.displayFullName ?? user.displayName,
    systemRole: user.systemRole,
    systemRoleLabel: getSystemRoleLabel(user.systemRole),
    unit: user.displayUnit ?? user.unit,
    positions: user.positions ?? [],
    initials: user.displayName.trim().split(/\s+/).pop()?.charAt(0).toUpperCase() || "U",
    organizationScopes: user.organizationScopes,
    loginOtp: user.loginOtp
  };
}

export function getSystemRoleLabel(systemRole: CurrentUser["systemRole"]) {
  return systemRole === "STUDENT_USER"
    ? "Sinh viên"
    : systemRole === "SYSTEM_ADMIN"
    ? "Quản trị hệ thống"
    : systemRole === "RESEARCH_MANAGEMENT_STAFF"
      ? "Chuyên viên quản lý khoa học"
      : systemRole === "RESEARCH_MANAGEMENT_HEAD"
        ? "Trưởng phòng quản lý khoa học"
      : systemRole === "RESEARCH_MANAGEMENT_DEPUTY_HEAD"
        ? "Phó phòng KHQS"
      : systemRole === "RESEARCH_BOARD_HEAD"
        ? "Trưởng ban QLKH"
      : systemRole === "SCIENCE_DEPUTY_DIRECTOR"
        ? "Phó Giám đốc phụ trách Khoa học"
      : systemRole === "LEADERSHIP_APPROVAL_AUTHORITY"
        ? "Lãnh đạo phê duyệt"
        : systemRole === "RESEARCH_OVERSIGHT_AUTHORITY"
          ? "Lãnh đạo giám sát nghiên cứu"
        : systemRole === "RESEARCHER_INTERNAL_USER"
          ? "Người dùng nghiên cứu nội bộ"
          : "Nhà nghiên cứu bên ngoài";
}
