"use client";

import type { ReactNode } from "react";
import { GERMAN_HOME_SAMPLES } from "@/lib/catalog/german";
import type { LearningLanguage } from "@/lib/learning-language";
import type english from "@/locales/en.json";
import { useBrowserLearningCode, useLearningCode } from "./learning-language";
import { useTranslate } from "./interface-language";
import { ButtonLink, ChevronRightIcon, ChromeIcon, PlayIcon } from "./ui";
import { listenHref } from "./focus-view";
import { HomeApps } from "./home-apps";
import { Listener } from "./listener";
import { SiteNavigation } from "./site-navigation";

type Sample = { phrase: string; prompt: keyof typeof english };
const samples = {
  en: [
    { phrase: "did you", prompt: "home.blend" },
    { phrase: "tell him", prompt: "home.elision" },
    { phrase: "I was gonna say", prompt: "home.reduction" },
  ],
  de: GERMAN_HOME_SAMPLES,
} satisfies Record<LearningLanguage, readonly Sample[]>;

export function EnglishHomeContent({ children }: Readonly<{ children: ReactNode }>) {
  return useLearningCode() === "en" ? children : null;
}

export function HomeFocus({ children }: Readonly<{ children?: ReactNode }>) {
  const t = useTranslate();
  const selected = useBrowserLearningCode();
  const study = selected ?? "en";
  return (
    <>
      <SiteNavigation active="home" focus />
      <main className="home-focus">
        <section className="home-opening" aria-labelledby="home-headline">
          <div className="home-copy">
            <h1 id="home-headline">{t("home.headline")}<br />{t("home.learn")} <span>{t("home.hear")}</span></h1>
            <p>{t(study === "en" ? "home.intro" : "home.courseIntro")}</p>
            <div className="home-actions">
              <ButtonLink native href="/library" variant="primary">
                <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
                  <path d="M3 5.5A1.5 1.5 0 0 1 4.5 4H11v16H4.5A1.5 1.5 0 0 1 3 18.5zM21 5.5A1.5 1.5 0 0 0 19.5 4H13v16h6.5a1.5 1.5 0 0 0 1.5-1.5z" />
                </svg>
                {t("home.browse")}
              </ButtonLink>
              <ButtonLink native href="/ai" className="home-mcp" aria-label={t("home.mcp")}>
                <span aria-hidden="true" className="home-mcp-logo" />
                <span>{t("home.mcp")}</span>
              </ButtonLink>
              <EnglishHomeContent>
                <ButtonLink native href="/extension" className="home-extension-cta">
                  <ChromeIcon size={19} />
                  <span>{t("home.chrome")}</span>
                </ButtonLink>
              </EnglishHomeContent>
              {!import.meta.env.MOBILE_CHANNEL && <HomeApps />}
            </div>
          </div>
          <Listener />
        </section>

        <section className="home-phrases" aria-labelledby="home-try">
          <div>
            <h2 id="home-try">{t("home.try")}</h2>
            <p>{t("home.pick")}</p>
          </div>
          <div aria-busy={!selected}>
            {samples[study].map(({ phrase, prompt }) => (
              <ButtonLink native key={phrase} className="home-example" href={listenHref(phrase, study)} variant="ghost">
                <span><PlayIcon size={21} /></span>
                <span><strong lang={study}>{phrase}</strong><small>{t(prompt)}</small></span>
                <ChevronRightIcon size={18} />
              </ButtonLink>
            ))}
          </div>
        </section>
        {children}
      </main>
    </>
  );
}
