"use client";

import { useTranslate } from "@/app/components/interface-language";
import { useEffect, useState } from "react";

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
    <section className="settings-line" aria-labelledby="appearance-heading">
      <div>
        <h2 id="appearance-heading">{t("Appearance")}</h2>
        <p>{t("Choose a theme for this browser.")}</p>
      </div>
      <div className="theme-choices" role="group" aria-labelledby="appearance-heading">
        {themes.map(theme => (
          <button type="button" aria-pressed={selected === theme} data-theme-choice={theme} key={theme}>
            <span className="theme-sample" aria-hidden="true">
              <svg width="100%" height="100%" viewBox="0 0 96 52" fill="none">
                <circle cx="23" cy="26" r="11" fill="#ef4936" />
                <path d="M21 21.5v9l7-4.5z" fill="#fff" />
                <path d="M42 22h39" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
                <path d="M42 32h24" stroke="currentColor" strokeOpacity=".4" strokeWidth="4" strokeLinecap="round" />
              </svg>
            </span>
            {t(theme[0].toUpperCase() + theme.slice(1))}
          </button>
        ))}
      </div>
    </section>
  );
}
