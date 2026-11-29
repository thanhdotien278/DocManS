"use client";

import { useI18n } from "@/lib/i18n";

export function SectionCard({
  title,
  subtitle,
  action,
  children
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <section className="section-card">
      <div className="section-header">
        <div>
          <h2 className="section-title">{t(title)}</h2>
          {subtitle ? <p className="section-subtitle">{t(subtitle)}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
