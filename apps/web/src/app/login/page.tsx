import { Building2, ShieldCheck } from "lucide-react";
import { PublicHeader } from "@/components/auth/public-header";
import { T } from "@/lib/i18n";
import { LoginForm } from "@/components/auth/login-form";

export default function LoginPage() {
  return (
    <div className="public-page">
    <PublicHeader />
    <div className="login-shell">
      <section className="login-panel" aria-labelledby="login-title">
        <div className="login-brand">
          <div>
            <p className="login-kicker"><T>{"Cổng thông tin nghiên cứu"}</T></p>
            <h1 className="login-title" id="login-title">
              <T>{"Đăng nhập hệ thống"}</T>
            </h1>
            <p className="login-subtitle"><T>{"Dùng tài khoản được cấp hoặc đã đăng ký để truy cập khu vực nghiệp vụ."}</T></p>
          </div>
        </div>

        <LoginForm />
      </section>

      <aside className="login-context">
        <section className="login-summary-card" aria-live="polite">
          <p className="login-summary-label"><T>{"Tài khoản được cấp"}</T></p>
          <h2><T>{"Truy cập hệ thống"}</T></h2>
          <dl className="summary-grid">
            <div>
              <dt><T>{"Phạm vi"}</T></dt>
              <dd><T>{"Người dùng nội bộ và nhà nghiên cứu bên ngoài được cấp tài khoản"}</T></dd>
            </div>
            <div>
              <dt><T>{"Bảo vệ"}</T></dt>
              <dd><T>{"Phiên đăng nhập được kiểm tra trước khi vào khu vực nghiệp vụ"}</T></dd>
            </div>
          </dl>
        </section>

        <section className="login-note-card">
          <h2><T>{"Nguyên tắc truy cập"}</T></h2>
          <ul className="login-note-list">
            <li><T>{"Sử dụng tài khoản được cấp đúng vai trò và đơn vị công tác."}</T></li>
            <li><T>{"Thông tin điều hướng và ngữ cảnh người dùng được nạp từ phiên đăng nhập hiện hành."}</T></li>
            <li><T>{"Kết thúc phiên làm việc bằng chức năng đăng xuất trong menu người dùng."}</T></li>
          </ul>
        </section>

        <section className="login-note-card">
          <h2><T>{"Trạng thái bảo vệ"}</T></h2>
          <div className="access-status-row">
            <ShieldCheck size={18} aria-hidden="true" />
            <span><T>{"Các trang nội bộ yêu cầu phiên đăng nhập hợp lệ"}</T></span>
          </div>
          <div className="access-status-row" style={{ marginTop: 10 }}>
            <Building2 size={18} aria-hidden="true" />
            <span><T>{"Thông tin vai trò và đơn vị hiển thị trong giao diện sau khi đăng nhập"}</T></span>
          </div>
        </section>
      </aside>
    </div>
    </div>
  );
}
