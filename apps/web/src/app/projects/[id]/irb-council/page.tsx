import { Breadcrumb } from "@/components/ui/breadcrumb";
import { PageHeader } from "@/components/ui/page-header";
import { IrbCouncilPanel } from "@/components/projects/irb-council-panel";

export default async function IrbCouncilPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <>
      <Breadcrumb
        items={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Theo dõi đề tài", href: "/projects" },
          { label: "Chi tiết đề tài", href: `/projects/${id}` },
          { label: "Hội đồng đạo đức (IRB)" }
        ]}
      />
      <PageHeader
        eyebrow="Thẩm định đạo đức"
        title="Hội đồng Đạo đức (IRB)"
        description="Lập thành phần hội đồng, lưu ngày họp dự kiến, gửi lời mời và phản hồi tham gia hội đồng đạo đức."
      />
      <IrbCouncilPanel projectId={id} />
    </>
  );
}
