"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export function NavLink({
  href,
  label,
  icon: Icon
}: {
  href: string;
  label: string;
  icon: LucideIcon;
}) {
  const pathname = usePathname();
  const { t } = useI18n();
  const isActive = pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Link className={`nav-link ${isActive ? "is-active" : ""}`} href={href} aria-current={isActive ? "page" : undefined}>
      <Icon size={18} aria-hidden="true" />
      <span>{t(label)}</span>
    </Link>
  );
}
