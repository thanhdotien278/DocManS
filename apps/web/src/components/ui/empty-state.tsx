"use client";

import { useI18n } from "@/lib/i18n";

export function EmptyState({ title, message }: { title: string; message: string }) {
  const { t } = useI18n();
  return (
    <div className="empty-state" role="status">
      <div>
        <h3>{t(title)}</h3>
        <p>{t(message)}</p>
      </div>
    </div>
  );
}
