import { Breadcrumb } from "@/components/ui/breadcrumb";
import { PageHeader } from "@/components/ui/page-header";
import { HistoricalProjectImportPanel } from "@/components/projects/historical-project-import-panel";

export default function HistoricalProjectImportPage() {
  return (
    <>
      <Breadcrumb items={[{ label: "Dashboard", href: "/dashboard" }, { label: "Theo dõi đề tài", href: "/projects" }, { label: "Nhập đề tài các năm trước" }]} />
      <PageHeader
        eyebrow="Quản lý đề tài"
        title="Nhập đề tài các năm trước"
        description="Số hoá đề tài từ các năm trước bằng biểu mẫu chi tiết hoặc nhập hàng loạt từ tệp Excel (.xlsx)."
      />
      <HistoricalProjectImportPanel />
    </>
  );
}
