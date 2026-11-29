"use client";

import { useI18n } from "@/lib/i18n";

export function FilterBar({
  searchPlaceholder,
  filters
}: {
  searchPlaceholder: string;
  filters: Array<{ label: string; value: string; options: string[] }>;
}) {
  const { t } = useI18n();
  return (
    <form className="filter-bar">
      <div className="filter-field">
        <label htmlFor="keyword">{t("Từ khóa")}</label>
        <input id="keyword" placeholder={t(searchPlaceholder)} type="search" />
      </div>
      {filters.map((filter) => (
        <div className="filter-field" key={filter.label}>
          <label htmlFor={filter.value}>{t(filter.label)}</label>
          <select id={filter.value} defaultValue="">
            <option value="">{t("Tất cả")}</option>
            {filter.options.map((option) => (
              <option key={option}>{t(option)}</option>
            ))}
          </select>
        </div>
      ))}
    </form>
  );
}
