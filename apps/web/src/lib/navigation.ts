import { ClipboardCheck } from "lucide-react";
import {
  getNavigationItems as getRoleNavigationItems,
  type NavigationItem,
  type UserRole
} from "@/fixtures/shell-context";

export type NavigationGroup = {
  id: string;
  label: string;
  items: NavigationItem[];
};

export function getNavigationItems(role: UserRole) {
  const items = [...getRoleNavigationItems(role)];
  if (role === "SYSTEM_ADMIN" && !items.some((item) => item.href === "/researcher-profiles")) {
    const profileItem = getRoleNavigationItems("RESEARCH_MANAGEMENT_STAFF").find((item) => item.href === "/researcher-profiles");
    if (profileItem) items.push(profileItem);
  }
  if (role !== "SYSTEM_ADMIN" && role !== "STUDENT_USER" && !items.some((item) => item.href === "/invitation-to-review")) items.push({ href: "/invitation-to-review", label: "Được mời phản biện", icon: ClipboardCheck });
  if (!NO_TASK_ROLES.includes(role)) items.splice(1, 0, { href: "/my-tasks", label: "Việc của tôi", icon: ClipboardCheck });
  return role === "EXTERNAL_RESEARCHER_USER" ? items.map((item) => ({ ...item, label: EXTERNAL_LABELS[item.href] ?? item.label })) : items;
}

// Vai trò không có việc nghiệp vụ trên /my-tasks (ma trận phân quyền).
const NO_TASK_ROLES: UserRole[] = ["SYSTEM_ADMIN", "STUDENT_USER"];

const EXTERNAL_LABELS: Record<string, string> = { "/my-proposals": "Hồ sơ tôi tham gia", "/my-projects": "Đề tài tôi tham gia", "/invitation-to-review": "Được mời phản biện" };

const ADMIN_GROUPS: Array<{ id: string; label: string; hrefs: string[] }> = [
  { id: "overview", label: "Tổng quan", hrefs: ["/dashboard"] },
  { id: "accounts", label: "Tài khoản & Tổ chức", hrefs: ["/users", "/registration-requests", "/roles", "/units", "/researcher-profiles"] },
  { id: "system", label: "Hệ thống & Tài nguyên", hrefs: ["/catalogs", "/system-settings", "/system-logs", "/documents"] }
];

const WORKSPACE_GROUPS: Array<{ id: string; label: string; hrefs: string[] }> = [
  { id: "daily", label: "Tác nghiệp hàng ngày", hrefs: ["/dashboard", "/my-tasks", "/approvals", "/proposals", "/my-proposals", "/invitation-to-review"] },
  { id: "research", label: "Quản lý nghiên cứu", hrefs: ["/intakes", "/reviews", "/projects", "/my-projects", "/student-research", "/student-profile"] },
  { id: "resources", label: "Hội nghị & Tài nguyên", hrefs: ["/conferences", "/my-conferences", "/reports", "/researcher-profiles", "/my-profile", "/registration-requests", "/notifications", "/documents"] }
];

export function getInstitutionalNavigation(role: UserRole): NavigationGroup[] {
  const items = getNavigationItems(role);
  const spec = role === "SYSTEM_ADMIN" ? ADMIN_GROUPS : WORKSPACE_GROUPS;
  const assigned = new Set<string>();
  const groups: NavigationGroup[] = [];

  for (const group of spec) {
    const matched = items.filter((item) => group.hrefs.includes(item.href));
    if (matched.length > 0) {
      matched.forEach((item) => assigned.add(item.href));
      groups.push({ id: group.id, label: group.label, items: matched });
    }
  }

  const remaining = items.filter((item) => !assigned.has(item.href));
  if (remaining.length > 0) {
    if (groups.length > 0) {
      groups[groups.length - 1].items.push(...remaining);
    } else {
      groups.push({ id: "other", label: "Điều hướng chính", items: remaining });
    }
  }

  return groups;
}
