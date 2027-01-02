import { clientLanguage } from "../../../lib/learning-language.ts";
import {
  CONNECTED_SPEECH_MECHANISMS,
  PRACTICE_FORMATS,
  type ConnectedSpeechMechanism,
  type PracticeFormat,
} from "../../../lib/catalog/connected-speech-catalog.ts";
import type { WorkspacePhrase } from "@/lib/catalog/guest-catalog";

export type Surface = "library" | "practice";
export type PhraseStatus = "pick" | "to_learn" | "learning_now" | "learnt";
export type PracticeTabId = Exclude<PhraseStatus, "pick"> | "review";
export type Phrase = WorkspacePhrase;
export type RemovalSnapshot = Phrase & { boardEvaluatedAt?: string };
export const TOUR_WORD_ID = "tour-word";
export type PracticeSource = "catalog" | "custom";
export type PhraseSort = "recommended" | "added_desc" | "added_asc" | "alpha_asc" | "alpha_desc";

export const practiceTabs: Array<{ id: Exclude<PhraseStatus, "pick">; label: string; hint: string }> = [
  { id: "to_learn", label: "practice.toLearn", hint: "practice.laterHint" },
  { id: "learning_now", label: "practice.learning", hint: "practice.learningHint" },
  { id: "learnt", label: "practice.learned", hint: "practice.learnedHint" },
];

export const reviewTab: { id: "review"; label: string; hint: string } = {
  id: "review",
  label: "practice.review",
  hint: "practice.reviewHint",
};

export function isPracticeTab(tab: string | null): tab is PracticeTabId {
  return tab === reviewTab.id || practiceTabs.some(({ id }) => id === tab);
}

export const practiceSortOptions: Array<{ value: PhraseSort; label: string }> = [
  { value: "added_desc", label: "sort.newest" },
  { value: "added_asc", label: "sort.oldest" },
];

export const catalogSortOptions: Array<{ value: PhraseSort; label: string }> = [
  { value: "recommended", label: "sort.recommended" },
  { value: "alpha_asc", label: "sort.ascending" },
  { value: "alpha_desc", label: "sort.descending" },
];

export const practiceFormatTabs = Object.entries(PRACTICE_FORMATS) as Array<[
  PracticeFormat,
  (typeof PRACTICE_FORMATS)[PracticeFormat],
]>;

export const mechanismChoices = Object.entries(CONNECTED_SPEECH_MECHANISMS) as Array<[
  ConnectedSpeechMechanism,
  (typeof CONNECTED_SPEECH_MECHANISMS)[ConnectedSpeechMechanism],
]>;

function phraseTieBreaker(a: Phrase, b: Phrase) {
  const catalogA = a.catalog_order ?? Number.MAX_SAFE_INTEGER;
  const catalogB = b.catalog_order ?? Number.MAX_SAFE_INTEGER;
  return catalogA - catalogB || a.id.localeCompare(b.id);
}

export function comparePhrases(a: Phrase, b: Phrase, sort: PhraseSort) {
  if (sort === "recommended") {
    return (a.analysis?.rank ?? Number.MAX_SAFE_INTEGER) - (b.analysis?.rank ?? Number.MAX_SAFE_INTEGER)
      || phraseTieBreaker(a, b);
  }
  if (sort === "alpha_asc" || sort === "alpha_desc") {
    const alphabetic = a.text.localeCompare(b.text, clientLanguage(), { sensitivity: "base" });
    return (sort === "alpha_asc" ? alphabetic : -alphabetic) || phraseTieBreaker(a, b);
  }

  // Practice dates follow the latest move into this queue, even for old catalog entries.
  const aTime = Date.parse(a.updated_at || a.created_at) || 0;
  const bTime = Date.parse(b.updated_at || b.created_at) || 0;
  return (sort === "added_desc" ? bTime - aTime : aTime - bTime) || phraseTieBreaker(a, b);
}

/** Short mechanism name for chips and subtitles, e.g. "Vowel reduction & weak forms" → "Vowel reduction". */
export function shortMechanismTitle(mechanism: ConnectedSpeechMechanism) {
  return CONNECTED_SPEECH_MECHANISMS[mechanism]?.title.split("&")[0].trim() ?? "";
}

export function phraseTranslationOrIpa(phrase: Phrase): string {
  return phrase.translation || phrase.analysis?.ipa || phrase.ipa || "";
}

/** Drag cards and delete animations only have room for one detail. */
export function phraseDetail(phrase: Phrase): string {
  return phraseTranslationOrIpa(phrase) || phrase.context || "";
}

export function buildTrainerHref(phraseId: string, text: string, fromPractice = false): string {
  const params = new URLSearchParams({ phrase: text, phraseId, play: "1" });
  params.set("study", clientLanguage());
  if (fromPractice) params.set("from", "practice");
  return `/trainer?${params.toString()}`;
}
