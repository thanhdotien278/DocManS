import type { Metadata } from "next";
import { Be_Vietnam_Pro, JetBrains_Mono } from "next/font/google";
import { cookies } from "next/headers";
import { connection } from "next/server";
import "./globals.css";
import "./reports-documents.css";
import "./workbench-theme.css";
import { SessionProvider } from "@/components/auth/session-provider";
import { AppShell } from "@/components/layout/app-shell";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";
import { I18nProvider } from "@/lib/i18n";
import { LANG_COOKIE } from "@/lib/i18n-config";
import { INSTITUTION_NAME } from "@/lib/institution";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-be-vietnam-pro",
  display: "swap"
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains-mono",
  display: "swap"
});

async function readUiTheme(): Promise<"institutional" | "workbench" | undefined> {
  try {
    const apiBaseUrl = process.env.API_INTERNAL_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
    const response = await fetch(`${apiBaseUrl}/ui-theme`, { cache: "no-store", signal: AbortSignal.timeout(2000) });
    const theme = response.ok ? (await response.json()).theme : undefined;
    return theme === "institutional" || theme === "workbench" ? theme : undefined;
  } catch {
    return undefined;
  }
}

export const metadata: Metadata = {
  title: `Hệ thống quản lý NCKH, CN và đổi mới sáng tạo | ${INSTITUTION_NAME}`,
  description: `Hệ thống quản lý nghiên cứu khoa học của ${INSTITUTION_NAME}`,
  icons: {
    icon: "/logo.png",
    shortcut: "/logo.png",
    apple: "/logo.png"
  }
};

export default async function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  await connection();
  const lang = (await cookies()).get(LANG_COOKIE)?.value === "en" ? "en" : "vi";
  const theme = await readUiTheme();
  return (
    <html
      lang={lang}
      className={`${beVietnamPro.variable} ${jetbrainsMono.variable}`}
      data-theme={theme && "institutional"}
      data-theme-variant={theme === "workbench" ? theme : undefined}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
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
