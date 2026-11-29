"use client";

import Link from "next/link";
import { Check, Circle, KeyRound, LockKeyhole, MailCheck, ShieldCheck, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { PasswordInput } from "@/components/auth/password-input";
import { useSession } from "@/components/auth/session-provider";
import { useI18n, T } from "@/lib/i18n";
import { changePassword, completeAccountActivation, completePasswordReset, requestPasswordReset, setLoginOtpEnabled } from "@/lib/auth-api";

/** Xác thực hai lớp qua thư: vai trò bắt buộc chỉ xem trạng thái; vai trò khác tự bật, tắt. */
export function LoginOtpSettings() {
  const { t } = useI18n();
  const { account, refreshCurrentUser } = useSession();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const state = account?.loginOtp;
  if (!state || account?.mustChangePassword) return null;
  return (
    <div className="admin-form">
      <h2>{t("Xác thực hai lớp")}</h2>
      <p className="record-meta">
        {t(state.modeActive === false
          ? "Chính sách xác thực hai lớp qua thư đang tạm tắt trên máy chủ (LOGIN_OTP_MODE=off)."
          : state.required
            ? "Vai trò của đồng chí bắt buộc xác thực hai lớp: mỗi lần đăng nhập, hệ thống gửi mã 6 chữ số tới thư công vụ."
            : state.enabled
              ? "Đang bật: mỗi lần đăng nhập, hệ thống gửi mã 6 chữ số tới thư công vụ của đồng chí."
              : "Đang tắt. Bật để mỗi lần đăng nhập cần thêm mã gửi tới thư công vụ, kể cả khi mật khẩu bị lộ.")}
      </p>
      {error ? <p className="form-error" role="alert">{t(error)}</p> : null}
      {state.required ? null : (
        <button
          className="button"
          disabled={busy}
          type="button"
          onClick={async () => {
            setError("");
            setBusy(true);
            try {
              await setLoginOtpEnabled(!state.enabled);
              await refreshCurrentUser();
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : t("Không thể thay đổi xác thực hai lớp."));
            } finally {
              setBusy(false);
            }
          }}
        >
          {t(busy ? "Đang xử lý" : state.enabled ? "Tắt xác thực hai lớp" : "Bật xác thực hai lớp")}
        </button>
      )}
    </div>
  );
}

export function ChangePasswordForm() {
  const { t } = useI18n();
  const router = useRouter(); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  return <form className="admin-form" onSubmit={async (event) => {
    event.preventDefault(); setError(""); const form = new FormData(event.currentTarget);
    const currentPassword = String(form.get("currentPassword") ?? ""); const newPassword = String(form.get("newPassword") ?? "");
    if (newPassword !== String(form.get("confirmPassword") ?? "")) return setError(t("Mật khẩu xác nhận không khớp."));
    setBusy(true); try { await changePassword(currentPassword, newPassword); router.replace("/login"); router.refresh(); } catch (cause) { setError(cause instanceof Error ? cause.message : t("Không thể đổi mật khẩu.")); } finally { setBusy(false); }
  }}>
    <label className="field"><span>{t("Mật khẩu hiện tại")}</span><input name="currentPassword" type="password" autoComplete="current-password" /></label>
    <label className="field"><span>{t("Mật khẩu mới")}</span><input name="newPassword" type="password" autoComplete="new-password" /></label>
    <label className="field"><span>{t("Xác nhận mật khẩu mới")}</span><input name="confirmPassword" type="password" autoComplete="new-password" /></label>
    <p className="record-meta">{t("Tối thiểu 12 ký tự, gồm chữ hoa, chữ thường và chữ số; không có khoảng trắng.")}</p>
    {error ? <p className="form-error" role="alert">{t(error)}</p> : null}
    <button className="button primary" disabled={busy} type="submit">{t(busy ? "Đang xử lý" : "Đổi mật khẩu")}</button>
  </form>;
}

const PASSWORD_RULES: { label: string; test: (value: string) => boolean }[] = [
  { label: "Tối thiểu 12 ký tự", test: (value) => value.length >= 12 },
  { label: "Có chữ hoa", test: (value) => /[A-Z]/.test(value) },
  { label: "Có chữ thường", test: (value) => /[a-z]/.test(value) },
  { label: "Có chữ số", test: (value) => /\d/.test(value) },
  { label: "Không có khoảng trắng", test: (value) => value.length > 0 && !/\s/.test(value) }
];

