"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useSession } from "@/components/auth/session-provider";
import { useI18n } from "@/lib/i18n";
import { getNavigationItems } from "@/lib/navigation";

export function MobileNav() {
  const pathname = usePathname();
  const { account } = useSession();
  const { t } = useI18n();
  const menuRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const closeOutside = (event: MouseEvent) => {
      if (menuRef.current?.open && !menuRef.current.contains(event.target as Node)) {
        menuRef.current.open = false;
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && menuRef.current?.open) {
        menuRef.current.open = false;
      }
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [pathname]);

  if (!account) {
    return null;
  }

  const navigationItems = getNavigationItems(account.systemRole);

  return (
    <details className="mobile-menu" key={pathname} ref={menuRef}>
      <summary>{t("Menu")}<span className="mobile-menu-long">{t(" điều hướng")}</span></summary>
      <nav className="mobile-menu-links" aria-label={t("Điều hướng trên điện thoại")}>
        {navigationItems.map((item) => {
          const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link className={isActive ? "is-active" : ""} href={item.href} key={item.href} aria-current={isActive ? "page" : undefined}>
              {t(item.label)}
            </Link>
          );
        })}
      </nav>
    </details>
  );
}
