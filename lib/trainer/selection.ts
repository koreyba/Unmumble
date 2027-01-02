import { clientLanguage, studyFetch } from "../learning-language.ts";

const headers = { "Content-Type": "application/json; charset=utf-8" };

export async function savePhrase(text: string, context: string, translation = "") {
  const response = await studyFetch("/api/phrases", {
    method: "POST", headers, body: JSON.stringify({ text, context, translation }),
  });
  const data = await response.json().catch(() => null) as {
    id?: string; status?: string; created?: boolean; translationPending?: boolean; error?: string;
  } | null;
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
  return data;
}

/** One bounded, in-memory cache per page. The selection owns the abort signal. */
export function createTranslationLookup() {
  const cache = new Map<string, string>();
  // In German e.g. "Morgen" and "morgen" need not have the same meaning.
  const keyFor = (text: string, context: string) => (clientLanguage() === "en" ? text.toLowerCase() : text) + "\u0000" + context;

  async function translate(text: string, context: string, signal: AbortSignal) {
    const key = keyFor(text, context);
    if (cache.has(key)) return cache.get(key);
    const response = await studyFetch("/api/translate", {
      method: "POST", headers, body: JSON.stringify({ text, context }), signal,
    });
    const data = await response.json().catch(() => null) as { translation?: string; error?: string } | null;
    if (signal.aborted) return;
    if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
    if (!data?.translation) throw new Error("DeepL returned an empty translation.");
    cache.set(key, data.translation);
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
    return data.translation;
  }

  return { translate, cached: (text: string, context: string) => cache.get(keyFor(text, context)) };
}
