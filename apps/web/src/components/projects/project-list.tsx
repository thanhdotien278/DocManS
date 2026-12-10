"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import { createProject, getHistoricalImportMeta, listProjects, projectStatusLabel, type ProjectRecord } from "@/lib/projects-api";
import { loadResearchProposal, loadResearchProposals, type ResearchProposal } from "@/lib/research-proposals-api";

const PERSONAL_RELATIONSHIPS = ["TOPIC_PI", "TOPIC_MEMBER", "TOPIC_SECRETARY"];
const isPersonal = (project: ProjectRecord) => !!project.viewerAuthorization?.viewerRelationships?.some((item) => PERSONAL_RELATIONSHIPS.includes(item.type));
// Only the active proposal management officer may create the project (backend-enforced).
const canCreateProject = (proposal: ResearchProposal) => !!proposal.viewerAuthorization?.viewerRelationships?.some((item) => item.type === "PROPOSAL_MANAGEMENT_OFFICER");

function formatDate(value?: string | null) { return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC" }).format(new Date(value)) : ""; }

/** Trong hồ sơ đề xuất đã duyệt: mở đề tài đã tạo, hoặc để chuyên viên phụ trách tạo đề tài ngay tại hồ sơ. */
export function CreateProjectFromProposal({ proposal }: { proposal: ResearchProposal }) {
  const { t } = useI18n();
  const router = useRouter();
  const [projectId, setProjectId] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { void listProjects().then((items) => setProjectId(items.find((item) => item.proposalId === proposal.id)?.id ?? null), () => setProjectId(null)); }, [proposal.id]);

  async function create() {
    if (!window.confirm(t("Tạo đề tài từ phiên bản đề xuất đã được Lãnh đạo phê duyệt? Sau khi tạo, Trưởng phòng phân công chuyên viên phụ trách đề tài."))) return;
    setBusy(true); setError("");
    try { router.push(`/projects/${(await createProject(proposal.id, proposal.viewerAuthorization?.contextVersion)).project.id}`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : t("Không thể tạo đề tài.")); setBusy(false); }
  }

  if (projectId) return <p><Link className="button" href={`/projects/${projectId}`}>{t("Mở đề tài đã tạo từ đề xuất này")}</Link></p>;
  if (projectId === undefined || !canCreateProject(proposal)) return null;
  return <p><button className="button primary" type="button" disabled={busy} onClick={() => void create()}>{t("Tạo đề tài từ đề xuất này")}</button>{error ? <span role="alert" className="form-error"> {error}</span> : null}</p>;
}