export function ResetPasswordForm() {
  const { t } = useI18n();
  const router = useRouter(); const [activationToken, setActivationToken] = useState(""); const [linkToken, setLinkToken] = useState(""); const [ready, setReady] = useState(false); const [error, setError] = useState(""); const [confirmError, setConfirmError] = useState(""); const [busy, setBusy] = useState(false); const [pendingApproval, setPendingApproval] = useState(false); const [succeeded, setSucceeded] = useState(false); const [newPassword, setNewPassword] = useState("");
  useEffect(() => { const params = new URLSearchParams(window.location.hash.length > 1 ? window.location.hash.slice(1) : window.location.search); const token = params.get("token") ?? ""; if (params.get("mode") === "activation") setActivationToken(token); else setLinkToken(token); setReady(true); }, []);
  useEffect(() => { if (!succeeded) return; const timer = setTimeout(() => router.replace("/login"), 5000); return () => clearTimeout(timer); }, [succeeded, router]);
  const isActivation = Boolean(activationToken);
  const footer = <Link href="/login"><T>{"Về trang đăng nhập"}</T></Link>;
  if (!ready) return <AuthShell kicker="Khôi phục truy cập" title="Thiết lập mật khẩu" description="Đang kiểm tra liên kết..."><p className="record-meta" role="status">{t("Đang tải...")}</p></AuthShell>;
  if (succeeded) return (
    <AuthShell kicker={isActivation ? "Kích hoạt tài khoản" : "Khôi phục truy cập"} title={isActivation ? "Đã kích hoạt tài khoản" : "Đã đặt lại mật khẩu"} description="Bạn có thể đăng nhập bằng mật khẩu mới.">
      <div role="status">
        <p className="auth-notice success"><ShieldCheck size={18} aria-hidden="true" /><span>{t(isActivation ? "Thiết lập mật khẩu thành công." : "Đặt lại mật khẩu thành công.")} {t("Hệ thống sẽ tự chuyển về trang đăng nhập sau 5 giây.")}</span></p>
        <button className="button primary auth-submit" type="button" onClick={() => router.replace("/login")}>{t("Quay lại trang đăng nhập")}</button>
      </div>
    </AuthShell>
  );
  if (pendingApproval) return (
    <AuthShell kicker="Kích hoạt tài khoản" title="Đã xác minh email" description="Mật khẩu của bạn đã được thiết lập." footer={footer}>
      <div role="status">
        <p className="auth-notice success"><ShieldCheck size={18} aria-hidden="true" /><span>{t("Tài khoản đang chờ cán bộ quản lý khoa học duyệt. Bạn sẽ nhận email khi được duyệt và có thể đăng nhập sau đó.")}</span></p>
        <ol className="auth-steps" aria-label={t("Tiến trình kích hoạt")}>
          <li className="done"><span className="auth-step-index" aria-hidden="true"><Check size={14} /></span>{t("Xác minh email")} <span className="record-meta">{t("(hoàn thành)")}</span></li>
          <li className="done"><span className="auth-step-index" aria-hidden="true"><Check size={14} /></span>{t("Đặt mật khẩu")} <span className="record-meta">{t("(hoàn thành)")}</span></li>
          <li className="current"><span className="auth-step-index" aria-hidden="true">3</span>{t("Chờ duyệt")} <span className="record-meta">{t("(bước hiện tại)")}</span></li>
        </ol>
      </div>
    </AuthShell>
  );
  return (
    <AuthShell kicker={isActivation ? "Kích hoạt tài khoản" : "Khôi phục truy cập"} title="Thiết lập mật khẩu" description={isActivation ? "Liên kết kích hoạt hợp lệ. Đặt mật khẩu để hoàn tất xác minh email." : linkToken ? "Đặt mật khẩu mới cho tài khoản của bạn." : "Nhập mã đặt lại do quản trị viên cung cấp và mật khẩu mới."} footer={footer}>
      <form className="auth-form" noValidate onSubmit={async (event) => {
        event.preventDefault(); const formElement = event.currentTarget; const form = new FormData(formElement); setError("");
        const token = activationToken || linkToken || String(form.get("token") ?? "").trim();
        const password = String(form.get("newPassword") ?? "");
        const confirmPassword = String(form.get("confirmPassword") ?? "");
        if (!token) return setError(t("Cần mã đặt lại mật khẩu do quản trị viên cung cấp."));
        if (password !== confirmPassword) { setConfirmError(t("Mật khẩu xác nhận không khớp.")); return; }
        setConfirmError(""); setBusy(true); try {
          if (activationToken) {
            // Story 13.11: tài khoản tự đăng ký còn chờ duyệt nên ở lại trang và báo trạng thái.
            if ((await completeAccountActivation(token, password, confirmPassword)).status === "pending_approval") return setPendingApproval(true);
          } else await completePasswordReset(token, password);
          setSucceeded(true);
        } catch (cause) { setError(cause instanceof Error ? cause.message : t("Không thể thiết lập mật khẩu.")); formElement.reset(); setNewPassword(""); } finally { setBusy(false); }
      }}>
        {isActivation || linkToken ? null : <div className="field">
          <label htmlFor="reset-token">{t("Mã đặt lại mật khẩu")}</label>
          <div className="field-input with-icon"><KeyRound size={18} aria-hidden="true" /><input id="reset-token" name="token" autoComplete="one-time-code" /></div>
        </div>}
        <div className="field">
          <label htmlFor="reset-new-password">{t("Mật khẩu mới")}</label>
          <div className="field-input with-icon"><LockKeyhole size={18} aria-hidden="true" /><PasswordInput id="reset-new-password" name="newPassword" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} aria-describedby="reset-password-rules" /></div>
          <ul className="password-rules" id="reset-password-rules" aria-label={t("Yêu cầu mật khẩu")}>
            {PASSWORD_RULES.map((rule) => { const ok = rule.test(newPassword); return <li className={ok ? "met" : undefined} key={rule.label}>{ok ? <Check size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}{t(rule.label)}<span className="sr-only">{t(ok ? " — đạt" : " — chưa đạt")}</span></li>; })}
          </ul>
        </div>
        <div className="field">
          <label htmlFor="reset-confirm-password">{t("Xác nhận mật khẩu mới")}</label>
          <div className="field-input with-icon"><LockKeyhole size={18} aria-hidden="true" /><PasswordInput id="reset-confirm-password" name="confirmPassword" autoComplete="new-password" aria-invalid={Boolean(confirmError)} aria-describedby={confirmError ? "reset-confirm-error" : undefined} onChange={() => setConfirmError("")} /></div>
          {confirmError ? <span className="field-error" id="reset-confirm-error">{confirmError}</span> : null}
        </div>
        {error ? <p className="auth-notice danger" role="alert">{t(error)}</p> : null}
        <button className="button primary auth-submit" disabled={busy} type="submit">{t(busy ? "Đang xử lý..." : isActivation ? "Thiết lập mật khẩu" : "Đặt lại mật khẩu")}</button>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordForm() {
  const { t } = useI18n();
  const [error, setError] = useState(""); const [done, setDone] = useState(""); const [busy, setBusy] = useState(false);
  const footer = <Link href="/login">{t("Về trang đăng nhập")}</Link>;
  if (done) return (
    <AuthShell kicker="Khôi phục truy cập" title="Kiểm tra hộp thư của bạn" description={done} footer={footer}>
      <p className="auth-notice success" role="status"><MailCheck size={18} aria-hidden="true" /><span>{t("Nếu không thấy email, hãy kiểm tra thư mục thư rác (spam) hoặc liên hệ quản trị viên hệ thống.")}</span></p>
    </AuthShell>
  );
  return (
    <AuthShell kicker="Khôi phục truy cập" title="Quên mật khẩu" description="Nhập tên đăng nhập hoặc email của tài khoản. Hệ thống sẽ gửi liên kết đặt lại mật khẩu tới email đã đăng ký." footer={footer}>
      <form className="auth-form" noValidate onSubmit={async (event) => {
        event.preventDefault(); setError("");
        const identifier = String(new FormData(event.currentTarget).get("identifier") ?? "").trim();
        if (!identifier) return setError(t("Vui lòng nhập tên đăng nhập hoặc email."));
        setBusy(true); try { setDone(await requestPasswordReset(identifier)); } catch (cause) { setError(cause instanceof Error ? cause.message : t("Không thể gửi yêu cầu đặt lại mật khẩu.")); } finally { setBusy(false); }
      }}>
        <div className="field">
          <label htmlFor="forgot-identifier">{t("Tên đăng nhập hoặc email")}</label>
          <div className="field-input with-icon"><UserRound size={18} aria-hidden="true" /><input id="forgot-identifier" name="identifier" autoComplete="username" placeholder={t("Nhập tên đăng nhập hoặc email")} /></div>
        </div>
        {error ? <p className="auth-notice danger" role="alert">{t(error)}</p> : null}
        <button className="button primary auth-submit" disabled={busy} type="submit">{t(busy ? "Đang gửi..." : "Gửi liên kết đặt lại")}</button>
      </form>
    </AuthShell>
  );
}
