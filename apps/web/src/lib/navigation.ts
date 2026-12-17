import { ClipboardCheck } from "lucide-react";
import {
  getNavigationItems as getRoleNavigationItems,
  type UserRole
} from "@/fixtures/shell-context";

export function getNavigationItems(role: UserRole) {
  const items = [...getRoleNavigationItems(role)];
  if (role === "SYSTEM_ADMIN" && !items.some((item) => item.href === "/researcher-profiles")) {
    const profileItem = getRoleNavigationItems("RESEARCH_MANAGEMENT_STAFF").find((item) => item.href === "/researcher-profiles");
    if (profileItem) items.push(profileItem);
  }
  if (role !== "SYSTEM_ADMIN" && role !== "STUDENT_USER" && !items.some((item) => item.href === "/invitation-to-review")) items.push({ href: "/invitation-to-review", label: "Được mời phản biện", icon: ClipboardCheck });
  return role === "EXTERNAL_RESEARCHER_USER" ? items.map((item) => ({ ...item, label: EXTERNAL_LABELS[item.href] ?? item.label })) : items;
}

const EXTERNAL_LABELS: Record<string, string> = { "/my-proposals": "Hồ sơ tôi tham gia", "/my-projects": "Đề tài tôi tham gia", "/invitation-to-review": "Được mời phản biện" };
