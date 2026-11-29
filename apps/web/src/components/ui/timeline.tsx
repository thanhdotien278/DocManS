"use client";

import { useI18n } from "@/lib/i18n";
import { StatusBadge } from "@/components/ui/status-badge";

export function Timeline({
  items
}: {
  items: Array<{ title: string; meta: string; status: string }>;
}) {
  const { t } = useI18n();
  return (
    <div className="timeline">
      {items.map((item) => (
        <div className="timeline-item" key={item.title}>
          <span className="timeline-dot" aria-hidden="true" />
          <div>
            <p className="timeline-title">{t(item.title)}</p>
            <p className="timeline-meta">{t(item.meta)}</p>
            <div style={{ marginTop: 8 }}>
              <StatusBadge status={item.status} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
