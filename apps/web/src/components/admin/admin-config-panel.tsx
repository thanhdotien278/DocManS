"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Save } from "lucide-react";
import { loadAdminConfig, updateSystemParameter, type SystemParameter } from "@/lib/admin-api";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import {
  applyDomUiTheme,
  parseUiTheme,
  readDomUiTheme,
  UI_THEME_OPTIONS,
  UI_THEME_PARAMETER_KEY,
  type UiThemeValue
} from "@/lib/ui-theme";

const UI_THEME_KEY = UI_THEME_PARAMETER_KEY;

export function AdminConfigPanel() {
  const { t, tf } = useI18n();
  const [parameters, setParameters] = useState<SystemParameter[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [previewTheme, setPreviewTheme] = useState<UiThemeValue | null>(null);
  const [initialDomTheme, setInitialDomTheme] = useState<UiThemeValue>("classic");
  const savedThemeRef = useRef<UiThemeValue>("classic");
  const previewThemeRef = useRef<UiThemeValue | null>(null);

  async function refresh() {
    setState("loading");
    try {
      const data = await loadAdminConfig();
      setParameters(data.parameters);
      const nextSaved = parseUiTheme(data.parameters.find((p) => p.key === UI_THEME_KEY)?.value);
      savedThemeRef.current = nextSaved;
      setState("ready");
    } catch {
      setState("error");
    }
  }

  useEffect(() => {
    const dom = readDomUiTheme();
    setInitialDomTheme(dom);
    savedThemeRef.current = dom;
    void refresh();
    return () => {
      if (previewThemeRef.current !== null && previewThemeRef.current !== savedThemeRef.current) {
        applyDomUiTheme(savedThemeRef.current);
      }
    };
  }, []);

  async function saveParameter(parameter: Pick<SystemParameter, "key" | "label">, value: string, success: string) {
    setMessage("");
    setFormError("");
    setIsSubmitting(true);
    try {
      await updateSystemParameter({ key: parameter.key, label: parameter.label, value });
      if (parameter.key === UI_THEME_KEY) {
        const applied = parseUiTheme(value);
        savedThemeRef.current = applied;
        previewThemeRef.current = null;
        setPreviewTheme(null);
        applyDomUiTheme(applied);
      }
      setMessage(success);
      await refresh();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể cập nhật tham số."));
    } finally {
      setIsSubmitting(false);
    }
  }

  const savedTheme = state === "ready"
    ? parseUiTheme(parameters.find((parameter) => parameter.key === UI_THEME_KEY)?.value)
    : initialDomTheme;
  const activeTheme = previewTheme ?? savedTheme;
  const isPreviewing = previewTheme !== null && previewTheme !== savedTheme;
  const listedParameters = parameters.filter((parameter) => parameter.key !== UI_THEME_KEY);

  function handleSelectPreview(value: UiThemeValue) {
    const nextPreview = value === savedTheme ? null : value;
    previewThemeRef.current = nextPreview;
    setPreviewTheme(nextPreview);
    applyDomUiTheme(value);
  }

  function handleCancelPreview() {
    previewThemeRef.current = null;
    setPreviewTheme(null);
    applyDomUiTheme(savedTheme);
  }

  return (
    <div className="grid">
      {message ? <p className="state-message success" role="status">{message}</p> : null}
      {formError ? <p className="form-error" role="alert">{formError}</p> : null}
      {isSubmitting ? <p className="state-message" role="status">{t("Đang lưu...")}</p> : null}

      <SectionCard
        title={t("Giao diện hệ thống")}
        subtitle={t("Chọn giao diện mặc định cho toàn hệ thống; có thể xem trước trực tiếp trước khi áp dụng")}
      >
        <div className="theme-grid" role="radiogroup" aria-label={t("Chọn giao diện hệ thống")}>
          {UI_THEME_OPTIONS.map((option) => {
            const isSelected = activeTheme === option.value;
            const isSaved = savedTheme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                className={`theme-option${isSelected ? " is-selected" : ""}`}
                disabled={isSubmitting}
                onClick={() => handleSelectPreview(option.value)}
              >
                <div className="theme-swatch">
                  <div className="theme-dots" aria-hidden="true">
                    {option.swatches.map((hex) => (
                      <span className="theme-dot" key={hex} style={{ background: hex }} />
                    ))}
                  </div>
                  <span className={`theme-badge${isSaved ? " is-saved" : isSelected ? " is-preview" : ""}`}>
                    {isSaved ? (
                      <>
                        <Check size={13} aria-hidden="true" />
                        {t("Đang áp dụng")}
                      </>
                    ) : isSelected ? (
                      t("Đang xem trước")
                    ) : (
                      t("Chọn để xem trước")
                    )}
                  </span>
                </div>
                <div className="theme-option-body">
                  <strong className="theme-option-title">{t(option.title)}</strong>
                  <span className="theme-option-sub">{t(option.subtitle)}</span>
                  <p className="theme-option-note">{t(option.note)}</p>
                  <ul className="theme-option-highlights">
                    {option.highlights.map((item) => (
                      <li key={item}>{t(item)}</li>
                    ))}
                  </ul>
                </div>
              </button>
            );
          })}
        </div>

        {isPreviewing ? (
          <div className="theme-actions" role="status">
            <span className="record-meta">
              {tf("Đang xem trước giao diện \"{name}\". Thay đổi chưa được lưu cho người dùng khác.", {
                name: t(UI_THEME_OPTIONS.find((item) => item.value === previewTheme)?.title ?? "")
              })}
            </span>
            <div className="button-row">
              <button className="button" type="button" disabled={isSubmitting} onClick={handleCancelPreview}>
                {t("Hủy xem trước")}
              </button>
              <button
                className="button primary"
                type="button"
                disabled={isSubmitting}
                onClick={() =>
                  void saveParameter(
                    { key: UI_THEME_KEY, label: "Giao diện hệ thống" },
                    previewTheme,
                    tf("Đã áp dụng giao diện \"{name}\".", {
                      name: t(UI_THEME_OPTIONS.find((item) => item.value === previewTheme)?.title ?? "")
                    })
                  )
                }
              >
                <Check size={15} aria-hidden="true" />
                {t("Áp dụng giao diện")}
              </button>
            </div>
          </div>
        ) : null}
      </SectionCard>

      <SectionCard title={t("Tham số hệ thống")} subtitle={t("Các tham số nền dùng cho vận hành hệ thống")}>
        {state === "loading" ? <p className="state-message">{t("Đang tải cấu hình...")}</p> : null}
        {state === "error" ? <p className="state-message error">{t("Không thể tải cấu hình hệ thống.")}</p> : null}
        {state === "ready" && listedParameters.length === 0 ? (
          <EmptyState title={t("Chưa có tham số")} message={t("Thêm tham số nền để điều chỉnh vận hành hệ thống.")} />
        ) : null}
        {state === "ready" && listedParameters.length > 0 ? (
          <div className="settings-list">
            {listedParameters.map((parameter) => (
              <article className="setting-row" key={parameter.id}>
                <div>
                  <span className="record-title">{parameter.label}</span>
                  <span className="record-meta">{parameter.key}</span>
                </div>
                {parameter.value === "true" || parameter.value === "false" ? (
                  <button
                    aria-checked={parameter.value === "true"}
                    aria-label={parameter.label}
                    className="toggle-switch"
                    disabled={isSubmitting}
                    onClick={() => void saveParameter(parameter, parameter.value === "true" ? "false" : "true", tf(parameter.value === "true" ? "Đã tắt \"{label}\"." : "Đã bật \"{label}\".", { label: parameter.label }))}
                    role="switch"
                    type="button"
                  >
                    <span className="toggle-switch-label">{parameter.value === "true" ? t("Bật") : t("Tắt")}</span>
                    <span className="toggle-switch-track" aria-hidden="true" />
                  </button>
                ) : (
                  <form
                    className="setting-inline-form"
                    key={`${parameter.key}:${parameter.value}`}
                    onSubmit={(event) => {
                      event.preventDefault();
                      const value = String(new FormData(event.currentTarget).get("value") ?? "").trim();
                      if (!value) return setFormError(t("Giá trị không được để trống."));
                      void saveParameter(parameter, value, tf("Đã cập nhật \"{label}\".", { label: parameter.label }));
                    }}
                  >
                    <input aria-label={parameter.label} defaultValue={parameter.value} inputMode={/^\d+$/.test(parameter.value) ? "numeric" : undefined} name="value" />
                    <button className="button" disabled={isSubmitting} type="submit">
                      <Save size={14} aria-hidden="true" />
                      {t("Lưu")}
                    </button>
                  </form>
                )}
              </article>
            ))}
          </div>
        ) : null}
      </SectionCard>
    </div>
  );
}
