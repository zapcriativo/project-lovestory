import type { Metadata, Viewport } from "next";
import { Fraunces, Inter } from "next/font/google";
import { ServiceWorkerRegister } from "@/components/service-worker-register";
import { I18nProvider } from "@/lib/i18n/client";
import { getLocale, getMessages, getT } from "@/lib/i18n/server";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  style: ["normal", "italic"],
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: { default: "Entrelinhas", template: "%s · Entrelinhas" },
    description: t("meta.description"),
    applicationName: "Entrelinhas",
    appleWebApp: { capable: true, title: "Entrelinhas", statusBarStyle: "black-translucent" },
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  themeColor: "#1a0f16",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// O idioma vem do cookie/Accept-Language (lib/i18n/server.ts): ler isso torna toda rota dinâmica, o que já valia
// para as telas logadas. O <html lang> e o provider dos client components seguem o mesmo idioma.
export default async function RootLayout({ children }: LayoutProps<"/">) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  return (
    <html lang={locale} className={`${inter.variable} ${fraunces.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <I18nProvider locale={locale} messages={messages}>
          {children}
        </I18nProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
