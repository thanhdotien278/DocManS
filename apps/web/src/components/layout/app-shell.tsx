"use client";

import Image from "next/image";
import Link from "next/link";
import { ChevronDown, Menu } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LogoutButton } from "@/components/auth/logout-button";
import { INSTITUTION_NAME } from "@/lib/institution";
import { useSession } from "@/components/auth/session-provider";
import { LanguageSwitch, useI18n } from "@/lib/i18n";
import { MobileNav } from "@/components/layout/mobile-nav";
import { NavLink } from "@/components/layout/nav-link";
import { NotificationBell } from "@/components/layout/notification-bell";
import { getInstitutionalNavigation, getNavigationItems } from "@/lib/navigation";
import { getApiBaseUrl, PUBLIC_ROUTES } from "@/lib/session";
import { useUiTheme } from "@/lib/ui-theme";

const SIDEBAR_STORAGE_KEY = "docmans.sidebar.collapsed";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { account, isLoading } = useSession();
  const { t } = useI18n();
  const uiTheme = useUiTheme();
  const isInstitutional = uiTheme === "institutional";
  const userMenuRef = useRef<HTMLDetailsElement>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  useEffect(() => {
    try {
      setSidebarCollapsed(window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1");
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    setMobileSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    const closeOutside = (event: MouseEvent) => {
      if (userMenuRef.current?.open && !userMenuRef.current.contains(event.target as Node)) {
        userMenuRef.current.open = false;
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (userMenuRef.current?.open) userMenuRef.current.open = false;
        setMobileSidebarOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  function handleToggleSidebar() {
    if (typeof window !== "undefined" && window.innerWidth <= 980) {
      setMobileSidebarOpen((open) => !open);
      return;
    }
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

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
  const institutionalGroups = isInstitutional ? getInstitutionalNavigation(account.systemRole) : [];
  const hasMyProfile = navigationItems.some((item) => item.href === "/my-profile");

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">{t("Đến nội dung chính")}</a>
      <header className="topbar">
        <div className="topbar-row topbar-row-main">
          <div className="topbar-brand-group">
            {isInstitutional ? (
              <button
                className="sidebar-toggle"
                type="button"
                aria-label={t("Thu gọn hoặc mở rộng menu trái")}
                aria-expanded={!sidebarCollapsed}
                onClick={handleToggleSidebar}
              >
                <Menu size={20} aria-hidden="true" />
              </button>
            ) : null}
            <Link className="topbar-brand" href={account.systemRole === "STUDENT_USER" ? "/student-research" : "/dashboard"} aria-label={t("Hệ thống quản lý nghiên cứu khoa học")}>
              <BrandMark />
              <div>
                <strong>{t("HỆ THỐNG QUẢN LÝ NGHIÊN CỨU KHOA HỌC, CÔNG NGHỆ VÀ ĐỔI MỚI SÁNG TẠO")}</strong>
                <span>{INSTITUTION_NAME}</span>
              </div>
            </Link>
          </div>
          <div className="topbar-actions">
            <LanguageSwitch />
            <NotificationBell />
            <details className="user-menu" ref={userMenuRef}>
              <summary className="user-chip" aria-label={t("Người dùng hiện tại")}>
                {account.researcherProfileId ? <HeaderAvatar initials={account.initials} /> : <span className="avatar">{account.initials}</span>}
                <div>
                  <span className="user-name">{account.name}</span>
                  <span className="user-role">{account.unit}</span>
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
                {hasMyProfile ? <Link className="button" href="/my-profile">{t("Lý lịch khoa học")}</Link> : null}
                <a className="button" href="/change-password">{t("Đổi mật khẩu")}</a>
                <LogoutButton />
              </div>
            </details>
            <MobileNav />
          </div>
        </div>
        {!isInstitutional ? (
          <nav className="topbar-row topbar-nav" aria-label={t("Điều hướng chính")}>
            {navigationItems.map((item) => <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} />)}
          </nav>
        ) : null}
      </header>
      <div
        className={
          isInstitutional
            ? `inst-app-body${sidebarCollapsed ? " is-collapsed" : ""}${mobileSidebarOpen ? " is-mobile-open" : ""}`
            : "classic-app-body"
        }
      >
        {isInstitutional && mobileSidebarOpen ? (
          <div className="inst-sidebar-backdrop" aria-hidden="true" onClick={() => setMobileSidebarOpen(false)} />
        ) : null}
        {isInstitutional ? (
          <aside className="inst-sidebar" aria-label={t("Điều hướng chính")}>
            {institutionalGroups.map((group) => (
              <div className="inst-nav-group" key={group.id}>
                <p className="inst-nav-group-label">{t(group.label)}</p>
                <div className="inst-nav-list">
                  {group.items.map((item) => (
                    <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} />
                  ))}
                </div>
              </div>
            ))}
          </aside>
        ) : null}
        <main className="content" id="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>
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

function BrandMark() {
  return (
    <div className="brand-mark">
      <Image src="/logo.png" alt={INSTITUTION_NAME} width={42} height={43} priority />
    </div>
  );
}