export function ProjectList({ mine = false }: { mine?: boolean }) {
  const { t, tf } = useI18n();
  const date = (value?: string | null) => formatDate(value) || t("Chưa có");
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [approved, setApproved] = useState<ResearchProposal[]>([]);
  const [canImportHistorical, setCanImportHistorical] = useState(false);
  const [filter, setFilter] = useState("all");
  const [originFilter, setOriginFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function refresh() {
    setState("loading");
    try {
      const [items, proposals, importAllowed] = await Promise.all([
        listProjects(),
        mine ? Promise.resolve([]) : loadResearchProposals().catch(() => []),
        mine ? Promise.resolve(false) : getHistoricalImportMeta().then(() => true, () => false)
      ]);
      setProjects(mine ? items.filter(isPersonal) : items);
      setApproved(proposals.filter((item) => item.status === "approved" && canCreateProject(item) && !items.some((project) => project.proposalId === item.id)));
      setCanImportHistorical(importAllowed);
      setState("ready");
    } catch { setState("error"); }
  }
  useEffect(() => { void refresh(); }, [mine]);

  async function create(proposalId: string) {
    if (!window.confirm(t("Tạo đề tài từ phiên bản đề xuất đã được Lãnh đạo phê duyệt?"))) return;
    setBusy(true); setMessage("");
    try {
      const proposal = await loadResearchProposal(proposalId);
      const contextVersion = proposal.viewerAuthorization?.contextVersion;
      if (!contextVersion) { setMessage(t("Ngữ cảnh quyền không hợp lệ. Vui lòng tải lại.")); return; }
      await createProject(proposalId, contextVersion);
      setMessage(t("Đã tạo đề tài. Trưởng phòng cần phân công chuyên viên đề tài."));
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : t("Không thể tạo đề tài.")); }
    finally { setBusy(false); }
  }

  const projectYear = (project: ProjectRecord) => project.historicalYear ?? (project.startDate ? new Date(project.startDate).getUTCFullYear() : null);
  const years = [...new Set(projects.map(projectYear).filter((year): year is number => year !== null))].sort((a, b) => b - a);
  const visible = projects.filter((project) => {
    const statusOk = filter === "all" || (filter === "overdue" ? project.overdue : filter === "approaching" ? project.approaching : project.status === filter);
    const originOk = originFilter === "all" || (project.origin ?? "proposal") === originFilter;
    const yearOk = yearFilter === "all" || String(projectYear(project) ?? "") === yearFilter;
    return statusOk && originOk && yearOk;
  });
  return <div className="form-section-inline">
    <SectionCard title={mine ? "Đề tài của tôi" : "Theo dõi đề tài"} subtitle="Dữ liệu theo quyền trên từng đề tài">
      <div className="button-row">
        <label className="field"><span>{t("Lọc trạng thái")}</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">{t("Tất cả")}</option><option value="preparing">{t("Chuẩn bị triển khai")}</option><option value="executing">{t("Đang thực hiện")}</option><option value="paused">{t("Tạm dừng")}</option><option value="pending_acceptance">{t("Chờ nghiệm thu")}</option><option value="accepted">{t("Đã nghiệm thu")}</option><option value="failed">{t("Không đạt")}</option><option value="closed">{t("Đóng/lưu trữ")}</option><option value="overdue">{t("Quá hạn")}</option><option value="approaching">{t("Sắp đến hạn")}</option></select></label>
        <label className="field"><span>{t("Nguồn đề tài")}</span><select value={originFilter} onChange={(event) => setOriginFilter(event.target.value)}><option value="all">{t("Tất cả")}</option><option value="proposal">{t("Từ đề xuất hệ thống")}</option><option value="historical_import">{t("Đề tài các năm trước")}</option></select></label>
        <label className="field"><span>{t("Năm thực hiện")}</span><select value={yearFilter} onChange={(event) => setYearFilter(event.target.value)}><option value="all">{t("Tất cả các năm")}</option>{years.map((year) => <option key={year} value={String(year)}>{year}</option>)}</select></label>
        <button className="button" type="button" onClick={() => void refresh()}>{t("Tải lại")}</button>
        {!mine && canImportHistorical ? <Link className="button primary" href="/projects/import">{t("Nhập đề tài các năm trước")}</Link> : null}
      </div>
      {state === "loading" ? <p>{t("Đang tải đề tài…")}</p> : state === "error" ? <p role="alert">{t("Không tải được đề tài. Vui lòng thử lại.")}</p> : visible.length === 0 ? <p>{t("Chưa có đề tài phù hợp.")}</p> : <div className="project-list">{visible.map((project) => <article className="list-card" key={project.id}><h3><Link href={`/projects/${project.id}`}>{project.code ? `${project.code} · ` : ""}{project.title}</Link></h3><p>{t(projectStatusLabel(project.status))} · {project.hostOrganizationUnit?.name ?? ""}{project.origin === "historical_import" ? ` · ${tf("Đề tài các năm trước (năm {year})", { year: project.historicalYear ?? "—" })}` : ""}</p><p>{t("Hạn:")} {date(project.nearestDeadline)} {project.overdue ? t("· Quá hạn") : project.approaching ? t("· Sắp đến hạn") : ""}</p><Link className="button" href={`/projects/${project.id}`}>{t("Mở đề tài")}</Link></article>)}</div>}
      {message ? <p role="status">{message}</p> : null}
    </SectionCard>
    {!mine && approved.length > 0 ? <SectionCard title="Đề xuất đã phê duyệt" subtitle="Chuyên viên đề xuất được phân công có thể tạo đề tài"><div className="project-list">{approved.map((proposal) => <article className="list-card" key={proposal.id}><Link href={`/proposals/${proposal.id}`}>{proposal.title}</Link><button className="button" type="button" disabled={busy} onClick={() => void create(proposal.id)}>{t("Tạo đề tài")}</button></article>)}</div></SectionCard> : null}
  </div>;
}
