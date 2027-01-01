import { createContext, useEffect, useMemo, useState } from "react";
import { matchCatalog } from "@/lib/catalog-language";
import english from "@/locales/en.json";
import { useInterfaceLanguage, useTranslate } from "../interface-language";

type Copy = { loading: boolean; message: (id: string) => { lang?: string; text: string } };
type Catalog = Record<string, unknown>;

function isCatalog(value: unknown): value is Catalog {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
const englishCopy: Copy = {
  loading: false, message: id => ({ lang: "en", text: english[id as keyof typeof english] ?? id }),
};
export const ChatCopy = createContext<Copy>(englishCopy);

// Only captions and text inserted into the draft use the current account preference.
// Start loading alongside chat detail and reuse the result across turns and chats.
export function useChatCopy(nativeLanguage?: string): Copy {
  const ui = useInterfaceLanguage();
  const t = useTranslate();
  const lang = useMemo(() => nativeLanguage && ui
    ? matchCatalog(nativeLanguage, Object.keys(ui.languages)) : undefined, [nativeLanguage, ui]);
  const load = lang && lang !== ui?.lang && lang !== "en" ? lang : undefined;
  const [loaded, setLoaded] = useState<{ lang: string; catalog: Catalog | null }>();

  useEffect(() => {
    if (!load || loaded?.lang === load) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 3000);
    let current = true;
    void fetch("/locales/" + load + ".json", { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .catch(() => null)
      .then(catalog => {
        window.clearTimeout(timeout);
        if (current) setLoaded({ lang: load, catalog: isCatalog(catalog) ? catalog : null });
      });
    return () => {
      current = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [load, loaded?.lang]);

  return useMemo(() => {
    if (lang === "en") return englishCopy;
    const catalog = load && loaded?.lang === load ? loaded.catalog : null;
    return {
      loading: Boolean(load && loaded?.lang !== load),
      message: (id: string) => {
        const value = catalog?.[id];
        return typeof value === "string" && value.trim()
          ? { lang, text: value } : { lang: ui?.lang, text: t(id) };
      },
    };
  }, [lang, load, loaded, ui?.lang, t]);
}
