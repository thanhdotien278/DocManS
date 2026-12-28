"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RoutingStatus } from "@/components/approvals/routing-status";
import { RelatedDocumentsSection } from "@/components/documents/related-documents-section";
import { ProjectFundingSection } from "@/components/projects/project-funding-section";
import { ProjectPlanSection } from "@/components/projects/project-plan-section";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import { IRB_COUNCIL_STATUS_LABELS, IRB_RECOMMENDATION_LABELS } from "@/lib/irb-council-api";
import { vnd, acceptanceDossierStatusLabel, canItem, canProject, deleteProjectFile, ethicsDossierStatusLabel, getProject, historyActionLabel, memberStatusLabel, participationRoleLabel, projectStatusLabel, reportStatusLabel, requestStatusLabel, listProjectFiles, projectAction, projectCapability, projectDenial, projectFileUrl, projectOfficerCandidates, updateProjectFile, uploadProjectFile, type ProjectRecord } from "@/lib/projects-api";

function day(value?: string | null) { return value?.slice(0, 10) ?? ""; }
function formatDate(value?: string | null) { return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC" }).format(new Date(value)) : ""; }

export function ProjectDetail({ id }: { id: string }) {
  const { t, tf } = useI18n();
  const date = (value?: string | null) => formatDate(value) || t("Chưa có");
  const message = (error: unknown) => error instanceof Error ? error.message : t("Không thể hoàn tất thao tác.");
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [candidates, setCandidates] = useState<Array<{ id: string; displayName: string; username: string }>>([]);
  const [files, setFiles] = useState<Array<{ id: string; fileName: string; description?: string | null; uploadedById: string; filePurpose?: string; canEdit?: boolean; canDelete?: boolean }>>([]);
  const [archiveDesc, setArchiveDesc] = useState("");
  const [officerUserId, setOfficerUserId] = useState("");
  const [showAllHistory, setShowAllHistory] = useState(false);
  const emptyReport = { checkpointId: "", progressResults: "", issuesRecommendations: "", reportingPeriodStart: "", reportingPeriodEnd: "" };
  const [report, setReport] = useState(emptyReport);
  const [evidence, setEvidence] = useState<Record<string, string[]>>({});
  const [revokeReason, setRevokeReason] = useState("");
  const [adjustmentDirty, setAdjustmentDirty] = useState(false);
  const [reviewReason, setReviewReason] = useState("");
  const [responseDeadline, setResponseDeadline] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [unresolvedIssues, setUnresolvedIssues] = useState("");
  const [extensionDate, setExtensionDate] = useState("");
  const [requestReason, setRequestReason] = useState("");
  const [adjustmentKind, setAdjustmentKind] = useState("scope");
  const [adjustmentTitle, setAdjustmentTitle] = useState("");
  const [adjustmentSummary, setAdjustmentSummary] = useState("");
  const [milestoneId, setMilestoneId] = useState("");
  const [milestoneDate, setMilestoneDate] = useState("");
  const [memberAction, setMemberAction] = useState("add");
  const [memberId, setMemberId] = useState("");
  const [memberName, setMemberName] = useState("");
  const [memberRole, setMemberRole] = useState("TOPIC_MEMBER");
  const [fileSyncTick, setFileSyncTick] = useState(0);
  const [editingArchiveId, setEditingArchiveId] = useState<string | null>(null);
  const [editingArchiveDesc, setEditingArchiveDesc] = useState("");
  const activeProjectIdRef = useRef(id);
  activeProjectIdRef.current = id;
  const filesRequestIdRef = useRef(0);

  function applyProjectFiles(next: Array<{ id: string; fileName: string; description?: string | null; uploadedById: string; filePurpose?: string; canEdit?: boolean; canDelete?: boolean }>) {
    setFiles(next);
    const validIds = new Set(next.map((item) => item.id));
    setEvidence((current) => {
      let changed = false;
      const pruned: Record<string, string[]> = {};
      for (const [targetKey, ids] of Object.entries(current)) {
        const kept = ids.filter((fileId) => validIds.has(fileId));
        if (kept.length !== ids.length) changed = true;
        if (kept.length > 0) pruned[targetKey] = kept;
      }
      return changed ? pruned : current;
    });
  }

  async function refresh() {
    setLoading(true);
    const targetId = id;
    const filesReqId = ++filesRequestIdRef.current;
    try {
      const record = await getProject(targetId);
      setProject(record);
      const nextFiles = await listProjectFiles(targetId).catch(() => null);
      if (filesRequestIdRef.current === filesReqId && activeProjectIdRef.current === targetId) {
        if (nextFiles) applyProjectFiles(nextFiles);
        else setFiles([]);
      }
      setNotice("");
    }
    catch (error) { setNotice(message(error)); setProject(null); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [id]);
  const openDraft = project?.reports.find((item) => item.status === "draft" && canItem(item, "project.report.draft"));
  useEffect(() => {
    setReport(openDraft ? { checkpointId: openDraft.checkpointId ?? "", progressResults: openDraft.progressResults ?? "", issuesRecommendations: openDraft.issuesRecommendations ?? "", reportingPeriodStart: day(openDraft.reportingPeriodStart), reportingPeriodEnd: day(openDraft.reportingPeriodEnd) } : emptyReport);
  }, [openDraft?.id]);
  useEffect(() => {
    if (project && canProject(project, "project.officer.assign")) void projectOfficerCandidates(id).then(setCandidates).catch(() => setCandidates([]));
  }, [project?.id, project?.officer?.officerUserId]);

  async function run(path: string, body: Record<string, unknown> = {}, confirmText?: string, method = "POST") {
    if (!project) return false;
    if (confirmText && !window.confirm(confirmText)) return false;
    const contextVersion = projectCapability(project)?.contextVersion;
    if (!contextVersion) { setNotice(t("Ngữ cảnh quyền không hợp lệ. Vui lòng tải lại.")); return false; }
    setBusy(true); setNotice("");
    try {
      await projectAction(id, path, { ...body, contextVersion }, method);
      if (path.endsWith("/submit")) { const target = path.split("/").at(-2) ?? ""; setEvidence(({ [target]: _, ...rest }) => rest); }
      if (path.startsWith("requests/adjustment")) setAdjustmentDirty(false);
      if (path === "officer/revoke") setRevokeReason("");
      await refresh();
      return true;
    }
    catch (error) { setNotice(message(error)); return false; }
    finally { setBusy(false); }
  }

  async function upload(file?: File, purpose = "PROJECT_EVIDENCE", targetId?: string, description?: string) {
    if (!project || !file) return;
    setBusy(true); setNotice("");
    try {
      const saved = await uploadProjectFile(project, file, purpose, description);
      if (targetId) setEvidence((current) => ({ ...current, [targetId]: [...(current[targetId] ?? []), saved.id] }));
      if (purpose === "HISTORICAL_ARCHIVE") {
        setArchiveDesc("");
        await refresh();
        setNotice(tf("Đã tải hồ sơ lưu trữ: {name}", { name: saved.fileName }));
      } else {
        const filesReqId = ++filesRequestIdRef.current;
        const nextFiles = await listProjectFiles(id);
        if (filesRequestIdRef.current === filesReqId && activeProjectIdRef.current === id) {
          applyProjectFiles(nextFiles);
        }
        setNotice(tf("Đã tải minh chứng: {name}", { name: saved.fileName }));
      }
    }
    catch (error) { setNotice(message(error)); }
    finally { setBusy(false); }
  }

  async function removeArchiveFile(fileId: string, fileName: string) {
    if (!project) return;
    if (!window.confirm(tf("Xoá tệp lưu trữ \"{name}\"?", { name: fileName }))) return;
    setBusy(true); setNotice("");
    try {
      await deleteProjectFile(project, fileId);
      await refresh();
      setNotice(tf("Đã xoá tệp lưu trữ: {name}", { name: fileName }));
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function saveArchiveDescription(fileId: string) {
    if (!project) return;
    setBusy(true); setNotice("");
    try {
      await updateProjectFile(project, fileId, editingArchiveDesc);
      setEditingArchiveId(null);
      setEditingArchiveDesc("");
      await refresh();
      setNotice(t("Đã cập nhật mô tả tệp lưu trữ."));
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  function adjustmentValues() {
    if (adjustmentKind === "scope") return { scope: { ...(adjustmentTitle.trim() ? { title: adjustmentTitle.trim() } : {}), ...(adjustmentSummary.trim() ? { summary: adjustmentSummary.trim() } : {}) } };
    if (adjustmentKind === "milestone") return { milestoneChanges: [{ id: milestoneId, dueDate: milestoneDate }] };
    if (memberAction === "add") return { membershipChanges: [{ action: "add", userId: memberId, name: memberName, participationRole: memberRole }] };
    return { membershipChanges: [{ action: "end", memberId }] };
  }

  if (loading && !project) return <p>{t("Đang tải đề tài…")}</p>;
  if (!project) return <div><p role="alert">{notice || t("Không có quyền xem đề tài này.")}</p><button className="button" onClick={() => void refresh()}>{t("Thử lại")}</button></div>;
  const capability = projectCapability(project);
  const allowed = (action: Parameters<typeof canProject>[1]) => canProject(project, action);
  const canManageRelatedDocuments =
    project.status !== "closed" &&
    (Boolean(capability?.viewerRelationships.some((rel) => rel.type === "TOPIC_PI")) ||
      (allowed("project.officer.assign") && Boolean(capability?.accessReasons?.includes("RESEARCH_MANAGEMENT_HEAD_OVERSIGHT"))) ||
      allowed("project.report.review"));
  const disabled = (action: Parameters<typeof canProject>[1]) => busy || !allowed(action);
  const title = (action: Parameters<typeof canProject>[1]) => allowed(action) ? undefined : projectDenial(project, action);
  const evidenceFiles = files.filter((file) => file.filePurpose !== "HISTORICAL_ARCHIVE" && file.filePurpose !== "FUNDING_VOUCHER");
  function evidencePicker(targetId: string) {
    const picked = evidence[targetId] ?? [];
    return <><label className="field"><span>{t("Tải minh chứng cho lần nộp")}</span><input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void upload(file, "PROJECT_EVIDENCE", targetId); }} /></label>{evidenceFiles.map((file) => <label className="field" key={file.id}><span><input type="checkbox" disabled={busy} checked={picked.includes(file.id)} onChange={(event) => setEvidence((current) => ({ ...current, [targetId]: event.target.checked ? [...picked, file.id] : picked.filter((fileId) => fileId !== file.id) }))} /> {file.fileName}</span></label>)}</>;
  }
  const requestAction = (item: ProjectRecord["requests"][number], verb: string) => canItem(item, `project.${item.requestType}.${verb}` as Parameters<typeof canProject>[1]);
  function withdraw(item: ProjectRecord["requests"][number]) {
    const reason = window.prompt(t("Lý do rút yêu cầu:"))?.trim();
    if (!reason) { setNotice(t("Cần nhập lý do rút yêu cầu.")); return; }
    void run(`requests/${item.requestType}/${item.id}/withdraw`, { reason }, t("Rút yêu cầu này? Yêu cầu sẽ kết thúc và không thể tiếp tục xử lý."));
  }

  const pendingReport = project.reports.find((item) => item.awaitingAction);
  const reportMine = !!pendingReport && pendingReport.allowedActions.length > 0;
  const awaitingPi = pendingReport?.awaitingAction === "pi";
  const supplement = pendingReport?.responseDeadline ? pendingReport : project.reports.find((item) => item.responseDeadline) ?? pendingReport;
  const liquidation = project.liquidation;
  const signed = liquidation?.current?.status === "SIGNED" ? liquidation.current : null;
  const officerName = project.officer?.displayName ?? t("Chuyên viên phụ trách");
  const fact = (label: string, value: string) => <div className="meta-item"><span className="meta-label">{t(label)}</span><span>{value}</span></div>;

  return <div className="form-section-inline">
    {notice ? <p role="status" className="form-error">{notice}</p> : null}
    {!capability ? <p role="alert">{t("Không thể xác minh quyền thao tác. Vui lòng tải lại.")}</p> : null}
    <SectionCard title={project.title} subtitle={tf("{status} · {unit} · Chuyên viên phụ trách: {officer}", { status: t(projectStatusLabel(project.status)), unit: project.hostOrganizationUnit?.name ?? t("Chưa có đơn vị chủ trì"), officer: project.officer ? project.officer.displayName ?? t("Đã phân công") : t("Chưa phân công") })}>
      <div id="project-action" className="anchor-target">
        {signed ? <>
          <h3>{t("Đã ký biên bản thanh lý và đóng đề tài")}</h3>
          <div className="meta-grid">{fact("Số biên bản", signed.liquidationNumber ?? t("Chưa cấp số"))}{fact("Ngày ký", date(signed.decidedAt))}{fact("Người ký", t("Giám đốc Học viện"))}{fact("Kết quả cân đối", signed.totalDisbursed === null ? t("Đã cân đối") : tf("Đã cân đối · Giải ngân {disbursed} = Quyết toán {settled} + Thu hồi {recovered}", { disbursed: vnd(signed.totalDisbursed), settled: vnd(signed.totalSettled ?? 0), recovered: vnd(signed.recoveredAmount ?? 0) }))}</div>
        </> : pendingReport ? <>
          <p className={pendingReport.responseOverdue ? "work-item-overdue" : "work-item-label"}>{awaitingPi ? `${pendingReport.responseOverdue ? t("Quá hạn bổ sung") : t("Hạn bổ sung")} · ${date(supplement?.responseDeadline)}` : tf("Báo cáo phiên bản {revision} đã nộp", { revision: pendingReport.revision })}</p>
          <h3>{awaitingPi ? t("Bổ sung báo cáo tiến độ") : t("Xem xét báo cáo tiến độ")}</h3>
          {awaitingPi && supplement?.reviewReason ? <p><strong>{t("Yêu cầu của chuyên viên:")}</strong> {supplement.reviewReason}</p> : null}
          {reportMine ? <div className="button-row"><a className="button primary" href={awaitingPi && openDraft ? "#report-form" : `#report-${pendingReport.id}`}>{awaitingPi ? openDraft ? t("Mở bản nháp để bổ sung") : t("Mở yêu cầu bổ sung") : t("Mở báo cáo chờ xét")}</a></div> : null}
          <div className="meta-grid">{fact("Người cần thực hiện", `${awaitingPi ? t("Chủ nhiệm đề tài") : officerName}${reportMine ? t(" (bạn)") : ""}`)}{fact(awaitingPi ? "Sau khi nộp lại" : "Sau khi xem xét", awaitingPi ? tf("{officer} xét báo cáo", { officer: officerName }) : t("Chủ nhiệm đề tài nhận kết quả"))}{fact("Hạn kết thúc đề tài", date(project.endDate))}</div>
        </> : liquidation?.current?.status === "SUBMITTED" ? <>
          <h3>{liquidation.canSign ? t("Ký biên bản thanh lý") : t("Biên bản thanh lý đang trình ký")}</h3>
          {liquidation.canSign ? <div className="button-row"><a className="button primary" href="#liquidation">{t("Mở biên bản để ký")}</a></div> : null}
          <div className="meta-grid">{fact("Người cần thực hiện", liquidation.canSign ? t("Giám đốc Học viện (bạn)") : t("Trưởng ban → Trưởng phòng → Giám đốc"))}{fact("Sau khi ký", t("Đề tài được đóng, số biên bản hiển thị tại đây"))}</div>
        </> : !project.officer ? <>
          <h3>{t("Phân công chuyên viên phụ trách đề tài")}</h3>
          {allowed("project.officer.assign") ? <div className="button-row"><a className="button primary" href="#officer-assign">{t("Chọn chuyên viên")}</a></div> : null}
          <div className="meta-grid">{fact("Người cần thực hiện", `${t("Trưởng phòng hoặc Trưởng ban KHQS")}${allowed("project.officer.assign") ? t(" (bạn)") : ""}`)}{fact("Sau khi phân công", t("Chuyên viên phụ trách thiết lập mốc và điểm báo cáo"))}{fact("Hạn kết thúc đề tài", date(project.endDate))}</div>
        </> : <>
          <p>{t("Không có báo cáo hoặc biên bản đang chờ xử lý trên đề tài này.")}</p>
          <div className="meta-grid">{fact("Mốc hoặc báo cáo gần nhất", `${date(project.nearestDeadline)}${project.overdue ? t(" · Quá hạn") : project.approaching ? t(" · Sắp đến hạn") : ""}`)}{fact("Hạn kết thúc đề tài", date(project.endDate))}</div>
        </>}
      </div>
      <p>
        {t("Thời gian thực hiện:")} {date(project.startDate)} – {date(project.endDate)}
        {project.proposalId ? <> · <a href={`/proposals/${project.proposalId}`}>{t("Mở hồ sơ đề xuất nguồn")}</a></> : project.origin === "historical_import" ? <> · <span>{tf("Đề tài các năm trước (năm {year})", { year: project.historicalYear ?? "—" })}</span></> : null}
        {project.code ? <> · <span>{tf("Mã đề tài: {code}", { code: project.code })}</span></> : null}
      </p>
      {project.irbRejection ? (
        <div role="alert" className="state-message error">
          <p>
            <strong>{t("Cảnh báo đạo đức nghiên cứu (IRB):")}</strong>{" "}
            {tf("Hội đồng IRB vòng {round} đã kết luận \"Không thông qua\" đối với hồ sơ đạo đức phiên bản {version}. Đề tài hiện bị chặn nộp hồ sơ nghiệm thu cho đến khi bổ sung hồ sơ y đức, lập vòng xét IRB mới và được cấp Giấy chứng nhận đạo đức hợp lệ.", {
              round: project.irbRejection.roundNumber,
              version: project.irbRejection.dossierVersion
            })}
          </p>
          <p>{tf("Lý do kết luận: {reason}", { reason: project.irbRejection.reason })}{project.irbRejection.supplementDeadline ? tf(" · Hạn bổ sung: {deadline}", { deadline: date(project.irbRejection.supplementDeadline) }) : ""}</p>
          <div className="button-row">
            {project.ethicsDossier ? <Link className="button" href={`/projects/${project.id}/ethics-dossier`}>{t("Mở hồ sơ đạo đức để bổ sung")}</Link> : null}
            <Link className="button" href={`/projects/${project.id}/irb-council`}>{t("Mở hội đồng IRB")}</Link>
          </div>
        </div>
      ) : null}
      <h3>{t("Phạm vi đã duyệt")}</h3><p>{String(project.scope?.summary ?? t("Chưa có tóm tắt"))}</p>
      {project.origin === "historical_import" && project.scope?.objectives ? (
        <p><strong>{t("Mục tiêu nghiên cứu:")}</strong> {String(project.scope.objectives)}</p>
      ) : null}
      {project.origin === "historical_import" && (project.scope?.approvalDecisionNumber || project.scope?.acceptanceResult || project.scope?.archiveNote) ? (
        <div className="meta-grid">
          {project.scope?.approvalDecisionNumber ? fact("Số quyết định", String(project.scope.approvalDecisionNumber)) : null}
          {project.scope?.acceptanceResult ? fact("Kết quả nghiệm thu", String(project.scope.acceptanceResult)) : null}
          {project.scope?.archiveNote ? fact("Ghi chú lưu trữ", String(project.scope.archiveNote)) : null}
        </div>
      ) : null}
      <h3>{t("Thành viên")}</h3><ul>{project.members.map((item) => <li key={item.id}>{item.name} · {t(participationRoleLabel(item.participationRole))} · {t(memberStatusLabel(item.status))}</li>)}</ul>
    </SectionCard>

    {project.origin === "historical_import" ? (
      <SectionCard title="Hồ sơ lưu trữ các năm trước" subtitle="Tài liệu gốc, quyết định giao đề tài, thuyết minh hoặc biên bản nghiệm thu">
        {files.filter((file) => file.filePurpose === "HISTORICAL_ARCHIVE").length === 0 ? (
          <p>{t("Chưa có tệp hồ sơ lưu trữ nào.")}</p>
        ) : (
          <ul>
            {files.filter((file) => file.filePurpose === "HISTORICAL_ARCHIVE").map((file) => (
              <li key={file.id}>
                <a href={projectFileUrl(file.id)}>{file.fileName}</a>
                {file.description ? ` — ${file.description}` : ""}
                {file.canEdit ? (
                  editingArchiveId === file.id ? (
                    <>
                      {" "}
                      <input
                        value={editingArchiveDesc}
                        maxLength={500}
                        placeholder={t("Mô tả tài liệu (tuỳ chọn)")}
                        onChange={(event) => setEditingArchiveDesc(event.target.value)}
                      />{" "}
                      <button className="button primary" type="button" disabled={busy} onClick={() => void saveArchiveDescription(file.id)}>{t("Lưu mô tả")}</button>{" "}
                      <button className="button" type="button" disabled={busy} onClick={() => { setEditingArchiveId(null); setEditingArchiveDesc(""); }}>{t("Huỷ")}</button>
                    </>
                  ) : (
                    <>
                      {" "}
                      <button className="button" type="button" disabled={busy} onClick={() => { setEditingArchiveId(file.id); setEditingArchiveDesc(file.description ?? ""); }}>{t("Sửa mô tả")}</button>
                    </>
                  )
                ) : null}
                {file.canDelete ? <> {" "} <button className="button" type="button" disabled={busy} onClick={() => void removeArchiveFile(file.id, file.fileName)}>{t("Xoá tệp")}</button></> : null}
              </li>
            ))}
          </ul>
        )}
        {allowed("project.historical-archive.manage") ? (
          <div className="form-grid two">
            <label className="field"><span>{t("Mô tả tài liệu (tuỳ chọn)")}</span><input value={archiveDesc} maxLength={500} placeholder={t("VD: Quyết định giao đề tài, Biên bản nghiệm thu")} onChange={(event) => setArchiveDesc(event.target.value)} /></label>
            <label className="field"><span>{t("Tải lên tệp hồ sơ lưu trữ (.pdf, .doc, .docx, .xls, .xlsx)")}</span><input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void upload(file, "HISTORICAL_ARCHIVE", undefined, archiveDesc); }} /></label>
          </div>
        ) : null}
      </SectionCard>
    ) : null}

    {(allowed("project.officer.assign") || allowed("project.officer.revoke")) ? <div id="officer-assign" className="anchor-target"><SectionCard title="Phân công chuyên viên đề tài"><div className="form-grid two"><label className="field"><span>{t("Chuyên viên thuộc phạm vi")}</span><select value={officerUserId} onChange={(event) => setOfficerUserId(event.target.value)}><option value="">{t("Chọn chuyên viên")}</option>{candidates.map((item) => <option key={item.id} value={item.id}>{item.displayName} ({item.username})</option>)}</select></label></div><div className="button-row"><button className="button primary" disabled={disabled("project.officer.assign") || !officerUserId} title={title("project.officer.assign")} onClick={() => void run("officer", { officerUserId }, t("Phân công chuyên viên này cho đề tài?"))}>{t("Phân công / thay thế")}</button></div>{allowed("project.officer.revoke") && project.officer ? <div className="form-grid two"><label className="field"><span>{t("Lý do thu hồi")}</span><input value={revokeReason} onChange={(event) => setRevokeReason(event.target.value)} /></label><button className="button" disabled={disabled("project.officer.revoke") || !revokeReason.trim()} title={title("project.officer.revoke")} onClick={() => void run("officer/revoke", { reason: revokeReason.trim() }, t("Thu hồi phân công hiện hành?"))}>{t("Thu hồi")}</button></div> : null}</SectionCard></div> : null}

    <ProjectPlanSection project={project} busy={busy} canSetup={project.status === "preparing" && allowed("project.setup.configure")} canMaintain={allowed("project.plan.maintain")} run={run} />
    {project.status === "preparing" ? <SectionCard title="Thiết lập và kích hoạt"><p>{t("Mốc và điểm báo cáo được ghi nhận trước khi bắt đầu thực hiện.")}</p><button className="button primary" disabled={disabled("project.setup.confirm")} title={title("project.setup.confirm")} onClick={() => void run("setup/confirm", {}, t("Xác nhận thiết lập và bắt đầu thực hiện đề tài?"))}>{t("Xác nhận bắt đầu thực hiện")}</button></SectionCard> : null}

    {allowed("project.evidence.contribute") && !allowed("project.report.draft") ? <SectionCard title="Đóng góp minh chứng"><p>{t("Chỉ tệp của thành viên phụ trách mốc được hiển thị tại đây. PI quyết định tệp nào được nộp cùng báo cáo.")}</p><label className="field"><span>{t("Tải tệp đóng góp")}</span><input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void upload(file, "PROJECT_CONTRIBUTION"); }} /></label><ul>{evidenceFiles.map((file) => <li key={file.id}><a href={projectFileUrl(file.id)}>{file.fileName}</a></li>)}</ul></SectionCard> : null}
    {allowed("project.report.draft") ? <div id="report-form" className="anchor-target"><SectionCard title="Báo cáo tiến độ" subtitle={openDraft ? tf("Đang sửa bản nháp phiên bản {revision}", { revision: openDraft.revision }) : undefined}><label className="field"><span>{t("Điểm báo cáo")}</span><select value={report.checkpointId} onChange={(event) => setReport({ ...report, checkpointId: event.target.value })}><option value="">{t("Báo cáo chung")}</option>{project.checkpoints.map((item) => <option key={item.id} value={item.id}>{item.title} · {date(item.dueDate)}</option>)}</select></label><div className="form-grid two"><label className="field"><span>{t("Đầu kỳ")}</span><input type="date" value={report.reportingPeriodStart} onChange={(event) => setReport({ ...report, reportingPeriodStart: event.target.value })} /></label><label className="field"><span>{t("Cuối kỳ")}</span><input type="date" value={report.reportingPeriodEnd} onChange={(event) => setReport({ ...report, reportingPeriodEnd: event.target.value })} /></label></div><label className="field"><span>{t("Kết quả và tiến độ")}</span><textarea value={report.progressResults} onChange={(event) => setReport({ ...report, progressResults: event.target.value })} /></label><label className="field"><span>{t("Khó khăn / kiến nghị")}</span><textarea value={report.issuesRecommendations} onChange={(event) => setReport({ ...report, issuesRecommendations: event.target.value })} /></label><button className="button primary" disabled={busy || !report.progressResults.trim() || !report.reportingPeriodStart || !report.reportingPeriodEnd} onClick={() => void (openDraft ? run(`reports/${openDraft.id}`, { ...report, checkpointId: report.checkpointId || null }, undefined, "PATCH") : run("reports", { ...report, checkpointId: report.checkpointId || undefined }))}>{openDraft ? tf("Cập nhật bản nháp (phiên bản {revision})", { revision: openDraft.revision }) : t("Lưu bản nháp báo cáo")}</button>{openDraft ? <button className="button" disabled={busy || !report.progressResults.trim() || !report.reportingPeriodStart || !report.reportingPeriodEnd} onClick={() => void run("reports", { ...report, checkpointId: report.checkpointId || undefined })}>{t("Lưu thành báo cáo mới")}</button> : null}{openDraft ? <p><a href={`#report-${openDraft.id}`}>{tf("Đến phiên bản {revision} để đính minh chứng và nộp", { revision: openDraft.revision })}</a></p> : null}</SectionCard></div> : null}

    <SectionCard title="Các phiên bản báo cáo">{!project.reports.length ? <p>{t("Chưa có báo cáo.")}</p> : <div className="project-list">{project.reports.map((item) => <article className="list-card anchor-target" id={`report-${item.id}`} key={item.id}><h3>{tf("Phiên bản {revision}", { revision: item.revision })} · {t(reportStatusLabel(item.status))}{item.awaitingAction === "officer" ? t(" · Chờ chuyên viên xem xét") : item.awaitingAction === "pi" ? ` ${t("· Chờ chủ nhiệm bổ sung")}${item.responseOverdue ? ` ${t("(quá hạn bổ sung)")}` : ""}` : ""}</h3>{item.progressResults ? <p>{item.progressResults}</p> : null}{item.reviewReason ? <p>{item.responseDeadline ? tf("Yêu cầu bổ sung: {reason} (hạn {deadline})", { reason: item.reviewReason, deadline: date(item.responseDeadline) }) : tf("Ghi chú xem xét: {reason}", { reason: item.reviewReason })}</p> : null}{item.unresolvedIssues ? <p>{t("Vấn đề còn tồn đọng:")} {item.unresolvedIssues}</p> : null}{item.internalNote ? <p>{t("Ghi chú nội bộ (không hiển thị với chủ nhiệm, thành viên):")} {item.internalNote}</p> : null}<ul>{item.evidence?.map((file) => <li key={file.id}><a href={projectFileUrl(file.fileRecordId)}>{file.file?.originalFileName ?? t("Minh chứng")}</a></li>)}</ul>{canItem(item, "project.report.submit") ? <div className="form-section-inline">{evidencePicker(item.id)}<button className="button primary" disabled={busy} onClick={() => void run(`reports/${item.id}/submit`, { evidenceFileIds: evidence[item.id] ?? [] }, t("Nộp báo cáo và khóa phiên bản này?"))}>{t("Nộp báo cáo")}</button></div> : null}{item.status === "supplement_requested" && canItem(item, "project.report.draft") ? <button className="button" disabled={busy} onClick={() => void run(`reports/${item.id}`, { progressResults: item.progressResults ?? "", issuesRecommendations: item.issuesRecommendations ?? undefined }, undefined, "PATCH")}>{t("Tạo bản sửa theo yêu cầu")}</button> : null}{canItem(item, "project.report.review") || canItem(item, "project.report.request-supplement") || canItem(item, "project.report.accept") ? <div className="button-row">{canItem(item, "project.report.review") ? <button className="button" disabled={busy} onClick={() => void run(`reports/${item.id}/review`, {}, t("Bắt đầu xem xét báo cáo này?"))}>{t("Bắt đầu xem xét")}</button> : null}{canItem(item, "project.report.request-supplement") ? <button className="button" disabled={busy || !reviewReason || !responseDeadline} onClick={() => void run(`reports/${item.id}/supplement`, { reason: reviewReason, responseDeadline, internalNote: internalNote || undefined }, t("Yêu cầu PI bổ sung báo cáo?"))}>{t("Yêu cầu bổ sung")}</button> : null}{canItem(item, "project.report.accept") ? <button className="button primary" disabled={busy} onClick={() => void run(`reports/${item.id}/accept`, { reason: reviewReason || undefined, unresolvedIssues: unresolvedIssues || undefined, internalNote: internalNote || undefined }, t("Chấp nhận báo cáo hành chính này?"))}>{t("Chấp nhận báo cáo")}</button> : null}</div> : null}</article>)}</div>}</SectionCard>
    <ProjectFundingSection project={project} busy={busy} setBusy={setBusy} setNotice={setNotice} onDone={refresh} refreshKey={fileSyncTick} />

    {(allowed("project.adjustment.create") || allowed("project.extension.create")) ? <SectionCard title="Yêu cầu thay đổi có kiểm soát"><label className="field"><span>{t("Lý do")}</span><textarea value={requestReason} onChange={(event) => setRequestReason(event.target.value)} /></label><div className="form-grid two"><label className="field"><span>{t("Ngày kết thúc đề nghị gia hạn")}</span><input type="date" min={day(project.endDate)} value={extensionDate} onChange={(event) => setExtensionDate(event.target.value)} /></label><button className="button" disabled={busy || !requestReason.trim() || !extensionDate || !allowed("project.extension.create")} onClick={() => void run("requests/extension", { proposedValues: { requestedEndDate: extensionDate }, reason: requestReason })}>{t("Lưu nháp gia hạn")}</button></div><h3>{t("Điều chỉnh")}</h3><label className="field"><span>{t("Loại điều chỉnh")}</span><select value={adjustmentKind} onChange={(event) => { setAdjustmentDirty(true); setAdjustmentKind(event.target.value); }}><option value="scope">{t("Phạm vi được duyệt")}</option><option value="milestone">{t("Mốc quan trọng")}</option><option value="membership">{t("Thành viên")}</option></select></label>{adjustmentKind === "scope" ? <div className="form-grid two"><label className="field"><span>{t("Tên đề tài mới")}</span><input value={adjustmentTitle} onChange={(event) => { setAdjustmentDirty(true); setAdjustmentTitle(event.target.value); }} /></label><label className="field"><span>{t("Tóm tắt mới")}</span><textarea value={adjustmentSummary} onChange={(event) => { setAdjustmentDirty(true); setAdjustmentSummary(event.target.value); }} /></label></div> : adjustmentKind === "milestone" ? <div className="form-grid two"><label className="field"><span>{t("Mốc quan trọng")}</span><select value={milestoneId} onChange={(event) => { setAdjustmentDirty(true); setMilestoneId(event.target.value); }}><option value="">{t("Chọn mốc")}</option>{project.milestones.filter((item) => item.isImportant).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label><label className="field"><span>{t("Ngày đến hạn mới")}</span><input type="date" value={milestoneDate} onChange={(event) => { setAdjustmentDirty(true); setMilestoneDate(event.target.value); }} /></label></div> : <div className="form-grid two"><label className="field"><span>{t("Thao tác")}</span><select value={memberAction} onChange={(event) => { setAdjustmentDirty(true); setMemberAction(event.target.value); }}><option value="add">{t("Bổ sung")}</option><option value="end">{t("Kết thúc")}</option></select></label>{memberAction === "end" ? <label className="field"><span>{t("Thành viên")}</span><select value={memberId} onChange={(event) => { setAdjustmentDirty(true); setMemberId(event.target.value); }}><option value="">{t("Chọn thành viên")}</option>{project.members.filter((item) => item.participationRole !== "TOPIC_PI" && item.status === "ACTIVE").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : <><label className="field"><span>{t("ID tài khoản thành viên")}</span><input value={memberId} onChange={(event) => { setAdjustmentDirty(true); setMemberId(event.target.value); }} /></label><label className="field"><span>{t("Họ tên")}</span><input value={memberName} onChange={(event) => { setAdjustmentDirty(true); setMemberName(event.target.value); }} /></label><label className="field"><span>{t("Vai trò")}</span><select value={memberRole} onChange={(event) => { setAdjustmentDirty(true); setMemberRole(event.target.value); }}><option value="TOPIC_MEMBER">{t("Thành viên")}</option><option value="TOPIC_SECRETARY">{t("Thư ký")}</option></select></label></>}</div>}<button className="button" disabled={busy || !requestReason.trim() || !allowed("project.adjustment.create") || (adjustmentKind === "scope" && !adjustmentTitle.trim() && !adjustmentSummary.trim()) || (adjustmentKind === "milestone" && (!milestoneId || !milestoneDate)) || (adjustmentKind === "membership" && (!memberId || (memberAction === "add" && !memberName.trim())))} onClick={() => void run("requests/adjustment", { proposedValues: adjustmentValues(), reason: requestReason })}>{t("Lưu nháp điều chỉnh")}</button></SectionCard> : null}

    {(allowed("project.report.review") || allowed("project.adjustment.review") || allowed("project.extension.approve") || allowed("project.adjustment.approve")) ? <SectionCard title="Ghi chú xem xét"><label className="field"><span>{t("Lý do / ghi chú")}</span><textarea value={reviewReason} onChange={(event) => setReviewReason(event.target.value)} /></label><label className="field"><span>{t("Hạn bổ sung")}</span><input type="date" value={responseDeadline} onChange={(event) => setResponseDeadline(event.target.value)} /></label>{allowed("project.report.review") ? <><label className="field"><span>{t("Vấn đề còn tồn đọng khi chấp nhận báo cáo (chủ nhiệm, thành viên xem được)")}</span><textarea value={unresolvedIssues} onChange={(event) => setUnresolvedIssues(event.target.value)} /></label><label className="field"><span>{t("Ghi chú nội bộ của phòng (không hiển thị với chủ nhiệm, thành viên)")}</span><textarea value={internalNote} onChange={(event) => setInternalNote(event.target.value)} /></label></> : null}</SectionCard> : null}

    <RoutingStatus subjectType="project" subjectId={project.id} refreshKey={`${project.status}:${project.history.length}:${project.requests.map((item) => item.status).join()}`} onChanged={() => void refresh()} />
    <SectionCard title="Yêu cầu điều chỉnh và gia hạn">{!project.requests.length ? <p>{t("Chưa có yêu cầu.")}</p> : <div className="project-list">{project.requests.map((item) => <article className="list-card" key={item.id}><h3>{item.requestType === "extension" ? t("Gia hạn") : t("Điều chỉnh")} · {t(requestStatusLabel(item.status))} · {tf("phiên bản {revision}", { revision: item.revision ?? "—" })}</h3>{item.reason ? <p>{item.reason}</p> : null}{item.approval ? <p>{t("Tờ trình:")} {t(item.approval.stageLabel)}. {item.approval.withdrawNote}</p> : null}{item.decisionNote ? <p>{t("Phản hồi:")} {item.decisionNote}{item.status === "supplement_requested" && item.responseDeadline ? tf(" · Hạn bổ sung: {date}", { date: date(item.responseDeadline) }) : ""}</p> : null}<ul>{item.evidence?.map((file) => <li key={file.id}><a href={projectFileUrl(file.fileRecordId)}>{file.file?.originalFileName ?? t("Minh chứng")}</a></li>)}</ul>{requestAction(item, "submit") ? <div>{evidencePicker(item.id)}<button className="button primary" disabled={busy} onClick={() => void run(`requests/${item.requestType}/${item.id}/submit`, { evidenceFileIds: evidence[item.id] ?? [] }, t("Nộp yêu cầu và khóa phiên bản này?"))}>{t("Nộp yêu cầu")}</button></div> : null}{item.status === "supplement_requested" && requestAction(item, "edit-draft") ? <button className="button" disabled={busy} onClick={() => void run(`requests/${item.requestType}/${item.id}`, { proposedValues: item.requestType === "extension" ? { requestedEndDate: extensionDate || day(String(item.proposedValues?.requestedEndDate ?? "")) } : adjustmentDirty ? adjustmentValues() : item.proposedValues, reason: requestReason || item.reason }, undefined, "PATCH")}>{t("Tạo bản sửa theo yêu cầu")}</button> : null}{requestAction(item, "review") && item.status === "submitted" ? <button className="button" disabled={busy} onClick={() => void run(`requests/adjustment/${item.id}/review`, { reason: reviewReason }, t("Bắt đầu xem xét yêu cầu điều chỉnh này?"))}>{t("Bắt đầu xem xét")}</button> : null}{requestAction(item, "validate") ? <button className="button" disabled={busy} onClick={() => void run(`requests/extension/${item.id}/validate`, { reason: reviewReason }, t("Kiểm tra hành chính yêu cầu gia hạn này?"))}>{t("Kiểm tra hành chính")}</button> : null}{requestAction(item, "prepare") || (item.requestType === "adjustment" && item.status === "under_staff_review" && requestAction(item, "review")) ? <button className="button" disabled={busy || !reviewReason} onClick={() => void run(`requests/${item.requestType}/${item.id}/prepare`, { note: reviewReason }, t("Ghi kết quả thẩm định và lập tờ trình (Trưởng ban → Trưởng phòng → Ban giám đốc)?"))}>{t("Lập tờ trình")}</button> : null}{requestAction(item, "request-supplement") ? <button className="button" disabled={busy || !reviewReason || !responseDeadline} onClick={() => void run(`requests/${item.requestType}/${item.id}/supplement`, { reason: reviewReason, responseDeadline }, t("Yêu cầu PI bổ sung hồ sơ?"))}>{t("Yêu cầu bổ sung")}</button> : null}{requestAction(item, "approve") || requestAction(item, "reject") ? <div className="button-row">{requestAction(item, "approve") ? <button className="button primary" disabled={busy} onClick={() => void run(`requests/${item.requestType}/${item.id}/approve`, { reason: reviewReason }, t("Phê duyệt và áp dụng thay đổi này?"))}>{t("Phê duyệt")}</button> : null}{requestAction(item, "reject") ? <button className="button danger" disabled={busy || !reviewReason} onClick={() => void run(`requests/${item.requestType}/${item.id}/reject`, { reason: reviewReason }, t("Từ chối yêu cầu này?"))}>{t("Từ chối")}</button> : null}</div> : null}{requestAction(item, "withdraw") ? <button className="button danger" disabled={busy} onClick={() => withdraw(item)}>{t("Rút yêu cầu")}</button> : null}</article>)}</div>}</SectionCard>
    {project.ethicsDossier || allowed("ethics-dossier.create") ? <SectionCard title="Hồ sơ đạo đức">{project.ethicsDossier ? <p>{t("Trạng thái:")} {t(ethicsDossierStatusLabel(project.ethicsDossier.status))}{project.ethicsDossier.version ? tf(" · Phiên bản {version}", { version: project.ethicsDossier.version }) : ""}{project.ethicsDossier.submittedAt ? tf(" · Ngày nộp: {date}", { date: date(project.ethicsDossier.submittedAt) }) : ""}{project.ethicsDossier.status === "supplement_requested" && project.ethicsDossier.supplementDeadline ? tf(" · Hạn bổ sung: {deadline}", { deadline: date(project.ethicsDossier.supplementDeadline) }) : ""}</p> : <p>{t("Đề tài chưa có hồ sơ đạo đức.")}</p>}<div className="button-row"><Link className="button" href={`/projects/${project.id}/ethics-dossier`}>{project.ethicsDossier ? t("Mở hồ sơ") : t("Tạo hồ sơ")}</Link></div></SectionCard> : null}
    {(project.irbSummary || project.irbRejection || (project.ethicsDossier && (project.ethicsDossier.status === "submitted" || Boolean(project.ethicsDossier.submittedAt) || (project.ethicsDossier.version ?? 1) > 1))) ? (
      <SectionCard title="Hội đồng Đạo đức (IRB)">
        {project.irbSummary ? (
          <>
            <p>
              {tf("Vòng {round} · Trạng thái: {status}", {
                round: project.irbSummary.roundNumber,
                status: t(IRB_COUNCIL_STATUS_LABELS[project.irbSummary.status] ?? project.irbSummary.status)
              })}
              {project.irbSummary.establishmentDecisionNumber ? tf(" · Số QĐ: {number}", { number: project.irbSummary.establishmentDecisionNumber }) : ""}
              {project.irbSummary.plannedMeetingDate ? tf(" · Ngày họp dự kiến: {date}", { date: date(project.irbSummary.plannedMeetingDate) }) : ""}
            </p>
            {project.irbSummary.pendingApproval ? (
              <p className="record-meta">{tf("Tờ trình đang chờ: {stage}", { stage: t(project.irbSummary.pendingApproval.stageLabel) })}</p>
            ) : null}
            {project.irbSummary.status === "draft" && project.ethicsDossier?.status === "supplement_requested" ? (
              <p className="record-meta">{t("Hồ sơ y đức đang yêu cầu bổ sung trước khi lập hội đồng IRB.")}</p>
            ) : null}
            {project.irbSummary.certificate ? (
              <div role="status" className="state-message success">
                <p>
                  <strong>{tf("Giấy chứng nhận đạo đức số {number}", { number: project.irbSummary.certificate.certificateNumber })}</strong>
                  {project.irbSummary.certificate.validFrom && project.irbSummary.certificate.validUntil
                    ? tf(" · Hiệu lực: {from} – {to}", {
                        from: date(project.irbSummary.certificate.validFrom),
                        to: date(project.irbSummary.certificate.validUntil)
                      })
                    : ""}
                </p>
              </div>
            ) : project.irbSummary.finalizedConclusion &&
              !(
                project.irbRejection &&
                project.irbRejection.roundNumber === project.irbSummary.roundNumber &&
                project.irbSummary.finalizedConclusion.decision === "rejected"
              ) ? (
              <p>
                <strong>{t("Kết luận đã chốt:")}</strong>{" "}
                {t(IRB_RECOMMENDATION_LABELS[project.irbSummary.finalizedConclusion.decision as keyof typeof IRB_RECOMMENDATION_LABELS] ?? project.irbSummary.finalizedConclusion.decision)}
              </p>
            ) : null}
            {project.irbRejection ? (
              <div role="alert" className="state-message error">
                <p>
                  <strong>{tf("Kết luận IRB vòng {round}: Không thông qua", { round: project.irbRejection.roundNumber })}</strong> — {t("Đề tài hiện bị chặn nộp hồ sơ nghiệm thu cho đến khi bổ sung hồ sơ y đức và được cấp Giấy chứng nhận hợp lệ.")}
                </p>
                <p>{tf("Lý do: {reason}", { reason: project.irbRejection.reason })}{project.irbRejection.supplementDeadline ? tf(" · Hạn bổ sung: {deadline}", { deadline: date(project.irbRejection.supplementDeadline) }) : ""}</p>
              </div>
            ) : null}
          </>
        ) : project.irbRejection ? (
          <div role="alert" className="state-message error">
            <p>
              <strong>{tf("Kết luận IRB vòng {round}: Không thông qua", { round: project.irbRejection.roundNumber })}</strong> — {t("Đề tài hiện bị chặn nộp hồ sơ nghiệm thu cho đến khi bổ sung hồ sơ y đức và được cấp Giấy chứng nhận hợp lệ.")}
            </p>
            <p>{tf("Lý do: {reason}", { reason: project.irbRejection.reason })}{project.irbRejection.supplementDeadline ? tf(" · Hạn bổ sung: {deadline}", { deadline: date(project.irbRejection.supplementDeadline) }) : ""}</p>
          </div>
        ) : project.ethicsDossier?.status === "supplement_requested" ? (
          <p>{t("Hồ sơ y đức đang yêu cầu bổ sung trước khi lập hội đồng IRB.")}</p>
        ) : (
          <p>{t("Hồ sơ y đức đã nộp; chưa lập hội đồng IRB cho vòng hiện tại.")}</p>
        )}
        <div className="button-row">
          <Link className="button" href={`/projects/${project.id}/irb-council`}>{t("Mở hội đồng IRB")}</Link>
        </div>
      </SectionCard>
    ) : null}
    {project.acceptanceDossier || allowed("acceptance-dossier.create") ? <SectionCard title="Hồ sơ nghiệm thu">{project.acceptanceDossier ? <p>{t("Trạng thái:")} {t(acceptanceDossierStatusLabel(project.acceptanceDossier.status))}{project.acceptanceDossier.submittedAt ? tf(" · Ngày nộp: {date}", { date: date(project.acceptanceDossier.submittedAt) }) : ""}</p> : <p>{t("Đề tài chưa có hồ sơ nghiệm thu.")}</p>}<div className="button-row"><Link className="button" href={`/projects/${project.id}/acceptance-dossier`}>{project.acceptanceDossier ? t("Mở hồ sơ") : t("Tạo hồ sơ")}</Link></div></SectionCard> : null}
    {["pending_acceptance", "accepted", "failed"].includes(project.status) && project.acceptanceDossier?.status === "submitted" ? <SectionCard title="Hội đồng nghiệm thu"><p>{project.status === "pending_acceptance" ? t("Lập hội đồng, trình ký thành lập và ghi kết quả nghiệm thu.") : tf("Kết quả nghiệm thu: {status}.", { status: t(projectStatusLabel(project.status)) })}</p><div className="button-row"><Link className="button" href={`/projects/${project.id}/acceptance-council`}>{t("Mở hội đồng nghiệm thu")}</Link></div></SectionCard> : null}
    <RelatedDocumentsSection
      entityType="approved_project"
      entityId={project.id}
      canCreate={canManageRelatedDocuments}
      onEntityFileChanged={() => {
        setFileSyncTick((n) => n + 1);
        const targetId = id;
        const filesReqId = ++filesRequestIdRef.current;
        void listProjectFiles(targetId)
          .then((next) => {
            if (filesRequestIdRef.current === filesReqId && activeProjectIdRef.current === targetId) {
              applyProjectFiles(next);
            }
          })
          .catch(() => undefined);
      }}
    />
    <SectionCard title="Lịch sử đề tài">{!project.history.length ? <p>{t("Chưa có sự kiện.")}</p> : <><ul id="project-history">{(showAllHistory ? project.history : project.history.slice(0, 5)).map((item) => <li key={item.id}>{date(item.createdAt)} · {t(historyActionLabel(item.action))}{item.reason && item.reason !== historyActionLabel(item.action) ? ` · ${item.reason}` : ""}</li>)}</ul>{project.history.length > 5 ? <button type="button" className="button" aria-expanded={showAllHistory} aria-controls="project-history" onClick={() => setShowAllHistory(!showAllHistory)}>{showAllHistory ? t("Thu gọn") : tf("Xem tất cả ({count})", { count: project.history.length })}</button> : null}</>}</SectionCard>
    <div className="button-row"><button className="button" type="button" onClick={() => void refresh()} disabled={busy}>{t("Tải lại đề tài")}</button></div>
  </div>;
}
