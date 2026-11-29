"use client";

import { useEffect, useState } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import { approveRegistrationRequest, listRegistrationRequests, rejectRegistrationRequest, type AccountType, type RegistrationRequest, type RegistrationUnit } from "@/lib/registration-api";

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = { INTERNAL: "Trong học viện", EXTERNAL: "Ngoài học viện" };

export function RegistrationRequestsPanel() {
  const { t, tf } = useI18n();
  const [requests, setRequests] = useState<RegistrationRequest[]>([]);
  const [units, setUnits] = useState<RegistrationUnit[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [selected, setSelected] = useState<RegistrationRequest | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try { const data = await listRegistrationRequests(); setRequests(data.requests); setUnits(data.organizationUnits); setState("ready"); } catch (cause) { setError(cause instanceof Error ? cause.message : ""); setState("error"); }
  }
  useEffect(() => { void refresh(); }, []);

  async function decide(action: () => Promise<unknown>, success: string) {
    setBusy(true); setError(""); setMessage("");
    try { await action(); setMessage(success); setSelected(null); } catch (cause) { setError(cause instanceof Error ? cause.message : t("Không thể xử lý yêu cầu.")); } finally { setBusy(false); await refresh(); }
  }

  if (state === "loading") return <p className="record-meta">{t("Đang tải...")}</p>;
  if (state === "error") return <p className="form-error" role="alert">{error || t("Không thể tải danh sách yêu cầu đăng ký.")}</p>;

  return <div className="grid two-column">
    <SectionCard title={t("Chờ duyệt")} subtitle={tf("{count} yêu cầu đã xác minh email", { count: requests.length })}>
      {message ? <p role="status">{message}</p> : null}
      {requests.length === 0 ? <EmptyState title={t("Không có yêu cầu")} message={t("Chưa có yêu cầu đăng ký nào chờ duyệt.")} /> :
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách yêu cầu đăng ký")}>
          <table className="data-table">
            <thead><tr><th>{t("Họ tên")}</th><th>{t("Tên đăng nhập")}</th><th>Email</th><th>{t("Đối tượng")}</th><th>{t("Ngày đăng ký")}</th><th /></tr></thead>
            <tbody>{requests.map((request) => <tr key={request.id}>
              <td>{request.fullName}</td><td>{request.username}</td><td>{request.email}</td><td>{t(ACCOUNT_TYPE_LABELS[request.accountType])}</td>
              <td>{new Date(request.createdAt).toLocaleDateString("vi-VN")}</td>
              <td><button className="button" type="button" onClick={() => { setSelected(request); setError(""); setMessage(""); }}>{t("Xử lý")}</button></td>
            </tr>)}</tbody>
          </table>
        </div>}
    </SectionCard>
    {selected ? <SectionCard title={selected.fullName} subtitle={`${selected.username} · ${selected.email}`}>
      <form className="admin-form" key={selected.id} onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const accountType = String(form.get("accountType")) as AccountType;
        const organizationUnitId = String(form.get("organizationUnitId") ?? "");
        if (!organizationUnitId) return setError(t("Vui lòng chọn đơn vị quản lý."));
        void decide(() => approveRegistrationRequest(selected.id, { organizationUnitId, accountType, externalAffiliation: String(form.get("externalAffiliation") ?? "").trim() || undefined }), tf("Đã duyệt tài khoản {username}.", { username: selected.username }));
      }}>
        <label className="field"><span>{t("Đối tượng")}</span><select name="accountType" defaultValue={selected.accountType}>
          <option value="INTERNAL">{t("Trong học viện (NCV)")}</option><option value="EXTERNAL">{t("Ngoài học viện (NNB)")}</option>
        </select></label>
        <label className="field"><span>{t("Đơn vị quản lý")}</span><select name="organizationUnitId" defaultValue={selected.requestedOrganizationUnitId ?? ""}>
          <option value="" disabled>{t("Chọn đơn vị")}</option>{units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
        </select></label>
        <label className="field"><span>{t("Đơn vị công tác bên ngoài (chỉ với NNB)")}</span><input name="externalAffiliation" maxLength={240} /></label>
        <button className="button primary" disabled={busy} type="submit">{t("Duyệt")}</button>
      </form>
      <form className="admin-form" onSubmit={(event) => {
        event.preventDefault();
        const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
        if (!reason) return setError(t("Lý do từ chối là bắt buộc."));
        void decide(() => rejectRegistrationRequest(selected.id, reason), tf("Đã từ chối yêu cầu của {username}.", { username: selected.username }));
      }}>
        <label className="field"><span>{t("Lý do từ chối")}</span><textarea name="reason" maxLength={500} rows={3} /></label>
        <button className="button" disabled={busy} type="submit">{t("Từ chối")}</button>
      </form>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </SectionCard> : null}
  </div>;
}
