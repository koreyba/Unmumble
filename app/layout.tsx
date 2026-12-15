import type { Metadata } from "next";
import { headers } from "next/headers";
import { interfaceLocale } from "@/lib/interface-locale";
import { InterfaceLanguageProvider } from "./components/interface-language";
import Script from "next/script";
import { socialPreviewMetadata } from "@/lib/social-preview";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://unmumble.online"),
  title: "Unmumble",
  description: "Connect the sounds with the words. Listen, check, repeat, and hear real English clearly.",
  other: { "codex-preview": "development" },
  ...socialPreviewMetadata(),
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { lang, catalog } = interfaceLocale(await headers());
  return (
    <html lang={lang} suppressHydrationWarning>
      <head>
        <link rel="icon" href="/favicon.svg?v=9" type="image/svg+xml" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" href="/brand/apple-180.png?v=2" />
        <Script src="/interface-language.js" strategy="beforeInteractive" />
        <Script src="/install.js" strategy="beforeInteractive" />
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content="#0d1116" />
        <Script src="/theme-controller.js" strategy="beforeInteractive" />
      </head>
      <body>
        <InterfaceLanguageProvider lang={lang} catalog={catalog}>
          {children}
        </InterfaceLanguageProvider>
        <Script src="/feedback-widget.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}
