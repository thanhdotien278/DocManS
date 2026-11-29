"use client";

import { useEffect, useRef, useState } from "react";
import { useSession } from "@/components/auth/session-provider";
import { EmptyState } from "@/components/ui/empty-state";
import { ScientificCvWorkspace } from "@/components/researcher-profiles/scientific-cv/cv-workspace";
import { HistoryChanges, HistoryFacts, historyActions } from "@/components/researcher-profiles/scientific-cv/cv-history";
import { CvRowTable } from "@/components/researcher-profiles/scientific-cv/cv-row-table";
import { useI18n } from "@/lib/i18n";
import { createResearcherProfile, getResearcherProfile, loadResearcherProfileCatalogs, loadResearcherProfiles, profileRequest, setResearcherProfileStatus, updateResearcherProfile, type Participation, type ProfileHistory, type Publication, type ResearcherProfile, type ResearcherProfileInput, type ResearcherProfileSummary, type ResearcherOrganization } from "@/lib/researcher-profiles-api";

const emptyForm: ResearcherProfileInput = { fullName: "", profileType: "INTERNAL", managementOrganizationUnitId: "", researchFieldIds: [], expertiseKeywords: [], publications: [], participations: [] };
const levels = { ACADEMY_INSTITUTIONAL: "Cấp Học viện / cơ sở", MINISTRY: "Cấp Bộ", OTHER: "Cấp khác" };
type ProfileTab = "profile" | "account" | "history" | "preview" | "cv";

