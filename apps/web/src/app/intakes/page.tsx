"use client";

import { useSession } from "@/components/auth/session-provider";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { ProposalIntakePeriodsPanel } from "@/components/proposal-intake-periods/proposal-intake-periods-panel";

// permission-matrix: TP, CV quản lý; TB, PP chỉ đọc. Nhà nghiên cứu vẫn đọc đợt đang mở qua API khi tạo hồ sơ.
const ALLOWED_ROLES = ["RESEARCH_MANAGEMENT_HEAD", "RESEARCH_MANAGEMENT_STAFF", "RESEARCH_BOARD_HEAD", "RESEARCH_MANAGEMENT_DEPUTY_HEAD"];

export default function IntakePeriodsPage() {
  const { account, isLoading } = useSession();
  const canView = ALLOWED_ROLES.includes(account?.systemRole ?? "");

  return (
    <>
      <Breadcrumb items={[{ label: "Dashboard", href: "/dashboard" }, { label: "Đợt tiếp nhận" }]} />
      <PageHeader
        eyebrow="Tiếp nhận"
        title="Đợt tiếp nhận hồ sơ"
        description="Quản lý khung thời gian, phạm vi áp dụng và danh sách tài liệu bắt buộc cho quy trình nộp hồ sơ đề tài."
      />
      {canView ? <ProposalIntakePeriodsPanel /> : isLoading ? null : (
        <EmptyState title="Không có quyền truy cập" message="Trang đợt tiếp nhận dành cho cán bộ quản lý nghiên cứu." />
      )}
    </>
  );
}
