"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { LANG_COOKIE, type Lang } from "@/lib/i18n-config";
import { EN_TEXT } from "@/lib/i18n-en";

type I18n = { lang: Lang; setLang: (lang: Lang) => void; t: (vi: string) => string; tf: (vi: string, vars: Record<string, string | number>) => string };

const I18nContext = createContext<I18n>({ lang: "vi", setLang: () => {}, t: (vi) => vi, tf: (vi) => vi });

// Khóa là chính câu tiếng Việt; thiếu bản dịch thì giữ nguyên tiếng Việt.
export function I18nProvider({ initialLang, children }: { initialLang: Lang; children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);

  useEffect(() => { document.documentElement.lang = lang; }, [lang]);

  const setLang = useCallback((next: Lang) => {
    document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    setLangState(next);
  }, []);

  const value = useMemo<I18n>(() => {
    // Khóa "Câu|ngữ cảnh" tách các nghĩa khác nhau của cùng một câu; thiếu bản dịch riêng thì dùng câu gốc.
    const base = (vi: string) => vi.split("|")[0];
    const t = (vi: string) => (lang === "en" ? EN_TEXT[vi] ?? EN_TEXT[base(vi)] ?? base(vi) : base(vi));
    // Chuỗi có biến: tf("Đã gửi mã tới {email}", { email }); cả khóa VI và bản EN dùng cùng {tên}.
    const tf = (vi: string, vars: Record<string, string | number>) => t(vi).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
    return { lang, setLang, t, tf };
  }, [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

/** Dịch một chuỗi tĩnh trong server component: <T>{"Đăng nhập"}</T>. */
export function T({ children }: { children: string }) {
  return <>{useI18n().t(children)}</>;
}

export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <div className="lang-switch" role="group" aria-label={t("Ngôn ngữ")}>
      {(["vi", "en"] as const).map((code) => (
        <button key={code} type="button" lang={code} aria-pressed={lang === code} className={lang === code ? "is-active" : ""} onClick={() => setLang(code)}>
          {code.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
