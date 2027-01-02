"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import englishCatalog from "@/locales/en.json";
import { finishHomeStartup } from "@/lib/page-recovery";
import { GlobeIcon } from "./ui/icons";
import { LanguagePicker } from "./language-picker";

type Catalog = Record<string, string>;

type InterfaceLanguage = {
  awaitingCatalog?: boolean;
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
      hydrate: (lang: string, catalog: Catalog | null, source: Catalog) => void;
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

const InitialTranslation = createContext(english);

export function InterfaceLanguageProvider({ lang, catalog, children }: Readonly<{
  lang: string;
  catalog: Catalog | null;
  children: ReactNode;
}>) {
  const translate = useMemo(() => {
    if (!catalog) return english;
    return (id: string) => Object.hasOwn(catalog, id) ? catalog[id] : english(id);
  }, [catalog]);
  useEffect(() => {
    finishHomeStartup();
    window.unmumbleLanguage?.hydrate?.(lang, catalog, englishCatalog);
  }, [lang, catalog]);
  return <InitialTranslation.Provider value={translate}>{children}</InitialTranslation.Provider>;
}

function useTranslator(state: InterfaceLanguage | null) {
  const initial = useContext(InitialTranslation);
  if (!state || state.awaitingCatalog) return initial;
  return state.lang === "en" ? english : state.t;
}

export function useInterfaceLanguage() {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

export type Translate = (id: string, values?: Record<string, string | number>) => string;

export function useTranslate(): Translate {
  const translate = useTranslator(useInterfaceLanguage());
  return useCallback((id, values) => {
    const text = translate(id);
    return values ? text.replace(/\{(\w+)\}/g, (token, key) => String(values[key] ?? token)) : text;
  }, [translate]);
}

export function Message({ id }: { id: MessageId }) {
  const t = useTranslate();
  return t(id);
}

export function InterfaceLanguageSettings({ grouped = false }: Readonly<{ grouped?: boolean }>) {
  const state = useInterfaceLanguage();
  const t = useTranslator(state);
  // Changing the language here does not navigate or request new page metadata.
  useEffect(() => {
    document.title = `${t("nav.settings")} | Unmumble`;
  }, [t]);
  return (
    <section className="settings-line" aria-labelledby="interface-language-heading">
      <div>
        {grouped
          ? <h3 id="interface-language-heading">{t("settings.interfaceLanguage")}</h3>
          : <h2 id="interface-language-heading"><GlobeIcon />{t("settings.interfaceLanguage")}</h2>}
        <p id="interface-language-hint">{t("settings.interfaceHint")}</p>
      </div>
      <div>
        <LanguagePicker
          label={t("settings.interfaceLanguage")}
          labelledBy="interface-language-heading"
          describedBy="interface-language-hint interface-language-status"
          disabled={!state}
          value={state?.preference ?? "auto"}
          onSelect={code => window.unmumbleLanguage?.choose(code)}
          options={[
            { code: "auto", label: t("settings.automatic") + (state ? " · " + state.languages[state.detected] : "") },
            ...Object.entries(state?.languages ?? {}).map(([code, label]) => ({ code, label, lang: code })),
          ]}
        />
        <output id="interface-language-status">
          {state && state.requested !== state.lang && t("settings.pending")}
        </output>
      </div>
    </section>
  );
}
