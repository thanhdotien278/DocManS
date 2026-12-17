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

export default async function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  await connection();
  const lang = (await cookies()).get(LANG_COOKIE)?.value === "en" ? "en" : "vi";
  return (
    <html lang={lang} data-scroll-behavior="smooth" suppressHydrationWarning>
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
