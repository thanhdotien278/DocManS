import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import "./globals.css";
import "./reports-documents.css";
import { SessionProvider } from "@/components/auth/session-provider";
import { AppShell } from "@/components/layout/app-shell";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";
import { I18nProvider } from "@/lib/i18n";
import { LANG_COOKIE } from "@/lib/i18n-config";
import { INSTITUTION_NAME } from "@/lib/institution";

export const metadata: Metadata = {
  title: `Hệ thống quản lý NCKH, CN và đổi mới sáng tạo | ${INSTITUTION_NAME}`,
  description: `Hệ thống quản lý nghiên cứu khoa học của ${INSTITUTION_NAME}`,
  icons: {
    icon: "/logo.png",
    shortcut: "/logo.png",
    apple: "/logo.png"
  }
};

// Theme do QT chọn (tham số ui_theme). API lỗi hoặc giá trị lạ thì giữ theme hiện tại (không gắn data-theme).
async function readUiTheme() {
  try {
    const apiBaseUrl = process.env.API_INTERNAL_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
    const response = await fetch(`${apiBaseUrl}/ui-theme`, { cache: "no-store", signal: AbortSignal.timeout(2000) });
    const theme = response.ok ? (await response.json()).theme : undefined;
    return theme === "workspace" || theme === "guided" || theme === "academy" || theme === "clarity" ? theme : undefined;
  } catch {
    return undefined;
  }
}

export default async function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Dựng động ở mọi yêu cầu để Next.js gắn được nonce CSP (src/proxy.ts) vào script của framework.
  await connection();
  const lang = (await cookies()).get(LANG_COOKIE)?.value === "en" ? "en" : "vi";
  return (
    <html lang={lang} data-theme={await readUiTheme()} data-scroll-behavior="smooth" suppressHydrationWarning>
      <body>
        <I18nProvider initialLang={lang}>
          <SessionProvider>
            <ConfirmProvider>
              <AppShell>{children}</AppShell>
            </ConfirmProvider>
          </SessionProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