export function ResearcherProfilesPanel({ self = false }: { self?: boolean }) {
  const { t, tf, lang } = useI18n();
  const dateLocale = lang === "en" ? "en-GB" : "vi-VN";
  const { refreshCurrentUser } = useSession();
  const [profiles, setProfiles] = useState<ResearcherProfileSummary[]>([]);
  const [organizations, setOrganizations] = useState<ResearcherOrganization[]>([]);
  const [catalogs, setCatalogs] = useState<Awaited<ReturnType<typeof loadResearcherProfileCatalogs>>>({ organizationUnits: [], organizationUnitOptions: [], researchFields: [], academicRanks: [], academicDegrees: [] });
  const [editing, setEditing] = useState<ResearcherProfile | null>(null);
  const [form, setForm] = useState<ResearcherProfileInput>(emptyForm);
  const [researchFieldQuery, setResearchFieldQuery] = useState("");
  const [researchFieldOpen, setResearchFieldOpen] = useState(false);
  const [keywords, setKeywords] = useState("");
  const [filters, setFilters] = useState({ keyword: "", profileType: "", status: "", organizationUnitId: "", researchFieldId: "", page: "1" });
  const [total, setTotal] = useState(0);
  const [canCreate, setCanCreate] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [duplicates, setDuplicates] = useState<Array<{ id: string; fullName: string }>>([]);
  const [history, setHistory] = useState<ProfileHistory[] | null>(null);
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [accountQuery, setAccountQuery] = useState("");
  const [accounts, setAccounts] = useState<Array<{ id: string; username: string; displayName: string }>>([]);
  const [selectedAccount, setSelectedAccount] = useState("");
  const [profileTab, setProfileTab] = useState<ProfileTab>("profile");
  const loadVersion = useRef(0);

  const allowed = (action: string) => editing?.viewerAuthorization.allowedActions.some((value) => value === action) ?? false;
  const editable = editing ? allowed(self ? "researcher-profile.self.update" : "researcher-profile.update") : canCreate;
  const selectedResearchFields = catalogs.researchFields.filter((item) => form.researchFieldIds.includes(item.id));
  const visibleResearchFields = catalogs.researchFields.filter((item) => item.name.toLowerCase().includes(researchFieldQuery.trim().toLowerCase()));
  const accountProvisionOnCreate = !editing && !self && ((form.profileType ?? "INTERNAL") === "INTERNAL" || form.provisionAccount === true);

  function select(profile: ResearcherProfile) {
    setProfileTab("profile");
    setEditing(profile);
    setForm({ fullName: profile.fullName, profileType: profile.profileType, managementOrganizationUnitId: profile.managementOrganization.id,
      externalAffiliation: profile.externalAffiliation, academicRankCatalogItemId: profile.academicRank?.id ?? "", academicDegreeCatalogItemId: profile.academicDegree?.id ?? "",
      title: profile.title, position: profile.position, militaryRank: profile.militaryRank, contactEmail: profile.contactEmail, contactPhone: profile.contactPhone, contactNote: profile.contactNote,
      researchFieldIds: profile.researchFields.map((field) => field.id), publications: profile.publications,
      participations: profile.participations.filter((item) => item.status !== "SUPERSEDED").map(({ id, projectTitle, participationRole, level, startsOn, endsOn, status, notes }) => ({ id, projectTitle, participationRole, level, startsOn, endsOn, status, notes })), username: profile.account?.username ?? "" });
    setKeywords(profile.expertiseKeywords.join(", "));
    setResearchFieldQuery(""); setResearchFieldOpen(false);
    setEmail(profile.credentialDelivery?.recipientEmail ?? profile.account?.email ?? profile.contactEmail ?? "");
    setReason(""); setAccounts([]); setSelectedAccount(""); setHistory(null); setDuplicates([]);
  }

  async function load() {
    const version = ++loadVersion.current;
    setLoading(true);
    try {
      if (self) {
        const result = await getResearcherProfile("my-profile");
        const nextCatalogs = await loadResearcherProfileCatalogs();
        if (version !== loadVersion.current) return;
        select(result.profile); setCatalogs(nextCatalogs);
      } else {
        const [data, nextCatalogs] = await Promise.all([loadResearcherProfiles(filters), loadResearcherProfileCatalogs()]);
        if (version !== loadVersion.current) return;
        setProfiles(data.profiles); setOrganizations(data.organizationOptions); setCatalogs(nextCatalogs); setTotal(data.total); setCanCreate(data.canCreate);
        setForm((current) => ({ ...current, managementOrganizationUnitId: current.managementOrganizationUnitId || data.organizationOptions[0]?.id || "" }));
      }
    } catch (cause) { if (version === loadVersion.current) setError(cause instanceof Error ? cause.message : t("Không thể tải hồ sơ.")); }
    finally { if (version === loadVersion.current) setLoading(false); }
  }
  useEffect(() => { void load(); return () => { loadVersion.current++; }; }, [self, filters]);

  function startCreate() { setProfileTab("profile"); setEditing(null); setForm({ ...emptyForm, managementOrganizationUnitId: organizations[0]?.id ?? "", provisionAccount: false }); setKeywords(""); setResearchFieldQuery(""); setResearchFieldOpen(false); setDuplicates([]); setHistory(null); setMessage(""); setError(""); }
  function field(key: keyof ResearcherProfileInput, value: string) { setForm((current) => ({ ...current, [key]: value })); }
  function filter(key: keyof typeof filters, value: string) { setFilters((current) => ({ ...current, [key]: value, ...(key === "page" ? {} : { page: "1" }) })); }
  async function perform(work: () => Promise<void>) { setBusy(true); setError(""); setMessage(""); try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : t("Không thể thực hiện thao tác.")); } finally { setBusy(false); } }
  function toggleResearchField(id: string) {
    setForm((current) => ({ ...current, researchFieldIds: current.researchFieldIds.includes(id) ? current.researchFieldIds.filter((value) => value !== id) : [...current.researchFieldIds, id] }));
  }

  async function save(confirmDuplicate = false) {
    if (form.researchFieldIds.length === 0) { setError(t("Cần chọn ít nhất một lĩnh vực nghiên cứu.")); return; }
    await perform(async () => {
      const { managementOrganizationUnitId, profileType, provisionAccount, username: nextUsername, ...personal } = form;
      const input = { ...personal, expertiseKeywords: keywords.split(",").map((value) => value.trim()).filter(Boolean) };
      if (editing) {
        const result = await updateResearcherProfile(self ? "my-profile" : editing.id, { ...input, ...(self ? { username: nextUsername } : { profileType }), contextVersion: editing.viewerAuthorization.contextVersion });
        select(result.profile);
      } else {
        const result = await createResearcherProfile({ ...input, managementOrganizationUnitId, profileType, provisionAccount, confirmDuplicate });
        if (result.requiresConfirmation) { setDuplicates(result.duplicateCandidates); return; }
        if (result.profile) select(result.profile);
      }
      setMessage(t("Đã lưu hồ sơ."));
      if (self) void refreshCurrentUser();
      else await load();
    });
  }

  async function accountAction(action: "" | "/link" | "/unlink" | "/resend-activation") {
    if (!editing) return;
    await perform(async () => {
      const result = await profileRequest<{ delivery?: { status: string; expiresAt?: string } }>(`/${editing.id}/account${action}`, { method: "POST", body: JSON.stringify({ contextVersion: editing.viewerAuthorization.contextVersion, ...(action === "" || action === "/resend-activation" ? { email } : {}), ...(action === "/link" ? { userId: selectedAccount } : {}), reason: reason || undefined }) });
      select((await getResearcherProfile(editing.id)).profile);
      setMessage(result.delivery ? result.delivery.status === "ACCEPTED" ? t("Máy chủ email đã nhận thư kích hoạt.") : t("Chưa xác nhận gửi email. Có thể gửi lại email kích hoạt.") : t("Đã cập nhật liên kết tài khoản."));
      await load();
    });
  }


  const profileTabs: Array<{ id: ProfileTab; label: string }> = [
    { id: "profile", label: "Thông tin & nghiên cứu" },
    ...(!self ? [{ id: "account" as const, label: "Tài khoản" }] : []),
    ...(!self && editing && allowed("researcher-profile.cv.read") ? [{ id: "cv" as const, label: "Lý lịch khoa học" }] : []),
    { id: "history", label: "Lịch sử" },
    { id: "preview", label: "Bản in" }
  ];

  return <div className="grid">
    {error ? <p className="state-message error" role="alert">{error}</p> : null}
    {message ? <p className="state-message success" role="status">{message}</p> : null}
    {loading ? <p role="status">{t("Đang tải hồ sơ…")}</p> : null}
    {!self ? <section className="section-card">
      <div className="section-header"><h2>{t("Hồ sơ nhà khoa học")}</h2><button className="button primary" disabled={!canCreate || busy} onClick={startCreate}>{t("Tạo hồ sơ")}</button></div>
      <div className="form-grid two">
        <label className="field"><span>{t("Tìm tên, email hoặc chuyên môn")}</span><input value={filters.keyword} onChange={(event) => filter("keyword", event.target.value)} /></label>
        <label className="field"><span>{t("Loại nhà nghiên cứu")}</span><select value={filters.profileType} onChange={(event) => filter("profileType", event.target.value)}><option value="">{t("Tất cả")}</option><option value="INTERNAL">{t("Nội bộ")}</option><option value="EXTERNAL">{t("Bên ngoài")}</option></select></label>
        <label className="field"><span>{t("Trạng thái hồ sơ")}</span><select value={filters.status} onChange={(event) => filter("status", event.target.value)}><option value="">{t("Tất cả")}</option><option value="ACTIVE">{t("Hoạt động")}</option><option value="INACTIVE">{t("Ngừng hoạt động")}</option></select></label>
        <label className="field"><span>{t("Đơn vị quản lý")}</span><select value={filters.organizationUnitId} onChange={(event) => filter("organizationUnitId", event.target.value)}><option value="">{t("Tất cả đơn vị được cấp")}</option>{organizations.map((item) => <option key={item.id} value={item.id}>{t(item.name)}</option>)}</select></label>
        <label className="field"><span>{t("Lĩnh vực")}</span><select value={filters.researchFieldId} onChange={(event) => filter("researchFieldId", event.target.value)}><option value="">{t("Tất cả")}</option>{catalogs.researchFields.map((item) => <option key={item.id} value={item.id}>{t(item.name)}</option>)}</select></label>
      </div>
      {!profiles.length && !loading ? <EmptyState title={t("Không có hồ sơ phù hợp")} message={t("Thay đổi bộ lọc hoặc tạo hồ sơ trong phạm vi được cấp.")} /> : <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách hồ sơ nhà khoa học")}><table className="data-table"><thead><tr><th>{t("Họ tên")}</th><th>{t("Loại / đơn vị")}</th><th>{t("Trạng thái")}</th><th>{t("Tài khoản")}</th><th>{t("Thao tác")}</th></tr></thead><tbody>{profiles.map((profile) => <tr key={profile.id}><td><strong>{profile.fullName}</strong>{profile.account?.positions?.map((position) => <small key={position} style={{ display: "block", color: "#065f46" }}>{position}</small>)}</td><td>{profile.profileType === "EXTERNAL" ? t("Bên ngoài") : t("Nội bộ")}<br />{profile.managementOrganization.name}</td><td>{profile.status === "ACTIVE" ? t("Hoạt động") : t("Ngừng hoạt động")}</td><td>{accountLabel(profile.account, t)}</td><td><button className="button" disabled={busy} onClick={() => void perform(async () => select((await getResearcherProfile(profile.id)).profile))}>{t("Xem / sửa")}</button></td></tr>)}</tbody></table></div>}
      <div className="mobile-list">{profiles.map((profile) => <article className="list-card" key={profile.id}><h3>{profile.fullName}</h3><p>{profile.profileType === "EXTERNAL" ? t("Bên ngoài") : t("Nội bộ")} · {profile.managementOrganization.name}</p><p>{profile.status === "ACTIVE" ? t("Hoạt động") : t("Ngừng hoạt động")} · {accountLabel(profile.account, t)}</p><button className="button" disabled={busy} onClick={() => void perform(async () => select((await getResearcherProfile(profile.id)).profile))}>{t("Xem / sửa")}</button></article>)}</div>
      <div className="button-row"><button className="button" disabled={Number(filters.page) <= 1 || loading} onClick={() => filter("page", String(Number(filters.page) - 1))}>{t("Trang trước")}</button><span>{tf("Trang {page} · {total} hồ sơ", { page: filters.page, total })}</span><button className="button" disabled={Number(filters.page) * 20 >= total || loading} onClick={() => filter("page", String(Number(filters.page) + 1))}>{t("Trang sau")}</button></div>
    </section> : null}
    {editing ? <div className="profile-tabs" role="tablist" aria-label={t("Các phần hồ sơ nhà khoa học")}>
      {profileTabs.map((tab, index) => <button id={`profile-tab-${tab.id}`} key={tab.id} className={`button ${profileTab === tab.id ? "primary" : ""}`} type="button" role="tab" aria-selected={profileTab === tab.id} aria-controls={profileTab === tab.id ? `profile-panel-${tab.id}` : undefined} tabIndex={profileTab === tab.id ? 0 : -1} onClick={() => setProfileTab(tab.id)} onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        const nextIndex = (index + (event.key === "ArrowRight" ? 1 : -1) + profileTabs.length) % profileTabs.length;
        setProfileTab(profileTabs[nextIndex].id);
        document.getElementById(`profile-tab-${profileTabs[nextIndex].id}`)?.focus();
      }}>{t(tab.label)}</button>)}
    </div> : null}
    {self && !editing ? (!loading ? <EmptyState title={t("Chưa có hồ sơ được liên kết")} message={t("Liên hệ cán bộ quản lý khoa học để kiểm tra liên kết tài khoản.")} /> : null) : (!editing || profileTab === "profile") ? <section className="section-card" id="profile-panel-profile" role={editing ? "tabpanel" : undefined} aria-labelledby={editing ? "profile-tab-profile" : undefined}>
      <h2>{self ? t("Hồ sơ của tôi|cv") : editing ? editing.fullName : t("Tạo hồ sơ độc lập")}</h2>
      {editing?.account?.positions?.length ? <p className="record-meta" style={{ color: "#065f46", fontWeight: 600 }}>{editing.account.positions.join(" · ")}</p> : null}
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <fieldset disabled={busy || !editable} style={{ border: 0, padding: 0, minWidth: 0 }}>
          <div className="form-grid two">
            <label className="field"><span>{t("Họ và tên *")}</span><input required maxLength={240} value={form.fullName} onChange={(event) => field("fullName", event.target.value)} /></label>
            {!self ? <><label className="field"><span>{t("Loại nhà nghiên cứu *")}</span><select value={form.profileType} disabled={!!editing?.account} onChange={(event) => setForm((current) => ({ ...current, profileType: event.target.value as "INTERNAL" | "EXTERNAL", provisionAccount: event.target.value === "EXTERNAL" ? false : current.provisionAccount }))}><option value="INTERNAL">{t("Nội bộ")}</option><option value="EXTERNAL">{t("Bên ngoài")}</option></select></label><label className="field"><span>{t("Đơn vị quản lý *")}</span><select required value={form.managementOrganizationUnitId} disabled={!!editing} onChange={(event) => field("managementOrganizationUnitId", event.target.value)}><option value="">{t("Chọn đơn vị")}</option>{organizations.map((item) => <option key={item.id} value={item.id}>{t(item.name)}</option>)}</select></label></> : <p>{tf("Đơn vị quản lý: {name}", { name: editing?.managementOrganization.name ?? "" })}</p>}
            {([['academicRankCatalogItemId', 'Học hàm', catalogs.academicRanks], ['academicDegreeCatalogItemId', 'Học vị', catalogs.academicDegrees]] as const).map(([key, label, options]) => <label className="field" key={key}><span>{t(label)}</span><select value={form[key] ?? ""} onChange={(event) => field(key, event.target.value)}><option value="">{t("Chưa chọn")}</option>{options.map((item) => <option key={item.id} value={item.id}>{t(item.name)}</option>)}</select></label>)}
            {self ? <label className="field"><span>{t("Tên đăng nhập")}</span><input value={form.username ?? ""} onChange={(event) => field("username", event.target.value)} /></label> : null}
            {([['title', 'Chức danh'], ['position', 'Chức vụ / vị trí công tác'], ['militaryRank', 'Quân hàm'], ['externalAffiliation', 'Đơn vị công tác / tổ chức'], ['contactEmail', accountProvisionOnCreate ? 'Email *' : 'Email liên hệ'], ['contactPhone', 'Điện thoại']] as const).map(([key, label]) => <label key={key} className="field"><span>{t(label)}</span><input required={key === "contactEmail" && accountProvisionOnCreate} type={key === "contactEmail" ? "email" : key === "contactPhone" ? "tel" : "text"} value={form[key] ?? ""} onChange={(event) => field(key, event.target.value)} /></label>)}
          </div>
          {!editing && !self && form.profileType === "INTERNAL" ? <p className="record-meta">{t("Tài khoản truy cập sẽ được tạo và email kích hoạt sẽ được gửi sau khi lưu.")}</p> : null}
          {!editing && !self && form.profileType === "EXTERNAL" ? <label className="field"><span><input type="checkbox" checked={form.provisionAccount === true} onChange={(event) => setForm((current) => ({ ...current, provisionAccount: event.target.checked }))} /> {t("Tạo tài khoản truy cập hệ thống")}</span></label> : null}
          <div className="field researcher-field-picker">
            <span id="research-fields-label">{t("Lĩnh vực nghiên cứu *")}</span>
            <div className="multi-select-control" role="group" aria-labelledby="research-fields-label">
              {selectedResearchFields.length ? <div className="multi-select-chips" aria-label={t("Lĩnh vực đã chọn")}>{selectedResearchFields.map((item) => <button key={item.id} type="button" className="multi-select-chip" onClick={() => toggleResearchField(item.id)} aria-label={tf("Bỏ {name}", { name: t(item.name) })}>{t(item.name)}<span aria-hidden="true">×</span></button>)}</div> : null}
              <input type="search" value={researchFieldQuery} placeholder={selectedResearchFields.length ? t("Tìm lĩnh vực") : t("Chưa chọn")} onFocus={() => setResearchFieldOpen(true)} onChange={(event) => { setResearchFieldQuery(event.target.value); setResearchFieldOpen(true); }} onKeyDown={(event) => { if (event.key === "Escape") setResearchFieldOpen(false); }} aria-controls="research-fields-options" aria-expanded={researchFieldOpen} aria-labelledby="research-fields-label" />
              <button type="button" className="multi-select-toggle" onClick={() => setResearchFieldOpen((value) => !value)} aria-expanded={researchFieldOpen} aria-controls="research-fields-options">{t("Chọn")}</button>
            </div>
            {researchFieldOpen ? <div id="research-fields-options" className="multi-select-menu" role="group" aria-label={t("Chọn lĩnh vực nghiên cứu")}>
              {visibleResearchFields.length ? visibleResearchFields.map((item) => <label key={item.id} className="multi-select-option"><input type="checkbox" checked={form.researchFieldIds.includes(item.id)} onChange={() => toggleResearchField(item.id)} />{t(item.name)}</label>) : <p className="field-hint">{t("Không có lĩnh vực phù hợp.")}</p>}
            </div> : null}
            <small className="field-hint">{t("Có thể tìm và chọn nhiều lĩnh vực.")}</small>
          </div>
          <label className="field"><span>{t("Chuyên môn / từ khóa")}</span><input value={keywords} onChange={(event) => setKeywords(event.target.value)} placeholder={t("Phân cách bằng dấu phẩy")} /></label>
          <label className="field"><span>{t("Ghi chú")}</span><textarea value={form.contactNote ?? ""} onChange={(event) => field("contactNote", event.target.value)} /></label>
          <CvRowTable<Publication> name="profile-publications" title="Danh sách công bố" rows={form.publications ?? []} columns={[
            { key: "title", label: "Tên công bố *", header: "Tên", required: true, maxLength: 1000 },
            { key: "publicationYear", label: "Năm công bố", header: "Năm", type: "number", min: 1800, max: 2200 },
            { key: "venue", label: "Tạp chí / nơi công bố", header: "Tạp chí", maxLength: 1000 },
            { key: "status", label: "Trạng thái công bố", header: "Trạng thái", required: true, options: [{ value: "ACTIVE", label: "Hiển thị" }, { value: "INACTIVE", label: "Lưu lịch sử" }] },
            { key: "doi", label: "DOI", maxLength: 1000, table: false },
            { key: "authors", label: "Tác giả", maxLength: 1000, table: false },
            { key: "notes", label: "Ghi chú công bố", type: "textarea", maxLength: 4000, table: false }
          ]} editable={editable && !busy} canDelete={(row) => !row.id} commitLabel="Lưu hồ sơ"
            onChange={(rows) => setForm((current) => ({ ...current, publications: rows }))}
            newRow={() => ({ title: "", status: "ACTIVE" })} addLabel="Thêm công bố" emptyMessage="Chưa có công bố." />
          <CvRowTable<Participation> name="profile-participations" title="Quá trình tham gia nghiên cứu" hint="Thông tin tự khai, không cấp quyền trên đề tài. Các phiên bản trước được giữ trong lịch sử." rows={form.participations ?? []} columns={[
            { key: "projectTitle", label: "Tên đề tài / dự án *", header: "Tên đề tài", required: true, maxLength: 500 },
            { key: "participationRole", label: "Vai trò *", required: true, maxLength: 240 },
            { key: "level", label: "Cấp đề tài *", header: "Cấp", required: true, options: Object.entries(levels).map(([value, label]) => ({ value, label })) },
            { key: "status", label: "Trạng thái tham gia", header: "Trạng thái", required: true, options: [{ value: "ACTIVE", label: "Đang tham gia" }, { value: "INACTIVE", label: "Đã kết thúc" }] },
            { key: "startsOn", label: "Ngày bắt đầu", type: "date", table: false },
            { key: "endsOn", label: "Ngày kết thúc", header: "Từ ngày–Đến ngày", type: "date", cell: (row) => `${row.startsOn || "—"} – ${row.endsOn || "—"}` },
            { key: "notes", label: "Ghi chú tham gia", type: "textarea", maxLength: 1000, table: false }
          ]} editable={editable && !busy} canDelete={(row) => !row.id} commitLabel="Lưu hồ sơ"
            validate={(row) => row.startsOn && row.endsOn && row.startsOn > row.endsOn ? { endsOn: t("Ngày kết thúc không được trước Ngày bắt đầu.") } : {}}
            onChange={(rows) => setForm((current) => ({ ...current, participations: rows }))}
            newRow={() => ({ projectTitle: "", participationRole: "", level: "ACADEMY_INSTITUTIONAL", status: "ACTIVE" })} addLabel="Thêm quá trình tham gia" emptyMessage="Chưa có quá trình tham gia." />
          <div className="button-row"><button className="button primary" type="submit">{busy ? t("Đang lưu…") : t("Lưu hồ sơ")}</button></div>
        </fieldset>
      </form>
      {duplicates.length ? <div className="state-message warning"><p>{t("Có hồ sơ có thể trùng:")}</p><ul>{duplicates.map((item) => <li key={item.id}>{item.fullName}</li>)}</ul><button className="button" disabled={busy} onClick={() => void save(true)}>{t("Xác nhận vẫn tạo hồ sơ")}</button></div> : null}
      {editing && !self ? <div className="button-row"><button className="button" disabled={busy || !allowed(editing.status === "ACTIVE" ? "researcher-profile.deactivate" : "researcher-profile.activate")} onClick={() => void perform(async () => { select((await setResearcherProfileStatus(editing.id, editing.status === "ACTIVE" ? "INACTIVE" : "ACTIVE", editing.viewerAuthorization.contextVersion)).profile); await load(); })}>{editing.status === "ACTIVE" ? t("Ngừng hoạt động hồ sơ") : t("Kích hoạt hồ sơ")}</button></div> : null}
    </section> : null}
    {editing && !self && profileTab === "account" ? <section className="section-card" id="profile-panel-account" role="tabpanel" aria-labelledby="profile-tab-account"><h2>{t("Tài khoản hệ thống / Quyền truy cập")}</h2>
      <p>{editing.account ? `${editing.account.email ?? t("Chưa có email")} — ${accountStatusLabel(editing.account.status, t)}${editing.account.username ? ` · ${editing.account.username}` : ""}` : t("Nhà khoa học này chưa có quyền truy cập DocManS.")}</p>
      {editing.credentialDelivery ? <p>{t("Gửi email gần nhất:")} {editing.credentialDelivery.status === "ACCEPTED" ? t("Máy chủ email đã nhận thư") : t("Chưa xác nhận gửi")}{editing.credentialDelivery.expiresAt ? ` · ${tf("Hết hạn {time}", { time: new Date(editing.credentialDelivery.expiresAt).toLocaleString(dateLocale) })}` : ""}</p> : null}
      <div className="form-grid two">
        <label className="field"><span>{t("Email kích hoạt *")}</span><input type="email" value={email} disabled={busy || !!editing.account} onChange={(event) => setEmail(event.target.value)} /><small>{t("Xác nhận địa chỉ của nhà nghiên cứu trước khi tạo hoặc gửi lại kích hoạt.")}</small></label>
        {editing.account ? <label className="field"><span>{t("Lý do hủy liên kết")}</span><input value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} /></label> : null}
      </div>
      <div className="button-row"><button className="button primary" disabled={busy || !email || !allowed("researcher-profile.account.create")} onClick={() => void accountAction("")}>{t("Tạo tài khoản và gửi email kích hoạt")}</button><button className="button" disabled={busy || !email || !allowed("researcher-profile.account.reset")} onClick={() => void accountAction("/resend-activation")}>{t("Gửi lại email kích hoạt")}</button><button className="button" disabled={busy || !reason || !allowed("researcher-profile.account.unlink")} onClick={() => void accountAction("/unlink")}>{t("Hủy liên kết")}</button></div>
      {!editing.account && allowed("researcher-profile.account.link") ? <div><h3>{t("Liên kết tài khoản đã có")}</h3><label className="field"><span>{t("Tìm tài khoản chưa liên kết")}</span><input value={accountQuery} onChange={(event) => setAccountQuery(event.target.value)} /></label><button className="button" disabled={busy} onClick={() => void perform(async () => { setAccounts((await profileRequest<{ accounts: typeof accounts }>(`/${editing.id}/account-candidates?keyword=${encodeURIComponent(accountQuery)}`)).accounts); setSelectedAccount(""); })}>{t("Tìm tài khoản")}</button><label className="field"><span>{t("Tài khoản phù hợp")}</span><select value={selectedAccount} onChange={(event) => setSelectedAccount(event.target.value)}><option value="">{t("Chọn tài khoản")}</option>{accounts.map((item) => <option key={item.id} value={item.id}>{item.displayName} ({item.username})</option>)}</select></label><button className="button" disabled={busy || !selectedAccount} onClick={() => void accountAction("/link")}>{t("Liên kết tài khoản")}</button></div> : null}
    </section> : null}
    {editing && profileTab === "history" ? <section className="section-card" id="profile-panel-history" role="tabpanel" aria-labelledby="profile-tab-history"><h2>{t("Lịch sử hồ sơ")}</h2>
      {editing.participations.filter((item) => item.status === "SUPERSEDED").map((item) => <details key={item.id}><summary>{item.projectTitle} — {t("phiên bản trước")}</summary><p>{item.participationRole} · {t(levels[item.level])} · {item.startsOn || "—"} – {item.endsOn || "—"}</p><p>{item.notes}</p></details>)}
      <button className="button" disabled={busy || !allowed("researcher-profile.history.read")} onClick={() => void perform(async () => setHistory((await profileRequest<{ history: ProfileHistory[] }>(`/${editing.id}/history`)).history))}>{t("Xem lịch sử thay đổi")}</button>
      {history?.map((item) => <details key={item.id}><summary>{new Date(item.createdAt).toLocaleString(dateLocale)} · {historyActions[item.action] ? t(historyActions[item.action]) : item.action}</summary><p>{item.reason}</p><HistoryChanges before={item.beforeFacts} after={item.afterFacts} /><HistoryFacts label="Trước" facts={item.beforeFacts} /><HistoryFacts label="Sau" facts={item.afterFacts} /></details>)}
      {history?.length === 0 ? <p>{t("Chưa có lịch sử thay đổi.")}</p> : null}
    </section> : null}
    {editing && !self && profileTab === "cv" ? <section id="profile-panel-cv" role="tabpanel" aria-labelledby="profile-tab-cv"><ScientificCvWorkspace target={editing.id} onSaved={(profile) => { select(profile); setProfileTab("cv"); }} /></section> : null}
    {editing && profileTab === "preview" ? <section className="section-card profile-print-preview" id="profile-panel-preview" role="tabpanel" aria-labelledby="profile-tab-preview">
      <div className="section-header"><div><h2>{t("Tóm tắt lý lịch khoa học")}</h2><p className="record-meta">{t("Bản trình bày được tạo từ dữ liệu DocManS hiện có; không bổ sung trường nghiệp vụ mới.")}</p></div><button className="button" type="button" onClick={() => window.print()}>{t("In hồ sơ")}</button></div>
      <dl className="summary-grid">
        <div><dt>{t("Họ và tên")}</dt><dd>{form.fullName || "—"}</dd></div>
        <div><dt>{t("Đơn vị")}</dt><dd>{editing.managementOrganization.name}</dd></div>
        <div><dt>{t("Học hàm / học vị")}</dt><dd>{[editing.academicRank?.name, editing.academicDegree?.name].filter(Boolean).join(" · ") || "—"}</dd></div>
        <div><dt>{t("Chức vụ / vị trí")}</dt><dd>{form.position || form.title || "—"}</dd></div>
        <div><dt>{t("Email")}</dt><dd>{form.contactEmail || "—"}</dd></div>
        <div><dt>{t("Điện thoại")}</dt><dd>{form.contactPhone || "—"}</dd></div>
        <div><dt>{t("Lĩnh vực nghiên cứu")}</dt><dd>{selectedResearchFields.map((item) => t(item.name)).join(", ") || "—"}</dd></div>
        <div><dt>{t("Chuyên môn / từ khóa")}</dt><dd>{keywords || "—"}</dd></div>
      </dl>
      <h3>{t("Công bố")}</h3>
      {form.publications?.filter((item) => item.status !== "INACTIVE").length ? <ol>{form.publications.filter((item) => item.status !== "INACTIVE").map((item, index) => <li key={item.id ?? index}>{item.title}{item.authors ? ` — ${item.authors}` : ""}{item.venue ? `, ${item.venue}` : ""}{item.publicationYear ? ` (${item.publicationYear})` : ""}</li>)}</ol> : <p>{t("Chưa có công bố.")}</p>}
      <h3>{t("Quá trình tham gia nghiên cứu")}</h3>
      {form.participations?.length ? <ul>{form.participations.map((item, index) => <li key={item.id ?? index}><strong>{item.projectTitle}</strong> — {item.participationRole}, {t(levels[item.level])}</li>)}</ul> : <p>{t("Chưa có quá trình tham gia.")}</p>}
    </section> : null}
  </div>;
}

function accountLabel(account: ResearcherProfile["account"], t: (vi: string) => string) {
  return account ? account.username || account.email || t("Đã liên kết tài khoản") : t("Chưa có tài khoản");
}

function accountStatusLabel(status: string, t: (vi: string) => string) {
  return status === "active" ? t("Đang hoạt động") : status === "pending_activation" ? t("Chờ kích hoạt") : t("Đã khóa");
}
