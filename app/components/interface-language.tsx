"use client";

import { useCallback, useSyncExternalStore } from "react";
import englishCatalog from "@/locales/en.json";
import { SelectInput } from "./ui/field";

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
type MessageId = keyof typeof englishCatalog;
const english = (message: string) => Object.hasOwn(englishCatalog, message)
  ? englishCatalog[message as MessageId] : message;

function translator(state: InterfaceLanguage | null) {
  return state && state.lang !== "en" ? state.t : english;
}

function useInterfaceLanguage() {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

export type Translate = (id: string, values?: Record<string, string | number>) => string;

export function useTranslate(): Translate {
  const translate = translator(useInterfaceLanguage());
  return useCallback((id, values) => {
    const text = translate(id);
    return values ? text.replace(/\{(\w+)\}/g, (token, key) => String(values[key] ?? token)) : text;
  }, [translate]);
}

export function Message({ id }: { id: MessageId }) {
  const t = useTranslate();
  return t(id);
}

export function InterfaceLanguageSettings() {
  const state = useInterfaceLanguage();
  const t = translator(state);
  return (
    <section className="settings-line" aria-labelledby="interface-language-heading">
      <div>
        <h2 id="interface-language-heading">{t("settings.interfaceLanguage")}</h2>
        <p>{t("settings.interfaceHint")}</p>
      </div>
      <div>
        <SelectInput
          aria-labelledby="interface-language-heading"
          aria-describedby="interface-language-status"
          disabled={!state}
          value={state?.preference ?? "auto"}
          onChange={event => window.unmumbleLanguage?.choose(event.target.value)}
        >
          <option value="auto">{t("settings.automatic")}{state && " · " + state.languages[state.detected]}</option>
          {Object.entries(state?.languages ?? {}).map(([code, name]) => (
            <option key={code} value={code} lang={code}>{name}</option>
          ))}
        </SelectInput>
        <output id="interface-language-status">
          {state && state.requested !== state.lang && t("settings.pending")}
        </output>
      </div>
    </section>
  );
}
