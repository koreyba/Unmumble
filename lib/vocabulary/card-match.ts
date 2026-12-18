import { normalizeVocabularyMeaning } from "./contracts.ts";

function alternatives(value: string) {
  return new Set(normalizeVocabularyMeaning(value).split(",").map(part => part.trim()).filter(Boolean));
}

export function translationKey(value: string): string {
  // Storage keys must sort identically across locales, browsers and Workers.
  return [...alternatives(value)].sort((a, b) => a < b ? -1 : Number(a > b)).join(",");
}

// Separate stable migration and hidden-card identifiers from user text.
export function storageKey(value: string) {
  const key = translationKey(value);
  return key ? "t:" + key : "";
}

export type TranslationMatch = "saved" | "partial" | "none";

// Compare whole alternatives within one saved card. Never combine unrelated cards.
export function translationMatch(candidate: string, saved: string): TranslationMatch {
  const available = alternatives(saved);
  const requested = alternatives(candidate);
  let matches = 0;
  for (const part of requested) if (available.has(part)) matches++;
  if (!matches) return "none";
  return matches === requested.size ? "saved" : "partial";
}

export function findCard<T extends { translation: string }>(cards: readonly T[], translation: string) {
  const key = translationKey(translation);
  return cards.find(row => translationKey(row.translation) === key)
    ?? cards.find(row => translationMatch(translation, row.translation) === "saved");
}
