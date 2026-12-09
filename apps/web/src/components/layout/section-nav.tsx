"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";

const TITLE_SELECTOR = ".section-card > .section-header .section-title";

/**
 * Theme "Không gian làm việc": mục lục các phần của trang dài (chi tiết hồ sơ, đề tài) để đến thẳng phần cần làm.
 * Chỉ đọc tiêu đề các panel đang hiển thị nên không biết và không đổi quyền hay dữ liệu của panel.
 */
export function SectionNav() {
  const pathname = usePathname();
  const { t } = useI18n();
  const [titles, setTitles] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const main = document.getElementById("main-content");
    if (!main) return;
    const scan = () => {
      const next = [...main.querySelectorAll(TITLE_SELECTOR)].map((node) => node.textContent ?? "");
      setTitles((current) => current.join("\n") === next.join("\n") ? current : next);
    };
    scan();
    const observer = new MutationObserver(scan);
    observer.observe(main, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [pathname]);

  useEffect(() => {
    if (titles.length < 4) return;
    const updateActive = () => {
      const cards = [...document.querySelectorAll<HTMLElement>(`#main-content ${TITLE_SELECTOR}`)]
        .map((node) => node.closest<HTMLElement>(".section-card"));
      let next = 0;
      cards.forEach((card, index) => {
        if (card && card.getBoundingClientRect().top <= 160) next = index;
      });
      setActiveIndex(next);
    };
    updateActive();
    window.addEventListener("scroll", updateActive, { passive: true });
    return () => window.removeEventListener("scroll", updateActive);
  }, [titles]);

  if (titles.length < 4) return null;

  function open(index: number) {
    const card = document.querySelectorAll<HTMLElement>(`#main-content ${TITLE_SELECTOR}`)[index]?.closest<HTMLElement>(".section-card");
    if (!card) return;
    setActiveIndex(index);
    card.tabIndex = -1;
    card.scrollIntoView({ block: "start" });
    card.focus({ preventScroll: true });
  }

  return (
    <nav className="section-nav" aria-label={t("Các phần trong trang")}>
      {titles.map((title, index) => (
        <button
          type="button"
          key={`${index}-${title}`}
          className={activeIndex === index ? "is-active" : undefined}
          aria-current={activeIndex === index ? "location" : undefined}
          onClick={() => open(index)}
        >
          {title}
        </button>
      ))}
    </nav>
  );
}
