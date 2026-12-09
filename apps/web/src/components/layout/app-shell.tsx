"use client";

import Image from "next/image";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LogoutButton } from "@/components/auth/logout-button";
import { INSTITUTION_NAME } from "@/lib/institution";
import { useSession } from "@/components/auth/session-provider";
import { LanguageSwitch, useI18n } from "@/lib/i18n";
import { MobileNav } from "@/components/layout/mobile-nav";
import { NavLink } from "@/components/layout/nav-link";
import { NotificationBell } from "@/components/layout/notification-bell";
import { SectionNav } from "@/components/layout/section-nav";
import { getNavigationGroups, getNavigationItems } from "@/lib/navigation";
import { getApiBaseUrl, PUBLIC_ROUTES } from "@/lib/session";
import { useUiTheme } from "@/lib/ui-theme";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { account, isLoading } = useSession();
  const theme = useUiTheme();
  const { t } = useI18n();
  const userMenuRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const closeOutside = (event: MouseEvent) => {
      if (userMenuRef.current?.open && !userMenuRef.current.contains(event.target as Node)) {
        userMenuRef.current.open = false;
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && userMenuRef.current?.open) {
        userMenuRef.current.open = false;
      }
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  if (PUBLIC_ROUTES.includes(pathname)) {
    return <>{children}</>;
  }

  if (isLoading || !account) {
    return (
      <main className="content auth-loading" id="main-content" aria-live="polite">
        {t("Đang kiểm tra phiên đăng nhập...")}
      </main>
    );
  }

  if (account.mustChangePassword) return <main className="content" id="main-content" tabIndex={-1}><p role="status">{t("Bạn phải đổi mật khẩu tạm thời trước khi tiếp tục.")}</p>{pathname === "/change-password" ? children : <a href="/change-password">{t("Đổi mật khẩu")}</a>}<LogoutButton /></main>;

  const navigationItems = getNavigationItems(account.systemRole);
  const navigationGroups = getNavigationGroups(theme, account.systemRole);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">{t("Đến nội dung chính")}</a>
      <header className="topbar">
        <div className="topbar-row topbar-row-main">
          <Link className="topbar-brand" href={account.systemRole === "STUDENT_USER" ? "/student-research" : "/dashboard"} aria-label={t("Hệ thống quản lý nghiên cứu khoa học")}>
            <BrandMark />
            <div>
              <strong>{t("HỆ THỐNG QUẢN LÝ NGHIÊN CỨU KHOA HỌC, CÔNG NGHỆ VÀ ĐỔI MỚI SÁNG TẠO")}</strong>
              <span>{INSTITUTION_NAME}</span>
            </div>
          </Link>
          <div className="topbar-actions">
            <LanguageSwitch />
            <NotificationBell />
            <details className="user-menu" ref={userMenuRef}>
              <summary className="user-chip" aria-label={t("Người dùng hiện tại")}>
                {account.researcherProfileId ? <HeaderAvatar initials={account.initials} /> : <span className="avatar">{account.initials}</span>}
                <div>
                  <span className="user-name">{account.name}</span>
                  <span className="user-role">{navigationGroups ? `${account.systemRoleLabel} · ${account.unit}` : account.unit}</span>
                </div>
                <ChevronDown className="user-caret" size={16} aria-hidden="true" />
              </summary>
              <div className="user-menu-panel">
                <p className="user-menu-heading">{account.name}</p>
                <p className="user-menu-meta">{account.unit}</p>
                {account.positions.map((position) => (
                  <p key={position} className="user-menu-meta" style={{ fontWeight: 600 }}>
                    {position}
                  </p>
                ))}
                <a className="button" href="/change-password">{t("Đổi mật khẩu")}</a>
                <LogoutButton />
              </div>
            </details>
            <MobileNav />
          </div>
        </div>
        <nav className="topbar-row topbar-nav" aria-label={t("Điều hướng chính")}>
          {navigationGroups
            ? navigationGroups.map((group) => (
              <div className="nav-group" key={group.title}>
                <p className="nav-group-title">{t(group.title)}</p>
                {group.items.map((item) => <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} />)}
              </div>
            ))
            : navigationItems.map((item) => <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} />)}
        </nav>
      </header>
      <main className="content" id="main-content" tabIndex={-1}>
        {theme === "workspace" || theme === "clarity" ? <SectionNav /> : null}
        {children}
      </main>
    </div>
  );
}

// Shows the researcher's saved CV portrait; falls back to initials when there is none (404) or it fails to load.
function HeaderAvatar({ initials }: { initials: string }) {
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const refresh = () => { setFailed(false); setVersion((value) => value + 1); };
    window.addEventListener("researcher-avatar-updated", refresh);
    return () => window.removeEventListener("researcher-avatar-updated", refresh);
  }, []);

  if (failed) return <span className="avatar">{initials}</span>;
  return <span className="avatar"><img src={`${getApiBaseUrl()}/researcher-profiles/my-profile/avatar?v=${version}`} alt="" onError={() => setFailed(true)} /></span>;
}

export function BrandMark() {
  return (
    <div className="brand-mark">
      <Image src="/logo.png" alt={INSTITUTION_NAME} width={42} height={43} priority />
    </div>
  );
}
