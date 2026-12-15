"use client";

import { useTranslate } from "./interface-language";
import { ButtonLink, ChevronRightIcon, PlayIcon } from "./ui";
import { listenHref } from "./focus-view";
import { InstallApp } from "./install-app";
import { Listener } from "./listener";
import { SiteNavigation } from "./site-navigation";

const samples = [
  { phrase: "did you", prompt: "Hear “d” and “y” blend into a “j” sound." },
  { phrase: "tell him", prompt: "Listen for the missing “h” in “him”." },
  { phrase: "I was gonna say", prompt: "Hear how “going to” becomes “gonna”." },
];

export function HomeFocus({ children }: { children?: React.ReactNode }) {
  const t = useTranslate();
  return (
    <>
      <SiteNavigation active="home" focus />
      <main className="home-focus">
        <section className="home-opening" aria-labelledby="home-headline">
          <div className="home-copy">
            <h1 id="home-headline">{t("You know the words.")}<br />{t("Learn to")} <span>{t("hear them.")}</span></h1>
            <p>{t("Listen to real English in short video clips. Slow down the tricky parts, check the captions and try again.")}</p>
            <div className="home-actions">
              <ButtonLink native href="/library" variant="primary">
                <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
                  <path d="M3 5.5A1.5 1.5 0 0 1 4.5 4H11v16H4.5A1.5 1.5 0 0 1 3 18.5zM21 5.5A1.5 1.5 0 0 0 19.5 4H13v16h6.5a1.5 1.5 0 0 0 1.5-1.5z" />
                </svg>
                {t("Browse Library")}
              </ButtonLink>
              <InstallApp />
            </div>
          </div>
          <Listener />
        </section>

        <section className="home-phrases" aria-labelledby="home-try">
          <div>
            <h2 id="home-try">{t("Try a phrase")}</h2>
            <p>{t("Pick one to hear it in a video.")}</p>
          </div>
          <div>
            {samples.map(({ phrase, prompt }) => (
              <ButtonLink native key={phrase} className="home-example" href={listenHref(phrase)} variant="ghost">
                <span><PlayIcon size={21} /></span>
                <span><strong lang="en">{phrase}</strong><small>{t(prompt)}</small></span>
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
