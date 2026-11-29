"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CatalogItem } from "@/lib/admin-api";
import { loadProposalCatalogs,
  relationshipLabel
} from "@/lib/research-proposals-api";
import { getResearcherProfile, loadResearcherProfileCatalogs } from "@/lib/researcher-profiles-api";
import { ProposalMembersEditor } from "@/components/research-proposals/proposal-members-editor";
import { useEffect, useMemo, useState } from "react";
import { Eye, FileText, Plus, Save, Search } from "lucide-react";
import { useSession } from "@/components/auth/session-provider";
import { useI18n } from "@/lib/i18n";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { loadProposalIntakePeriods, type ProposalIntakePeriod } from "@/lib/proposal-intake-periods-api";
import { formatVndNumber, parseVndNumber } from "@/lib/vietnamese-currency";
import {
  createResearchProposalDraft,
  loadResearchProposals,
  type ProposalDraftInput,
  type ResearchProposal
} from "@/lib/research-proposals-api";

type LoadState = "loading" | "ready" | "error";

function formatDate(value: string, none = "Chưa có") {
  return value ? new Intl.DateTimeFormat("vi-VN").format(new Date(value)) : none;
}

function todayInput(offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function defaultForm(hostOrganizationUnitId = ""): ProposalDraftInput {
  return {
    intakePeriodId: "",
    title: "",
    hostOrganizationUnitId,
    researchFieldCode: "biomedical-tech",
    proposalTypeCode: "academy-level",
    proposalNatureCode: "military",
    startDate: todayInput(30),
    endDate: todayInput(210),
    objectives: "",
    summary: "",
    budgetMetadata: { currency: "VND" },
    members: []
  };
}

export function ResearchProposalsPanel({ allowCreate, creationOnly = false, initialReviewQueue = "" }: { allowCreate: boolean; creationOnly?: boolean; initialReviewQueue?: string }) {
  const { t, tf } = useI18n();
  const none = t("Chưa có");
  const router = useRouter();
  const { account } = useSession();
  const [catalogs, setCatalogs] = useState<CatalogItem[]>([]);
  const [unitOptions, setUnitOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [piUnit, setPiUnit] = useState<{ name: string; id: string } | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [proposals, setProposals] = useState<ResearchProposal[]>([]);
  const [intakes, setIntakes] = useState<ProposalIntakePeriod[]>([]);
  const [keyword, setKeyword] = useState("");
  const [reviewQueue, setReviewQueue] = useState(initialReviewQueue);
  const [statusFilter, setStatusFilter] = useState("");
  const [managementOfficerFilter, setManagementOfficerFilter] = useState("");
  const [form, setForm] = useState<ProposalDraftInput>(() => defaultForm());
  const [formError, setFormError] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function refresh() {
    setState("loading");
    try {
      const [proposalData, intakeData] = await Promise.all([creationOnly ? Promise.resolve([]) : loadResearchProposals(), (allowCreate && account?.systemRole !== "EXTERNAL_RESEARCHER_USER") || account?.systemRole === "RESEARCH_MANAGEMENT_STAFF" ? loadProposalIntakePeriods() : Promise.resolve([])]);
      setProposals(proposalData);
      setIntakes(intakeData);
      setState("ready");
      setForm((current) => ({
        ...current,
        intakePeriodId: current.intakePeriodId || intakeData.find((intake) => intake.capabilities?.canCreateProposal)?.id || ""
      }));
    } catch {
      setState("error");
    }
  }

  useEffect(() => {
    void loadProposalCatalogs().then(setCatalogs).catch(() => setMessage(t("Không tải được danh mục. Vui lòng tải lại.")));
    void refresh();
    if (!allowCreate) return;
    // Mặc định đơn vị chủ trì = "Đơn vị quản lý / Đơn vị công tác" của PI (khớp theo tên), dự phòng đơn vị quản lý của hồ sơ.
    void loadResearcherProfileCatalogs().then((cat) => setUnitOptions(cat.organizationUnitOptions ?? [])).catch(() => setMessage(t("Không tải được danh sách đơn vị. Vui lòng tải lại.")));
    void getResearcherProfile("my-profile").then(({ profile }) => setPiUnit({ name: profile.curriculumVitae?.personalInfo?.organization?.trim() ?? "", id: profile.managementOrganization?.id ?? "" })).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!piUnit || !unitOptions.length) return;
    const defaultId = unitOptions.find((unit) => unit.name === piUnit.name)?.id ?? (unitOptions.some((unit) => unit.id === piUnit.id) ? piUnit.id : "");
    setForm((current) => ({ ...current, hostOrganizationUnitId: current.hostOrganizationUnitId || defaultId }));
  }, [piUnit, unitOptions]);

  const selectedIntake = intakes.find((intake) => intake.id === form.intakePeriodId);
  const intakeUnitIds = selectedIntake?.applicableOrganizationUnitIds?.length ? selectedIntake.applicableOrganizationUnitIds : selectedIntake?.applicableOrganizationUnitId ? [selectedIntake.applicableOrganizationUnitId] : [];
  const hostUnitChoices = intakeUnitIds.length ? unitOptions.filter((unit) => intakeUnitIds.includes(unit.id)) : unitOptions;

  const officerWorkloads = useMemo(() => {
    const workload = new Map<string, { displayName: string; count: number }>();
    let unassigned = 0;
    let unresolved = 0;
    for (const proposal of proposals) {
      const state = proposal.managementOfficer;
      if (state && !state.resolved) {
        unresolved += 1;
        continue;
      }
      const officer = state?.current;
      if (!officer) {
        unassigned += 1;
        continue;
      }
      const current = workload.get(officer.officerUserId);
      workload.set(officer.officerUserId, {
        displayName: officer.officerDisplayName,
        count: (current?.count ?? 0) + 1
      });
    }
    return {
      entries: [...workload.entries()].sort((a, b) => a[1].displayName.localeCompare(b[1].displayName, "vi")),
      unassigned,
      unresolved
    };
  }, [proposals]);

  const filteredProposals = useMemo(() => {
    const normalizedKeyword = keyword.trim().toLowerCase();
    return proposals.filter((proposal) => {
      const matchesKeyword =
        !normalizedKeyword ||
        proposal.title.toLowerCase().includes(normalizedKeyword) ||
        proposal.code.toLowerCase().includes(normalizedKeyword);
      const matchesStatus = !statusFilter || proposal.status === statusFilter;
      const officerState = proposal.managementOfficer;
      const officerId = officerState && !officerState.resolved
        ? "unresolved"
        : officerState?.current?.officerUserId ?? "unassigned";
      const matchesOfficer = !managementOfficerFilter || officerId === managementOfficerFilter;
      const flow = proposal.reviewWorkflow;
      const matchesQueue = !reviewQueue || Boolean(flow && (
        (reviewQueue === "recheck" && ["submitted", "resubmitted"].includes(proposal.status) && !flow.completenessChecked) ||
        (reviewQueue === "assign" && ["submitted", "resubmitted"].includes(proposal.status) && flow.completenessChecked) ||
        (reviewQueue === "pending" && proposal.status === "under_review" && !flow.readyForSynthesis) ||
        (reviewQueue === "overdue" && proposal.status === "under_review" && flow.overdueCount > 0) ||
        (reviewQueue === "synthesis" && proposal.status === "under_review" && flow.readyForSynthesis)
      ));
      return matchesKeyword && matchesStatus && matchesOfficer && matchesQueue;
    });
  }, [keyword, managementOfficerFilter, proposals, statusFilter, reviewQueue]);

  const showManagementOfficerFilter = account?.systemRole === "RESEARCH_MANAGEMENT_HEAD";

  function managementOfficerLabel(proposal: ResearchProposal) {
    const state = proposal.managementOfficer;
    if (state && !state.resolved) return { label: t("Chưa xác định"), detail: t("Không xác định được ngữ cảnh phân công") };
    if (!state?.current) return { label: t("Chưa phân công"), detail: t("Cần Trưởng phòng phân công") };
    return { label: state.current.officerDisplayName, detail: `${state.current.officerUsername || t("Không có tài khoản")}` };
  }


  function validateForm() {
    const errors: Record<string, string> = {};
    if (!form.intakePeriodId) {
      errors.intakePeriodId = t("Chọn đợt tiếp nhận đang mở.");
    }
    if (!form.title?.trim()) {
      errors.title = t("Nhập tên đề tài.");
    }
    if (!form.hostOrganizationUnitId?.trim()) {
      errors.hostOrganizationUnitId = t("Chọn đơn vị chủ trì.");
    }
    if (form.startDate && form.endDate && new Date(form.endDate).getTime() <= new Date(form.startDate).getTime()) {
      errors.endDate = t("Ngày kết thúc phải sau ngày bắt đầu.");
    }
    setFormError(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleCreateDraft(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: ProposalDraftInput = {
        ...form,
        budgetMetadata: {
          amount: Number(form.budgetMetadata?.amount ?? 0),
          currency: form.budgetMetadata?.currency || "VND"
        },
        members: form.members?.filter((member) => member.researcherProfileId || (member.name.trim() && member.role.trim() && member.organization.trim()))
      };
      const result = await createResearchProposalDraft(payload);
      router.push(`/proposals/${result.proposal.id}`);
      setMessage(t("Đã lưu hồ sơ nháp."));
      setProposals((current) => [result.proposal, ...current]);
      setForm({ ...defaultForm(), hostOrganizationUnitId: form.hostOrganizationUnitId });
    } catch (error) {
      setMessage("");
      setFormError({ submit: error instanceof Error ? error.message : t("Không thể tạo hồ sơ nháp.") });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className={creationOnly ? "proposal-create-page" : "grid"}>
      {!creationOnly ? <SectionCard title={t("Danh sách hồ sơ")} subtitle={t("Theo dõi hồ sơ theo đợt tiếp nhận và trạng thái")} action={allowCreate && intakes.some((intake) => intake.capabilities?.canCreateProposal) ? <Link className="button primary" href="/my-proposals/new"><Plus size={18} aria-hidden="true" />{t("Tạo hồ sơ")}</Link> : undefined}>
        <div className="filter-bar">
          <label className="filter-field">
            <span>{t("Từ khóa")}</span>
            <span className="field-input plain">
              <Search size={16} aria-hidden="true" />
              <input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder={t("Tên đề tài hoặc mã hồ sơ")} />
            </span>
          </label>
          <label className="filter-field">
            <span>{t("Trạng thái")}</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">{t("Tất cả")}</option>
              <option value="draft">{t("Nháp")}</option>
              <option value="submitted">{t("Đã nộp")}</option>
              <option value="supplement_requested">{t("Chờ bổ sung")}</option>
              <option value="resubmitted">{t("Đã nộp lại")}</option>
              <option value="under_review">{t("Đang đánh giá")}</option>
              <option value="ready_for_approval">{t("Chờ phê duyệt")}</option>
              <option value="approved">{t("Đã duyệt")}</option>
              <option value="rejected">{t("Từ chối")}</option>
            </select>
          </label>
          {["RESEARCH_MANAGEMENT_HEAD", "RESEARCH_MANAGEMENT_STAFF"].includes(account?.systemRole ?? "") ? <label className="filter-field">
            <span>{t("Công việc đánh giá")}</span>
            <select value={reviewQueue} onChange={(event) => setReviewQueue(event.target.value)}>
              <option value="">{t("Tất cả")}</option>
              <option value="recheck">{t("Chờ kiểm tra đầy đủ")}</option>
              <option value="assign">{t("Đủ điều kiện phân công")}</option>
              <option value="pending">{t("Đang chờ phiếu đánh giá")}</option>
              <option value="overdue">{t("Có phiếu quá hạn")}</option>
              <option value="synthesis">{t("Đủ phiếu — chờ Trưởng phòng tổng hợp")}</option>
            </select>
          </label> : null}
          {showManagementOfficerFilter ? (
            <label className="filter-field">
              <span>{t("Cán bộ phụ trách")}</span>
              <select value={managementOfficerFilter} onChange={(event) => setManagementOfficerFilter(event.target.value)}>
                <option value="">{tf("Tất cả ({count})", { count: proposals.length })}</option>
                <option value="unassigned">{tf("Chưa phân công ({count})", { count: officerWorkloads.unassigned })}</option>
                {officerWorkloads.entries.map(([officerId, item]) => (
                  <option key={officerId} value={officerId}>{item.displayName} ({item.count})</option>
                ))}
                {officerWorkloads.unresolved ? <option value="unresolved">{tf("Chưa xác định ({count})", { count: officerWorkloads.unresolved })}</option> : null}
              </select>
            </label>
          ) : null}
        </div>
        {showManagementOfficerFilter ? (
          <p className="record-meta" role="status">
            {tf("Trưởng phòng đang xem tải xử lý theo cán bộ: {unassigned} hồ sơ chưa phân công · {officers} cán bộ đang phụ trách.", { unassigned: officerWorkloads.unassigned, officers: officerWorkloads.entries.length })}
          </p>
        ) : null}

        <div className="filter-summary"><span role="status">{state === "ready" ? tf("{count} hồ sơ", { count: filteredProposals.length }) : ""}</span>{[keyword, statusFilter, reviewQueue, managementOfficerFilter].some(Boolean) ? <button className="button" type="button" onClick={() => { setKeyword(""); setStatusFilter(""); setReviewQueue(""); setManagementOfficerFilter(""); }}>{t("Xóa bộ lọc")}</button> : null}</div>
        {state === "loading" ? <p className="state-message" role="status">{t("Đang tải hồ sơ...")}</p> : null}
        {state === "error" ? <p className="state-message error" role="alert">{t("Không thể tải danh sách hồ sơ.")} <button className="button" type="button" onClick={() => void refresh()}>{t("Thử lại")}</button></p> : null}
        {state === "ready" && filteredProposals.length === 0 ? (
          <EmptyState title={t("Chưa có hồ sơ phù hợp")} message={t("Tạo hồ sơ nháp hoặc đổi điều kiện lọc để tiếp tục.")} />
        ) : null}
        {state === "ready" && filteredProposals.length > 0 ? (
          <>
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách hồ sơ đề tài")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Hồ sơ")}</th>
                    <th>{t("Vai trò của tôi")}</th>
                    <th>{t("Cán bộ phụ trách")}</th>
                    <th>{t("Đợt")}</th>
                    <th>{t("Thời gian")}</th>
                    <th>{t("Kinh phí")}</th>
                    <th>{t("Trạng thái")}</th>
                    <th>{t("Hành động")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProposals.map((proposal) => (
                    <tr key={proposal.id}>
                      <td>
                        <Link className="record-title" href={`/proposals/${proposal.id}`}>
                          {proposal.title}
                        </Link>
                        <span className="record-meta">{proposal.code || proposal.id}</span>
                      </td>
                      <td>
                        {(proposal.viewerAuthorization?.viewerRelationships ?? []).map((relationship) => (
                          <span className="status-badge info" key={relationship.type}>{t(relationshipLabel(relationship.type))}</span>
                        ))}
                      </td>
                      <td>
                        <span className="record-title">{managementOfficerLabel(proposal).label}</span>
                        <span className="record-meta">{managementOfficerLabel(proposal).detail}</span>
                      </td>
                      <td>{proposal.intakePeriodTitle || intakes.find((intake) => intake.id === proposal.intakePeriodId)?.title || proposal.intakePeriodId}</td>
                      <td>
                        {formatDate(proposal.startDate, none)} - {formatDate(proposal.endDate, none)}
                      </td>
                      <td>
                        {Number(proposal.budgetMetadata?.amount ?? 0).toLocaleString("vi-VN")} {proposal.budgetMetadata?.currency ?? "VND"}
                      </td>
                      <td>
                        <StatusBadge status={proposal.status} />
                      </td>
                      <td>
                        <Link className="button" href={`/proposals/${proposal.id}`}>
                          <Eye size={16} aria-hidden="true" />
                          {t("Xem")}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-list">
              {filteredProposals.map((proposal) => (
                <article className="list-card" key={proposal.id}>
                  <div className="list-card-header">
                    <div>
                      <Link className="record-title" href={`/proposals/${proposal.id}`}>
                        {proposal.title}
                      </Link>
                      <span className="record-meta">{proposal.code || proposal.id}</span>
                    </div>
                    <StatusBadge status={proposal.status} />
                  </div>
                  {(proposal.viewerAuthorization?.viewerRelationships ?? []).map((relationship) => (
                    <span className="status-badge info" key={relationship.type}>{t(relationshipLabel(relationship.type))}</span>
                  ))}
                  <span className="record-meta">{tf("Phụ trách: {name}", { name: managementOfficerLabel(proposal).label })}</span>
                  <span className="record-meta">
                    {formatDate(proposal.startDate, none)} - {formatDate(proposal.endDate, none)}
                  </span>
                  <Link className="button" href={`/proposals/${proposal.id}`}>
                    <Eye size={16} aria-hidden="true" />
                    {t("Xem chi tiết")}
                  </Link>
                </article>
              ))}
            </div>
          </>
        ) : null}
      </SectionCard> : null}

      {creationOnly && allowCreate && intakes.some((intake) => intake.capabilities?.canCreateProposal) ? (
        <SectionCard title={t("Tạo hồ sơ nháp")} subtitle={t("Lưu nháp, sau đó hoàn thiện tài liệu và kiểm tra điều kiện nộp tại trang chi tiết.")}>
          <form className="admin-form" onSubmit={(event) => void handleCreateDraft(event)}>
            <div className="form-section-inline">
              <div className="section-mini-heading">
                <FileText size={16} aria-hidden="true" />
                {t("Thông tin chung")}
              </div>
              <label className="field">
                <span>{t("Đợt tiếp nhận")} *</span>
                <select required value={form.intakePeriodId ?? ""} onChange={(event) => setForm({ ...form, intakePeriodId: event.target.value })}>
                  <option value="">{t("Chọn đợt đang mở")}</option>
                  {intakes.filter((intake) => intake.capabilities?.canCreateProposal).map((intake) => (
                    <option key={intake.id} value={intake.id}>
                      {intake.title}
                    </option>
                  ))}
                </select>
                {formError.intakePeriodId ? <span className="field-error">{formError.intakePeriodId}</span> : null}
              </label>
              <label className="field">
                <span>{t("Tên đề tài")} *</span>
                <input required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
                {formError.title ? <span className="field-error">{formError.title}</span> : null}
              </label>
            </div>

            <div className="form-section-inline">
              <div className="section-mini-heading">{t("Lĩnh vực và đơn vị")}</div>
              <div className="form-grid two">
                <label className="field">
                  <span>{t("Lĩnh vực")}</span>
                  <select disabled={isSubmitting} value={form.researchFieldCode} onChange={(event) => setForm({ ...form, researchFieldCode: event.target.value })}>
                    <option value="">{t("Chọn lĩnh vực")}</option>{catalogs.filter((item) => item.type === "research-field" && item.status === "active").map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>{t("Loại đề tài")}</span>
                  <select disabled={isSubmitting} value={form.proposalTypeCode} onChange={(event) => setForm({ ...form, proposalTypeCode: event.target.value })}>
                    {catalogs.filter((item) => item.type === "proposal-type" && item.status === "active").map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>{t("Tính chất đề tài")}</span>
                  <select disabled={isSubmitting} value={form.proposalNatureCode} onChange={(event) => setForm({ ...form, proposalNatureCode: event.target.value })}>
                    {catalogs.filter((item) => item.type === "proposal-nature" && item.status === "active").map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}
                  </select>
                </label>
              </div>
              <label className="field">
                <span>{t("Đơn vị chủ trì")} *</span>
                <select required value={form.hostOrganizationUnitId} onChange={(e) => setForm({ ...form, hostOrganizationUnitId: e.target.value })}>
                  <option value="">{t("Chọn đơn vị chủ trì")}</option>{hostUnitChoices.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
                </select>
                {formError.hostOrganizationUnitId ? <span className="field-error">{formError.hostOrganizationUnitId}</span> : null}
              </label>
            </div>

            <div className="form-section-inline">
              <div className="section-mini-heading">{t("Nhóm nghiên cứu và thời gian")}</div>
              <div className="form-grid two">
                <ProposalMembersEditor members={form.members ?? []} disabled={isSubmitting} onChange={(members) => setForm({ ...form, members })} />
                <label className="field">
                  <span>{t("Bắt đầu")}</span>
                  <input type="date" value={form.startDate} onChange={(event) => setForm({ ...form, startDate: event.target.value })} />
                </label>
                <label className="field">
                  <span>{t("Kết thúc")}</span>
                  <input type="date" value={form.endDate} onChange={(event) => setForm({ ...form, endDate: event.target.value })} />
                  {formError.endDate ? <span className="field-error">{formError.endDate}</span> : null}
                </label>
              </div>
            </div>

            <div className="form-section-inline">
              <div className="section-mini-heading">{t("Mục tiêu, tóm tắt và kinh phí")}</div>
              <label className="field">
                <span>{t("Mục tiêu")}</span>
                <textarea rows={3} value={form.objectives} onChange={(event) => setForm({ ...form, objectives: event.target.value })} />
              </label>
              <label className="field">
                <span>{t("Tóm tắt")}</span>
                <textarea rows={4} value={form.summary} onChange={(event) => setForm({ ...form, summary: event.target.value })} />
              </label>
              <label className="field">
                <span>{t("Kinh phí dự kiến")}</span>
                <input
                  inputMode="numeric"
                  value={formatVndNumber(form.budgetMetadata?.amount)}
                  onChange={(event) => {
                    const amount = parseVndNumber(event.target.value);
                    setForm({ ...form, budgetMetadata: { ...form.budgetMetadata, amount, currency: "VND" } });
                  }}
                />
              </label>
            </div>

            {formError.submit ? <p className="form-error" role="alert">{formError.submit}</p> : null}
            {message ? <p className="state-message success">{message}</p> : null}
            <button className="button primary" type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Save size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
              {isSubmitting ? t("Đang lưu") : t("Lưu hồ sơ nháp")}
            </button>
          </form>
        </SectionCard>
      ) : creationOnly ? (
        <SectionCard title={t("Phạm vi thao tác")} subtitle={t("Quyền chỉnh sửa nội dung hồ sơ thuộc PI/chủ sở hữu")}>
          <p className="section-copy">
            {state === "loading" ? t("Đang kiểm tra đợt tiếp nhận...") : state === "error" ? t("Không thể tải đợt tiếp nhận. Vui lòng tải lại trang.") : t("Hiện chưa có đợt tiếp nhận cho phép bạn tạo hồ sơ.")}
          </p>
        </SectionCard>
      ) : null}
    </div>
  );
}
