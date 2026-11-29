"use client";

import { useI18n } from "@/lib/i18n";

export function KpiCard({
  label,
  value,
  meta,
  tone = "default"
}: {
  label: string;
  value: string;
  meta: string;
  tone?: "default" | "warning" | "danger" | "info";
}) {
  const { t } = useI18n();
  return (
    <article className={`kpi-card ${tone}`}>
      <p className="kpi-label">{t(label)}</p>
      <p className="kpi-value">{value}</p>
      <p className="kpi-meta">{t(meta)}</p>
    </article>
  );
}
