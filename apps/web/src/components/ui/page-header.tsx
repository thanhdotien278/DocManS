"use client";

import { useI18n } from "@/lib/i18n";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions
}: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="page-header">
      <div>
        <p className="page-eyebrow">{t(eyebrow)}</p>
        <h1 className="page-title">{t(title)}</h1>
        {description ? <p className="page-description">{t(description)}</p> : null}
      </div>
      {actions ? <div className="header-actions">{actions}</div> : null}
    </div>
  );
}
