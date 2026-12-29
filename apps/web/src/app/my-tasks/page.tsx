import { MyTasksPanel } from "@/components/my-tasks/my-tasks-panel";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { PageHeader } from "@/components/ui/page-header";

export default function MyTasksPage() {
  return (
    <>
      <Breadcrumb items={[{ label: "Dashboard", href: "/dashboard" }, { label: "Việc của tôi" }]} />
      <PageHeader eyebrow="Nhiệm vụ" title="Việc của tôi" description="Việc đang chờ bạn xử lý, tính từ dữ liệu hồ sơ, đề tài và tờ trình hiện hành." />
      <MyTasksPanel />
    </>
  );
}
