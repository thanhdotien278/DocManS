import { Breadcrumb } from "@/components/ui/breadcrumb";
import { PageHeader } from "@/components/ui/page-header";
import { ProposalDetailWorkspace } from "@/components/research-proposals/proposal-detail-workspace";

export default async function ProposalDetailPage({
  params
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <>
      <Breadcrumb
        items={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Quản lý đề tài", href: "/proposals" },
          { label: "Chi tiết hồ sơ" }
        ]}
      />
      <div className="inst-detail-page-header">
        <PageHeader
          eyebrow="Chi tiết hồ sơ"
          title="Hồ sơ đề xuất"
          description="Thông tin, tài liệu, tiến trình xử lý và lịch sử của hồ sơ đề xuất đề tài."
        />
      </div>
      <ProposalDetailWorkspace proposalId={id} />
    </>
  );
}
