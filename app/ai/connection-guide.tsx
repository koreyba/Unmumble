"use client";

import { useLearningCode } from "@/app/components/learning-language";
import { languages, type LearningLanguage } from "@/lib/learning-language";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Button, CheckIcon, PlusIcon } from "@/app/components/ui";
import { exampleFeatures, vocabularyFeatures } from "./features";

const server = "https://unmumble.online/mcp";
const exampleWord = { en: "fine", de: "Geldstrafe" } satisfies Record<LearningLanguage, string>;

// Only enable clipboard actions once the click handler is attached.
const subscribe = () => () => {};

function CopyText({ value, url = false }: { value: string; url?: boolean }) {
  const t = useTranslate();
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const text = useRef<HTMLSpanElement>(null);
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle");

  useEffect(() => {
    if (status === "idle") return;
    const timeout = setTimeout(() => setStatus("idle"), status === "copied" ? 2200 : 6000);
    return () => clearTimeout(timeout);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      if (text.current) window.getSelection()?.selectAllChildren(text.current);
      setStatus("manual");
    }
  }

  const label = t(url ? "connect.copyUrl" : "connect.copyPrompt");
  const copied = status === "copied";
  return (
    <div className={url ? "guide-url" : "guide-prompt"}>
      <span ref={text}>{value}</span>
      <Button
        disabled={!ready}
        onClick={copy}
        variant={url ? "secondary" : "primary"}
        icon={copied ? <CheckIcon /> : (
          <svg aria-hidden="true" height="18" width="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85">
            <rect x="8" y="8" width="12" height="13" rx="2.5" />
            <path d="M15.5 5.5V5A2 2 0 0 0 13.5 3h-8a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2H6" />
          </svg>
        )}
      >
        <span>{copied ? t("connect.copied") : label}</span>
      </Button>
      <span role="status" className={status === "manual" ? "guide-manual" : "sr-only"}>
        {status === "manual" && t("connect.manual")}
        {copied && t("connect.copied")}
      </span>
    </div>
  );
}

function AllFeatures({ catalog }: Readonly<{ catalog: boolean }>) {
  const t = useTranslate();
  return (
    <details>
      <summary>{t("connect.all")}</summary>
      <ul className="guide-features">
        {Object.keys({ ...vocabularyFeatures, ...exampleFeatures }).filter(id => catalog || id !== "connect.library").map(id => (
          <li key={id}><CheckIcon size={16} />{t(id)}</li>
        ))}
      </ul>
    </details>
  );
}

function Examples({ study }: Readonly<{ study: LearningLanguage }>) {
  const t = useTranslate();
  return (
    <section className="guide-examples" aria-labelledby="guide-examples">
      <h2 id="guide-examples">{t("connect.examples")}</h2>
      <ul className="guide-samples">
        <li><span><PlusIcon size={20} /></span>{t("connect.add")}</li>
        <li>
          <span>
            <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
              <path d="M4 20l5-1 12-12a2.83 2.83 0 0 0-4-4L5 15zM14 6l4 4" />
            </svg>
          </span>
          {t("connect.edit", { word: exampleWord[study] })}
        </li>
        <li>
          <span>
            <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2">
              <rect x="3" y="5" width="18" height="16" rx="3" />
              <path d="M8 3v4m8-4v4M3 10h18m-12 5 2 2 4-4" />
            </svg>
          </span>
          {t("connect.today")}
        </li>
      </ul>
      <AllFeatures catalog={languages[study].catalog} />
    </section>
  );
}

export function ConnectionGuide({ children }: { children: ReactNode }) {
  const t = useTranslate();
  const study = useLearningCode();
  const serverUrl = study === "en" ? server : server + "?study=" + study;
  return (
    <main className="connection-guide">
      <header className="guide-intro">
        <div>
          <h1>{t("connect.title")} <span>{t("connect.highlight")}</span></h1>
          <p>{t("connect.intro")}</p>
        </div>
        {children}
      </header>

      <Examples study={study} />

      <section className="guide-setup" aria-labelledby="guide-setup">
        <div>
          <h2 id="guide-setup">{t("connect.guide")}</h2>
          <p>{t("connect.send")}</p>
        </div>
        <CopyText value={t("connect.prompt", { url: serverUrl })} />
        <details>
          <summary>{t("connect.fallback")}</summary>
          <ol>
            <li>{t("connect.server")}</li>
            <li>{t("connect.auth")}</li>
          </ol>
          <CopyText value={serverUrl} url />
          <p>{t("connect.access")}</p>
        </details>
      </section>
    </main>
  );
}
