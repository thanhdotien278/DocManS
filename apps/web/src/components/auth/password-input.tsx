"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState, type InputHTMLAttributes } from "react";
import { useI18n } from "@/lib/i18n";

/** Ô mật khẩu có nút hiện/ẩn để người dùng kiểm tra lại nội dung đã nhập. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <>
      <input {...props} className={["has-toggle", props.className].filter(Boolean).join(" ")} type={visible ? "text" : "password"} />
      <button
        aria-controls={props.id}
        aria-label={t(visible ? "Ẩn mật khẩu" : "Hiện mật khẩu")}
        aria-pressed={visible}
        className="password-toggle"
        onClick={() => setVisible((current) => !current)}
        type="button"
      >
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </>
  );
}
