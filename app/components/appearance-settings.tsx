"use client";

import { useTranslate } from "@/app/components/interface-language";
import { useEffect, useState } from "react";
import { AppearanceIcon, Card, CheckIcon } from "./ui";

const themes = ["light", "dark", "system"] as const;

/** The same preference as the icon in the header, with an explicit OS default. */
export function AppearanceSettings() {
  const t = useTranslate();
  const [selected, setSelected] = useState("system");
  useEffect(() => {
    const sync = () => setSelected(document.documentElement.dataset.themePreference || "system");
    sync();
    window.addEventListener("unmumble-theme", sync);
    return () => window.removeEventListener("unmumble-theme", sync);
  }, []);

  return (
    <Card as="section" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading"><AppearanceIcon />{t("settings.appearance")}</h2>
      <p>{t("settings.themeHint")}</p>
      <div className="theme-choices" role="group" aria-labelledby="appearance-heading">
        {themes.map(theme => (
          <button type="button" aria-pressed={selected === theme} data-theme-choice={theme} key={theme}>
            <span className="theme-sample" aria-hidden="true">
              <svg width="100%" height="100%" viewBox="0 0 96 52" fill="none">
                <circle cx="23" cy="26" r="11" fill="#ef4936" />
                <path d="M21 21.5v9l7-4.5z" fill="#fff" />
                <path d="M43 24v4m5-9v14m5-18v22m5-16v10m5-8v6m5-12v18m5-15v12m5-8v4" stroke="currentColor" strokeWidth="2.7" strokeLinecap="round" />
              </svg>
              {selected === theme && <span className="theme-check"><CheckIcon size={13} /></span>}
            </span>
            {t(`theme.${theme}`)}
          </button>
        ))}
      </div>
    </Card>
  );
}
