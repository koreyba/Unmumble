import type { Metadata } from "next";
import { headers } from "next/headers";
import Script from "next/script";
import { interfaceLocale } from "@/lib/interface-locale";
import { socialPreviewMetadata } from "@/lib/social-preview";
import { InterfaceLanguageProvider } from "./components/interface-language";
import languageScript from "../public/interface-language.js?url&no-inline";
import installScript from "../public/install.js?url&no-inline";
import themeScript from "../public/theme-controller.js?url&no-inline";
import feedbackScript from "../public/feedback-widget.js?url&no-inline";
import darkLogo from "../public/brand/unmumble-logo-dark.png?url";
import lightLogo from "../public/brand/unmumble-logo-light.png?url";
import "./globals.css";

// Vite fingerprints these files under /assets/ in production. In development
// the same public files are served at the root, as they are for the trainer.
function scriptUrl(url: string) {
  return import.meta.env.DEV ? url.replace(/^\/public\//, "/") : url;
}

const firstPaintScripts = [languageScript, installScript, themeScript].map(scriptUrl);
// The static trainer and dev server use the public fallbacks in site-navigation.css.
const brandAssets = import.meta.env.PROD ? {
  "--site-logo-dark": `url("${darkLogo}")`,
  "--site-logo-light": `url("${lightLogo}")`,
} as React.CSSProperties : undefined;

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
        {firstPaintScripts.map(src => <link key={src} rel="preload" as="script" href={src} />)}
        <link rel="icon" href="/favicon.svg?v=9" type="image/svg+xml" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" href="/brand/apple-180.png?v=2" />
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content="#0d1116" />
        {firstPaintScripts.map(src => <Script key={src} src={src} strategy="beforeInteractive" />)}
      </head>
      <body style={brandAssets} data-load-error={catalog?.["common.pageLoadError"]} data-retry={catalog?.["chat.retry"]}>
        <InterfaceLanguageProvider lang={lang} catalog={catalog}>
          {children}
        </InterfaceLanguageProvider>
        <Script src={scriptUrl(feedbackScript)} strategy="afterInteractive" />
      </body>
    </html>
  );
}
