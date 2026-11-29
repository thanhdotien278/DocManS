import { T } from "@/lib/i18n";
import { ChangePasswordForm, LoginOtpSettings } from "@/components/auth/password-forms";

export default function ChangePasswordPage() {
  return <section className="page-section"><div className="page-heading"><p className="eyebrow"><T>{"Tài khoản"}</T></p><h1><T>{"Đổi mật khẩu"}</T></h1><p><T>{"Đổi mật khẩu sẽ đăng xuất mọi phiên đang hoạt động."}</T></p></div><ChangePasswordForm /><LoginOtpSettings /></section>;
}
