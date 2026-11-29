"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n";

export function Breadcrumb({ items }: { items: Array<{ label: string; href?: string }> }) {
  const { t } = useI18n();
  return (
    <nav className="breadcrumb" aria-label={t("Đường dẫn điều hướng")}>
      {items.map((item, index) => (
        <span key={`${item.label}-${index}`}>
          {item.href ? <Link href={item.href}>{t(item.label)}</Link> : t(item.label)}
          {index < items.length - 1 ? " / " : ""}
        </span>
      ))}
    </nav>
  );
}
