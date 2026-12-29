"use client";

import { AdminUsersPanel } from "@/components/admin/admin-users-panel";
import { useSession } from "@/components/auth/session-provider";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";

export default function UsersPage() {
  const { account, isLoading } = useSession();
  if (account?.systemRole !== "SYSTEM_ADMIN") {
    return isLoading ? null : <EmptyState title="Không có quyền truy cập" message="Trang quản trị tài khoản dành cho quản trị viên hệ thống." />;
  }
  return (
    <>
      <Breadcrumb items={[{ label: "Quản trị" }, { label: "Người dùng" }]} />
      <PageHeader
        eyebrow="Quản trị truy cập"
        title="Người dùng, vai trò và phạm vi đơn vị"
        description="Tạo tài khoản nội bộ, khóa hoặc mở tài khoản, và gán vai trò cùng phạm vi dữ liệu theo đơn vị."
      />
      <AdminUsersPanel />
    </>
  );
}
