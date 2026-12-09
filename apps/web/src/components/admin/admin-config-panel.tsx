"use client";

import { useEffect, useState } from "react";
import { Check, Save } from "lucide-react";
import { loadAdminConfig, updateSystemParameter, type SystemParameter } from "@/lib/admin-api";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";

const UI_THEME_KEY = "ui_theme";
const UI_THEMES = [
  { value: "classic", title: "Giao diện hiện tại", note: "Thanh điều hướng ngang phía trên." },
  { value: "workspace", title: "Không gian làm việc", note: "Menu bên trái theo nhóm việc của từng vai trò, trang đầu là việc cần xử lý, trang chi tiết có mục lục các phần." },
  { value: "guided", title: "Theo nhóm công việc", note: "Menu bên trái gom theo nhóm việc của từng vai trò, hiện rõ vai trò đang đăng nhập, chữ và nút lớn hơn." },
  { value: "academy", title: "Học viện", note: "Khung điều hướng xanh đậm liền khối với menu theo nhóm việc, điểm nhấn vàng tiết chế, tiêu đề và bảng theo kiểu văn bản chính thống." },
  { value: "clarity", title: "Chính quy — Trực quan", note: "Đầu trang trắng gọn một hàng, menu trái xanh nhạt phân nhóm đủ 11 vai trò, ưu tiên việc cần xử lý, bảng biểu sắc nét và dễ chạm trên di động." }
] as const;

type UiThemeValue = (typeof UI_THEMES)[number]["value"];

function applyDomTheme(value: string) {
  if (value !== "classic") document.documentElement.dataset.theme = value;
  else delete document.documentElement.dataset.theme;
}

export function AdminConfigPanel() {
  const { t, tf } = useI18n();
  const [parameters, setParameters] = useState<SystemParameter[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedTheme, setSelectedTheme] = useState<UiThemeValue | null>(null);

  async function refresh() {
    setState("loading");
    try {
      const data = await loadAdminConfig();
      setParameters(data.parameters);
      setState("ready");
    } catch {
      setState("error");
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function saveParameter(parameter: Pick<SystemParameter, "key" | "label">, value: string, success: string) {
    setMessage("");
    setFormError("");
    setIsSubmitting(true);
    try {
      await updateSystemParameter({ key: parameter.key, label: parameter.label, value });
      setMessage(success);
      // Áp dụng ngay cho phiên này; người dùng khác nhận theme khi tải lại trang.
      if (parameter.key === UI_THEME_KEY) {
        applyDomTheme(value);
        setSelectedTheme(null);
      }
      await refresh();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể cập nhật tham số."));
    } finally {
      setIsSubmitting(false);
    }
  }

  const savedTheme = parameters.find((parameter) => parameter.key === UI_THEME_KEY)?.value;
  const uiTheme: UiThemeValue = UI_THEMES.find((theme) => theme.value === savedTheme)?.value ?? "classic";
  const activeSelection = selectedTheme ?? uiTheme;
  const hasThemePreview = state === "ready" && activeSelection !== uiTheme;
  const listedParameters = parameters.filter((parameter) => parameter.key !== UI_THEME_KEY);

  useEffect(() => {
    if (state !== "ready") return;
    applyDomTheme(activeSelection);
    return () => {
      applyDomTheme(uiTheme);
    };
  }, [activeSelection, state, uiTheme]);

  return (
    <div>
      {message ? <p className="state-message success" role="status">{message}</p> : null}
      {formError ? <p className="form-error" role="alert">{formError}</p> : null}
      {isSubmitting ? <p className="state-message" role="status">{t("Đang lưu...")}</p> : null}
      {state === "ready" ? (
        <SectionCard title={t("Giao diện hệ thống")} subtitle={t("Áp dụng cho toàn bộ hệ thống. Chọn một phương án để xem trước trực tiếp rồi bấm Áp dụng giao diện để lưu.")}>
          <fieldset className="choice-group" disabled={isSubmitting}>
            <legend>{t("Chọn giao diện")}</legend>
            <div className="choice-grid theme-choice-grid">
              {UI_THEMES.map((theme) => {
                const isSaved = uiTheme === theme.value;
                const isSelected = activeSelection === theme.value;
                return (
                  <label className="choice-card theme-choice-card" key={theme.value}>
                    <input
                      checked={isSelected}
                      name="ui-theme"
                      onChange={() => {
                        setMessage("");
                        setFormError("");
                        setSelectedTheme(theme.value);
                      }}
                      type="radio"
                      value={theme.value}
                    />
                    <span className="theme-choice-body">
                      <span className="theme-preview" data-preview={theme.value} aria-hidden="true">
                        <span className="theme-preview-top" />
                        <span className="theme-preview-frame">
                          <span className="theme-preview-side" />
                          <span className="theme-preview-main">
                            <span className="theme-preview-line" />
                            <span className="theme-preview-line short" />
                          </span>
                        </span>
                      </span>
                      <strong>
                        {t(theme.title)}
                        {isSaved ? t(" (đang dùng)") : ""}
                      </strong>
                      <small>{t(theme.note)}</small>
                    </span>
                  </label>
                );
              })}
            </div>
            {hasThemePreview ? (
              <div className="theme-preview-bar" role="status">
                <span>
                  {tf("Đang xem trước \"{title}\". Thay đổi chưa được lưu cho người dùng khác.", {
                    title: t(UI_THEMES.find((theme) => theme.value === activeSelection)?.title ?? activeSelection)
                  })}
                </span>
                <div className="row-actions">
                  <button
                    className="button"
                    disabled={isSubmitting}
                    onClick={() => setSelectedTheme(null)}
                    type="button"
                  >
                    {t("Hủy xem trước")}
                  </button>
                  <button
                    className="button primary"
                    disabled={isSubmitting}
                    onClick={() =>
                      void saveParameter(
                        { key: UI_THEME_KEY, label: "Giao diện hệ thống" },
                        activeSelection,
                        tf("Đã chuyển sang giao diện \"{title}\".", {
                          title: t(UI_THEMES.find((theme) => theme.value === activeSelection)?.title ?? activeSelection)
                        })
                      )
                    }
                    type="button"
                  >
                    <Check size={16} aria-hidden="true" />
                    {t("Áp dụng giao diện")}
                  </button>
                </div>
              </div>
            ) : null}
          </fieldset>
        </SectionCard>
      ) : null}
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
