import { languageFilter, learningLanguage } from "../learning-context.ts";
import { languages } from "../learning-language.ts";
import { normalizeVocabularyTarget } from "./contracts.ts";

export function catalogEnabled() {
  return languages[learningLanguage()].catalog;
}

export function connectedSpeechEnabled() {
  return languages[learningLanguage()].connectedSpeech;
}

export function vocabularyKey(value: string) {
  return normalizeVocabularyTarget(value, learningLanguage());
}

// Build at query time so each request keeps its own language, including any
// optimistic guards inside a write batch. No catalog means an indexed lookup
// of just this learner's custom cards, even when the English catalog is large.
export function visiblePhraseSql(
  alias: "p" | "phrases" | "candidate" = "p",
  owner: "?" | "?1" | "progress.user_id" | "state.user_id" | "current.user_id" = "?",
) {
  const personal = `${alias}.source_type = 'custom' AND ${alias}.owner_id = ${owner}`;
  const source = catalogEnabled()
    ? `(${alias}.source_type = 'preset' OR (${personal}))`
    : personal;
  return `${languageFilter(alias)} AND ${source}`;
}
