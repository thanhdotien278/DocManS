"use client";

import { Dialog } from "@/components/ui/dialog";
import { UserPositionsEditor } from "@/components/admin/user-positions-editor";
import { useEffect, useMemo, useState } from "react";
import { Edit3, KeyRound, Lock, Save, Search, Unlock, UserPlus, X } from "lucide-react";
import {
  createAdminUser,
  initiateAdminPasswordReset,
  loadAdminAccessData,
  updateAdminUser,
  updateAdminUserStatus,
  type AdminRole,
  type AdminUser,
  type OrganizationUnit,
  type UserFilterInput
} from "@/lib/admin-api";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useI18n } from "@/lib/i18n";

type LoadState = "loading" | "ready" | "error";

function readUserFilters(formElement: HTMLFormElement): UserFilterInput {
  const form = new FormData(formElement);

  return {
    keyword: String(form.get("keyword") ?? "").trim(),
    systemRole: String(form.get("systemRole") ?? ""),
    organizationId: String(form.get("organizationId") ?? ""),
    status: String(form.get("status") ?? "")
  };
}

export function AdminUsersPanel() {
  const { t, tf } = useI18n();
  const [showCreate, setShowCreate] = useState(false);
  const [state, setState] = useState<LoadState>("loading");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [resultCount, setResultCount] = useState(0);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [organizationUnits, setOrganizationUnits] = useState<OrganizationUnit[]>([]);
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [filters, setFilters] = useState<UserFilterInput>({});
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [resetCredential, setResetCredential] = useState<{ username: string; token: string; expiresAt: string } | null>(null);
  const [isResetting, setIsResetting] = useState(false);

  async function refresh(nextFilters = filters) {
    setState("loading");
    try {
      const data = await loadAdminAccessData(nextFilters);
      setUsers(data.users);
      setResultCount(data.total);
      setRoles(data.roles);
      setOrganizationUnits(data.organizationUnits);
      setState("ready");
    } catch {
      setState("error");
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const activeCount = useMemo(() => users.filter((user) => user.status === "active").length, [users]);
  const hasAppliedFilters = Boolean(filters.keyword || filters.systemRole || filters.organizationId || filters.status);

  async function handleFilterSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextFilters = readUserFilters(event.currentTarget);

    setFilters(nextFilters);
    await refresh(nextFilters);
  }

  async function handleFilterChange(event: React.ChangeEvent<HTMLSelectElement>) {
    const form = event.currentTarget.form;
    if (!form) {
      return;
    }

    const nextFilters = readUserFilters(form);

    setFilters(nextFilters);
    await refresh(nextFilters);
  }

  async function clearFilters(form: HTMLFormElement) {
    form.reset();
    const nextFilters = {};
    setFilters(nextFilters);
    await refresh(nextFilters);
  }

  async function handleCreateUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const input = {
      username: String(form.get("username") ?? "").trim(),
      displayName: String(form.get("displayName") ?? "").trim(),
      password: String(form.get("password") ?? ""),
      confirmPassword: String(form.get("confirmPassword") ?? ""),
      systemRole: String(form.get("systemRole") ?? ""),
      organizationUnitId: String(form.get("organizationUnitId") ?? ""),
      credentialEmail: String(form.get("credentialEmail") ?? "").trim()
    };

    if (
      !input.username ||
      !input.displayName ||
      !input.password ||
      !input.confirmPassword ||
      !input.systemRole ||
      !input.organizationUnitId
    ) {
      setFormError(t("Vui lòng nhập đủ thông tin tài khoản, vai trò và đơn vị."));
      return;
    }

    if (input.password !== input.confirmPassword) {
      setFormError(t("Mật khẩu xác nhận không khớp."));
      return;
    }

    setIsSubmitting(true);
    try {
      await createAdminUser({
        username: input.username,
        displayName: input.displayName,
        password: input.password,
        systemRole: input.systemRole,
        organizationUnitId: input.organizationUnitId,
        ...(input.credentialEmail ? { credentialEmail: input.credentialEmail } : {})
      });
      if (formElement.isConnected) {
        formElement.reset();
      }
      setMessage(t("Đã tạo tài khoản và gán phạm vi truy cập."));
      await refresh();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể tạo tài khoản."));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleStatusChange(userId: string, status: string) {
    setMessage("");
    setFormError("");
    const confirmed = window.confirm(
      status === "active"
        ? t("Mở khóa/kích hoạt lại tài khoản này?")
        : t("Khóa/vô hiệu hóa tài khoản này? Người dùng sẽ không thể đăng nhập hoặc tiếp tục phiên hiện tại.")
    );
    if (!confirmed) {
      return;
    }

    try {
      const result = await updateAdminUserStatus(userId, status);
      setUsers((current) => current.map((user) => (user.id === userId ? result.user : user)));
      setMessage(status === "active" ? t("Đã mở khóa tài khoản.") : t("Đã khóa tài khoản."));
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể cập nhật trạng thái."));
    }
  }

  async function handlePasswordReset(user: AdminUser) {
    if (isResetting) return;
    if (!window.confirm(tf("Khởi tạo mã đặt lại mật khẩu một lần cho {username}? Mã sẽ chỉ hiển thị sau khi tạo.", { username: user.username }))) return;
    setFormError(""); setMessage("");
    setIsResetting(true);
    try { const result = await initiateAdminPasswordReset(user.id); setResetCredential({ username: user.username, ...result }); }
    catch (error) { setFormError(error instanceof Error ? error.message : t("Không thể khởi tạo đặt lại mật khẩu.")); }
    finally { setIsResetting(false); }
  }

  async function handleEditUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingUser) {
      return;
    }

    setFormError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const credentialEmail = String(form.get("credentialEmail") ?? "").trim();
    const input = {
      displayName: String(form.get("displayName") ?? "").trim(),
      systemRole: String(form.get("systemRole") ?? ""),
      organizationUnitId: String(form.get("organizationUnitId") ?? ""),
      ...(credentialEmail ? { credentialEmail } : {})
    };

    if (!input.displayName || !input.systemRole || !input.organizationUnitId) {
      setFormError(t("Vui lòng nhập đủ họ tên hiển thị, vai trò và phạm vi đơn vị."));
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await updateAdminUser(editingUser.id, input);
      setUsers((current) => current.map((user) => (user.id === editingUser.id ? result.user : user)));
      setEditingUser(result.user);
      setMessage(t("Đã cập nhật tài khoản, vai trò và phạm vi đơn vị."));
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể cập nhật tài khoản."));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="grid">
      <SectionCard action={<button className="button primary" type="button" onClick={() => { setFormError(""); setMessage(""); setEditingUser(null); setShowCreate(true); }}>{t("Tạo tài khoản")}</button>}
        title={t("Tài khoản nội bộ")}
        subtitle={tf("{total} kết quả, {active} đang hoạt động", { total: resultCount, active: activeCount })}
      >
        {state === "loading" ? <p className="state-message">{t("Đang tải danh sách tài khoản...")}</p> : null}
        {state === "error" ? <p className="state-message error">{t("Không thể tải dữ liệu quản trị tài khoản.")}</p> : null}
        {resetCredential ? <div className="state-message success"><p>{t("Mã một lần cho")} <strong>{resetCredential.username}</strong>, {tf("hết hạn {time}", { time: new Date(resetCredential.expiresAt).toLocaleString("vi-VN") })}:</p><code>{resetCredential.token}</code><p>{t("Chuyển mã qua kênh được phê duyệt; mã sẽ không hiển thị lại sau khi rời trang.")}</p><button className="button" type="button" onClick={() => setResetCredential(null)}>{t("Đã sao chép an toàn")}</button></div> : null}
        <form className="filter-bar" onSubmit={(event) => void handleFilterSubmit(event)}>
          <label className="filter-field">
            <span>{t("Tìm kiếm")}</span>
            <input name="keyword" defaultValue={filters.keyword ?? ""} placeholder={t("Tên đăng nhập hoặc họ tên")} />
          </label>
          <label className="filter-field">
            <span>{t("Vai trò")}</span>
            <select
              name="systemRole"
              defaultValue={filters.systemRole ?? ""}
              onChange={(event) => void handleFilterChange(event)}
            >
              <option value="">{t("Tất cả vai trò")}</option>
              {roles.map((role) => (
                <option value={role.code} key={role.id}>
                  {role.label}
                </option>
              ))}
            </select>
          </label>
          <label className="filter-field">
            <span>{t("Đơn vị")}</span>
            <select
              name="organizationId"
              defaultValue={filters.organizationId ?? ""}
              onChange={(event) => void handleFilterChange(event)}
            >
              <option value="">{t("Tất cả đơn vị")}</option>
              {organizationUnits.map((unit) => (
                <option value={unit.id} key={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
          </label>
          <label className="filter-field">
            <span>{t("Trạng thái")}</span>
            <select
              name="status"
              defaultValue={filters.status ?? ""}
              onChange={(event) => void handleFilterChange(event)}
            >
              <option value="">{t("Tất cả")}</option>
              <option value="active">{t("Đang hoạt động")}</option>
              <option value="locked">{t("Bị khóa")}</option>
              <option value="disabled">{t("Vô hiệu hóa")}</option>
            </select>
          </label>
          <div className="button-row">
            <button className="button primary" type="submit">
              <Search size={16} aria-hidden="true" />
              {state === "loading" ? t("Đang lọc") : t("Lọc")}
            </button>
            <button className="button" type="button" onClick={(event) => void clearFilters(event.currentTarget.form!)}>
              <X size={16} aria-hidden="true" />
              {t("Xóa lọc")}
            </button>
          </div>
        </form>
        {state === "ready" && users.length === 0 ? (
          <EmptyState
            title={hasAppliedFilters ? t("Không có tài khoản phù hợp") : t("Chưa có tài khoản")}
            message={
              hasAppliedFilters
                ? t("Đổi điều kiện lọc hoặc xóa lọc để xem danh sách mặc định.")
                : t("Tạo tài khoản đầu tiên để gán vai trò và phạm vi đơn vị.")
            }
          />
        ) : null}
        {state === "ready" && users.length > 0 ? (
          <>
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách tài khoản")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Tài khoản")}</th>
                    <th>{t("Vai trò")}</th>
                    <th>{t("Đơn vị")}</th>
                    <th>{t("Chức danh")}</th>
                    <th>{t("Trạng thái")}</th>
                    <th>{t("Thao tác")}</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.id}>
                      <td>
                        <span className="record-title">{user.displayName}</span>
                        <span className="record-meta">{user.username}</span>
                      </td>
                      <td>{roles.find((role) => role.code === user.systemRole)?.label ?? t("Chưa xác định")}</td>
                      <td>{user.unit}</td>
                      <td>
                        {user.positions?.length ? user.positions.map((position) => (
                          <span key={position.organizationUnitId} className="record-meta" style={{ display: "block" }}>{position.label}</span>
                        )) : <span className="record-meta">—</span>}
                      </td>
                      <td>
                        <StatusBadge status={user.status === "active" ? "approved" : "blocked"} />
                        <span className="record-meta">{user.status === "active" ? t("Được truy cập") : t("Bị chặn truy cập")}</span>
                      </td>
                      <td>
                        <div className="button-row">
                          <button className="button" type="button" onClick={() => { setFormError(""); setMessage(""); setEditingUser(user); }}>
                            <Edit3 size={16} aria-hidden="true" />
                            {t("Sửa")}
                          </button>
                          <button className="button" type="button" onClick={() => void handlePasswordReset(user)}><KeyRound size={16} aria-hidden="true" />{t("Đặt lại MK")}</button>
                          <button
                            className={user.status === "active" ? "button danger" : "button"}
                            type="button"
                            onClick={() => void handleStatusChange(user.id, user.status === "active" ? "locked" : "active")}
                          >
                            {user.status === "active" ? <Lock size={16} aria-hidden="true" /> : <Unlock size={16} aria-hidden="true" />}
                            {user.status === "active" ? t("Khóa") : t("Mở")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-list">
              {users.map((user) => (
                <article className="list-card" key={user.id}>
                  <div className="list-card-header">
                    <div>
                      <span className="record-title">{user.displayName}</span>
                      <span className="record-meta">{user.username}</span>
                    </div>
                    <StatusBadge status={user.status === "active" ? "approved" : "blocked"} />
                  </div>
                  <span className="record-meta">
                    {roles.find((role) => role.code === user.systemRole)?.label ?? t("Chưa xác định")} - {user.unit}
                  </span>
                  <div className="button-row">
                    <button className="button" type="button" onClick={() => { setFormError(""); setMessage(""); setEditingUser(user); }}>
                      <Edit3 size={16} aria-hidden="true" />
                      {t("Sửa")}
                    </button>
                    <button className="button" type="button" onClick={() => void handlePasswordReset(user)}><KeyRound size={16} aria-hidden="true" />{t("Đặt lại mật khẩu")}</button>
                    <button
                      className={user.status === "active" ? "button danger" : "button"}
                      type="button"
                      onClick={() => void handleStatusChange(user.id, user.status === "active" ? "locked" : "active")}
                    >
                      {user.status === "active" ? <Lock size={16} aria-hidden="true" /> : <Unlock size={16} aria-hidden="true" />}
                      {user.status === "active" ? t("Khóa tài khoản") : t("Mở tài khoản")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : null}
      </SectionCard>

      {showCreate || editingUser ? <Dialog className="form-dialog" label={editingUser ? t("Cập nhật tài khoản") : t("Tạo tài khoản")} onClose={() => { setShowCreate(false); setEditingUser(null); }}>
      <SectionCard action={<button className="button" type="button" onClick={() => { setShowCreate(false); setEditingUser(null); }}>{t("Đóng")}</button>}
        title={editingUser ? t("Cập nhật tài khoản") : t("Tạo tài khoản")}
        subtitle={editingUser ? editingUser.username : t("Gán vai trò chính và phạm vi đơn vị ngay khi tạo")}
      >
        {editingUser ? (
          <>
          <form className="admin-form" key={editingUser.id} onSubmit={(event) => void handleEditUser(event)}>
            <label className="field">
              <span>{t("Tên đăng nhập")}</span>
              <input value={editingUser.username} disabled />
            </label>
            <label className="field">
              <span>{t("Họ tên hiển thị")}</span>
              <input name="displayName" defaultValue={editingUser.displayName} autoComplete="name" />
            </label>
            <label className="field">
              <span>{t("Thư công vụ")}</span>
              <input name="credentialEmail" type="email" autoComplete="off" defaultValue={editingUser.credentialEmail ?? ""} />
              <small className="record-meta">{t("Nhận mã xác thực hai lớp khi đăng nhập; bắt buộc với lãnh đạo, Phòng KHQS và quản trị.")}</small>
            </label>
            <label className="field">
              <span>{t("Vai trò")}</span>
              <select name="systemRole" defaultValue={editingUser.systemRole ?? ""}>
                {/* Tài khoản Sinh viên chỉ sinh ra từ tự đăng ký; không đổi vai trò qua lại. */}
                {roles.filter((role) => role.code !== "STUDENT_USER" || editingUser.systemRole === "STUDENT_USER").map((role) => (
                  <option value={role.code} key={role.id}>
                    {role.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("Phạm vi đơn vị")}</span>
              <select name="organizationUnitId" defaultValue={editingUser.organizationUnitId ?? ""}>
                <option value="" disabled>
                  {t("Chọn đơn vị")}
                </option>
                {organizationUnits.map((unit) => (
                  <option value={unit.id} key={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </select>
            </label>
            {formError ? <p className="form-error">{formError}</p> : null}
            {message ? <p className="state-message success">{message}</p> : null}
            <div className="button-row">
              <button className="button primary" type="submit" disabled={isSubmitting}>
                <Save size={16} aria-hidden="true" />
                {isSubmitting ? t("Đang lưu") : t("Lưu thay đổi")}
              </button>
              <button className="button" type="button" onClick={() => setEditingUser(null)}>
                <X size={16} aria-hidden="true" />
                {t("Hủy")}
              </button>
            </div>
          </form>
          <UserPositionsEditor
            key={`positions-${editingUser.id}`}
            user={editingUser}
            organizationUnits={organizationUnits}
            onSaved={(updated) => {
              setUsers((current) => current.map((item) => (item.id === updated.id ? { ...item, positions: updated.positions } : item)));
              setEditingUser((current) => (current && current.id === updated.id ? { ...current, positions: updated.positions } : current));
            }}
          />
          </>
        ) : (
          <form className="admin-form" key="create-user" onSubmit={(event) => void handleCreateUser(event)}>
            <label className="field">
              <span>{t("Tên đăng nhập")}</span>
              <input name="username" autoComplete="username" />
            </label>
            <label className="field">
              <span>{t("Họ tên hiển thị")}</span>
              <input name="displayName" autoComplete="name" />
            </label>
            <label className="field">
              <span>{t("Thư công vụ")}</span>
              <input name="credentialEmail" type="email" autoComplete="off" />
              <small className="record-meta">{t("Nhận mã xác thực hai lớp khi đăng nhập; bắt buộc với lãnh đạo, Phòng KHQS và quản trị.")}</small>
            </label>
            <label className="field">
              <span>{t("Mật khẩu khởi tạo")}</span>
              <input name="password" type="password" autoComplete="new-password" />
            </label>
            <label className="field">
              <span>{t("Xác nhận mật khẩu")}</span>
              <input name="confirmPassword" type="password" autoComplete="new-password" />
            </label>
            <label className="field">
              <span>{t("Vai trò")}</span>
              <select name="systemRole" defaultValue="">
                <option value="" disabled>
                  {t("Chọn vai trò")}
                </option>
                {roles.map((role) => (
                  <option value={role.code} key={role.id}>
                    {role.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("Phạm vi đơn vị")}</span>
              <select name="organizationUnitId" defaultValue="">
                <option value="" disabled>
                  {t("Chọn đơn vị")}
                </option>
                {organizationUnits.map((unit) => (
                  <option value={unit.id} key={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </select>
            </label>
            {formError ? <p className="form-error">{formError}</p> : null}
            {message ? <p className="state-message success">{message}</p> : null}
            <button className="button primary" type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Save size={16} aria-hidden="true" /> : <UserPlus size={16} aria-hidden="true" />}
              {isSubmitting ? t("Đang lưu") : t("Tạo tài khoản")}
            </button>
          </form>
        )}
      </SectionCard>
      </Dialog> : null}
    </div>
  );
}
