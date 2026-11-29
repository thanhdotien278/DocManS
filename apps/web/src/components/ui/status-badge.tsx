"use client";

import { useI18n } from "@/lib/i18n";
import { statusMeta } from "@/lib/status";

export function StatusBadge({ status }: { status: string }) {
  const meta = statusMeta[status] ?? statusMeta.draft;
  const Icon = meta.Icon;
  const { t } = useI18n();

  return (
    <span className={`status-badge ${meta.tone}`}>
      <Icon size={13} aria-hidden="true" />
      {t(meta.label)}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: "high" | "medium" | "low" }) {
  const { t } = useI18n();
  const labels = {
    high: "Ưu tiên cao",
    medium: "Ưu tiên vừa",
    low: "Ưu tiên thấp"
  };

  return <span className={`priority-badge ${priority}`}>{t(labels[priority])}</span>;
}
