"use client";

import { useSyncExternalStore } from "react";
import { SelectInput } from "./ui";

type InterfaceLanguage = {
  preference: string;
  detected: string;
  requested: string;
  lang: string;
  languages: Record<string, string>;
  t: (message: string) => string;
};

declare global {
  interface Window {
    unmumbleLanguage?: {
      readonly state: InterfaceLanguage;
      choose: (value: string) => void;
    };
  }
}

function subscribe(update: () => void) {
  window.addEventListener("unmumble-language", update);
  return () => window.removeEventListener("unmumble-language", update);
}

const snapshot = () => window.unmumbleLanguage?.state ?? null;
const serverSnapshot = () => null;
const english = (message: string) => message;

function useInterfaceLanguage() {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

export function useTranslate() {
  return useInterfaceLanguage()?.t ?? english;
}

export function Message({ children }: { children: string }) {
  const t = useTranslate();
  return t(children);
}

export function InterfaceLanguageSettings() {
  const state = useInterfaceLanguage();
  const t = state?.t ?? english;
  return (
    <section className="settings-line" aria-labelledby="interface-language-heading">
      <div>
        <h2 id="interface-language-heading">{t("Interface language")}</h2>
        <p>{t("Menus and controls in this browser.")}</p>
      </div>
      <div>
        <SelectInput
          aria-labelledby="interface-language-heading"
          aria-describedby="interface-language-status"
          disabled={!state}
          value={state?.preference ?? "auto"}
          onChange={event => window.unmumbleLanguage?.choose(event.target.value)}
        >
          <option value="auto">{t("Automatic")}{state && " · " + state.languages[state.detected]}</option>
          {Object.entries(state?.languages ?? {}).map(([code, name]) => (
            <option key={code} value={code} lang={code}>{name}</option>
          ))}
        </SelectInput>
        <p id="interface-language-status" role="status">
          {state && state.requested !== state.lang && t("English is shown until this translation is available.")}
        </p>
      </div>
    </section>
  );
}
