import { useEffect, useState } from "react";

export const UI_THEME_PARAMETER_KEY = "ui_theme";
export const UI_THEME_CHANGED_EVENT = "docmans-ui-theme-changed";
export type UiThemeValue = "classic" | "institutional" | "workbench";

export const UI_THEME_OPTIONS: ReadonlyArray<{
  value: UiThemeValue;
  title: string;
  subtitle: string;
  note: string;
  highlights: string[];
  swatches: string[];
}> = [
  {
    value: "classic",
    title: "Giao diện hiện tại",
    subtitle: "Điều hướng ngang truyền thống",
    note: "Thanh điều hướng ngang phía trên, bố cục tiêu chuẩn của hệ thống.",
    highlights: ["Thanh điều hướng ngang 2 hàng", "Cỡ chữ tiêu chuẩn 15px"],
    swatches: ["#0F3F2A", "#145A37", "#D6A51E", "#F7FAF8"]
  },
  {
    value: "institutional",
    title: "Học viện Tinh lọc (Bản A)",
    subtitle: "Header thể chế + Sidebar dọc trái · Cỡ chữ lớn",
    note: "Header thể chế trên cùng kết hợp sidebar dọc bên trái có thể thu gọn, cỡ chữ nền 15.5px và tối ưu 3 màn hình Dashboard, Hồ sơ đề xuất, Chi tiết hồ sơ.",
    highlights: [
      "Header thể chế trên cùng + Sidebar dọc trái 266px thu gọn được",
      "Ưu tiên Việc cần xử lý, cảnh báo quá hạn & pipeline lọc trực tiếp",
      "Chi tiết hồ sơ có Stepper 6 bước, phân mục tab & cột phải sticky"
    ],
    swatches: ["#0E442A", "#0B3822", "#F0C64E", "#F5F7F5"]
  },
  {
    value: "workbench",
    title: "Bản A mở rộng (Workbench)",
    subtitle: "Khung Bản A + màn hành động theo vai trò",
    note: "Giữ header và sidebar của Bản A, áp bộ thiết kế Workbench cho lời mời, chấm phiếu, tờ trình, quyết định, bảng, biểu mẫu và tệp đính kèm.",
    highlights: [
      "Hàng chờ phản biện và phê duyệt dạng danh sách dòng",
      "Tờ trình có thanh bước, diễn biến dọc và hỏi xác nhận trước khi chuyển",
      "Quyết định của Giám đốc nằm ngay tab mặc định của hồ sơ"
    ],
    swatches: ["#0E442A", "#145A37", "#2563C4", "#F0C64E"]
  }
];

export function parseUiTheme(value?: string | null): UiThemeValue {
  return value === "institutional" || value === "workbench" ? value : "classic";
}

export function readDomUiTheme(): UiThemeValue {
  if (typeof document === "undefined") return "classic";
  const { theme, themeVariant } = document.documentElement.dataset;
  return parseUiTheme(theme === "institutional" && themeVariant ? themeVariant : theme);
}

export function applyDomUiTheme(value: UiThemeValue) {
  if (typeof document === "undefined") return;
  // "workbench" là biến thể của Bản A: giữ data-theme để dùng lại toàn bộ CSS và khung của Bản A.
  const { dataset } = document.documentElement;
  if (value === "classic") delete dataset.theme;
  else dataset.theme = "institutional";
  if (value === "workbench") dataset.themeVariant = "workbench";
  else delete dataset.themeVariant;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(UI_THEME_CHANGED_EVENT));
  }
}

export function useUiTheme(): UiThemeValue {
  const [theme, setTheme] = useState<UiThemeValue>("classic");

  useEffect(() => {
    const sync = () => setTheme(readDomUiTheme());
    sync();
    window.addEventListener(UI_THEME_CHANGED_EVENT, sync);
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-theme-variant"] });
    return () => {
      window.removeEventListener(UI_THEME_CHANGED_EVENT, sync);
      observer.disconnect();
    };
  }, []);

  return theme;
}
