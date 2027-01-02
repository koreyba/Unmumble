import type { LearningLanguage } from "../learning-language.ts";

export const VOCABULARY_LIMITS = Object.freeze({
  entryTextCharacters: 240,
  meaningCharacters: 1_000,
  contextCharacters: 1_000,
  readEntries: 20,
  meaningList: 50,
  providerMeanings: 6,
  repositoryPersonalMeanings: 7,
});

/**
 * FSRS keeps scheduling a card forever, only with longer gaps. Once the next
 * gap reaches this many days, the word counts as learned.
 */
export const LEARNED_INTERVAL_DAYS = 90;

export const VOCABULARY_LEGACY_MEANING_ID = "legacy";
export const VOCABULARY_SCOPED_LEGACY_MEANING_PREFIX = "legacy:";

export function scopedLegacyMeaningId(phraseId: string) {
  return `${VOCABULARY_SCOPED_LEGACY_MEANING_PREFIX}${phraseId}`;
}

export function readScopedLegacyMeaningId(value: string) {
  if (!value.startsWith(VOCABULARY_SCOPED_LEGACY_MEANING_PREFIX)) return null;
  const phraseId = value.slice(VOCABULARY_SCOPED_LEGACY_MEANING_PREFIX.length);
  return phraseId && [...phraseId].length <= 120 ? phraseId : null;
}

export type VocabularyStatus = "to_learn" | "learning_now" | "learnt" | "learned";

export const VOCABULARY_CATEGORIES = ["to_learn", "learning", "learned"] as const;
export const VOCABULARY_STATE_DESTINATIONS = [
  ...VOCABULARY_CATEGORIES,
  "removed",
] as const;

export type VocabularyCategory = (typeof VOCABULARY_CATEGORIES)[number];
export type VocabularyCategoryFilter = VocabularyCategory | "all";
export type VocabularyStateDestination = (typeof VOCABULARY_STATE_DESTINATIONS)[number];

export function isVocabularyCategoryFilter(
  value: unknown,
): value is VocabularyCategoryFilter {
  return value === "all"
    || (typeof value === "string"
      && (VOCABULARY_CATEGORIES as readonly string[]).includes(value));
}

export function isVocabularyStateDestination(
  value: unknown,
): value is VocabularyStateDestination {
  return typeof value === "string"
    && (VOCABULARY_STATE_DESTINATIONS as readonly string[]).includes(value);
}

export function vocabularyCategoryFromStatus(
  status: VocabularyStatus,
): VocabularyCategory {
  if (status === "learning_now") return "learning";
  if (status === "learnt" || status === "learned") return "learned";
  return "to_learn";
}

export function vocabularyStatusForCategory(
  category: VocabularyCategory,
): Exclude<VocabularyStatus, "learned"> {
  if (category === "learning") return "learning_now";
  if (category === "learned") return "learnt";
  return "to_learn";
}

export type VocabularyMeaning = {
  id: string | null;
  source: "legacy" | "personal";
  translation: string;
  context: string;
};

export type VocabularyMeaningList = {
  phraseId: string;
  text: string;
  meanings: VocabularyMeaning[];
  meaningCount: number;
  meaningsTruncated: boolean;
};

export type VocabularyEntry = {
  phraseId: string;
  text: string;
  status: VocabularyStatus;
  sourceType: "preset" | "custom";
  addedAt: string;
  updatedAt: string;
  meanings: VocabularyMeaning[];
  meaningCount: number;
};

export type VocabularyPageCursor = Pick<VocabularyEntry, "phraseId" | "addedAt"> & { updatedAt?: string };

const VOCABULARY_SQLITE_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.\d{1,9})?$/u;
const VOCABULARY_ISO_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d{1,9})?Z$/u;

export function isVocabularyStoredTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = VOCABULARY_SQLITE_TIMESTAMP.exec(value)
    || VOCABULARY_ISO_TIMESTAMP.exec(value);
  if (!match) return false;
  const parsed = Date.parse(`${match[1]}T${match[2]}Z`);
  return Number.isFinite(parsed)
    && new Date(parsed).toISOString().slice(0, 19) === `${match[1]}T${match[2]}`;
}

export type VocabularyPage = {
  entries: VocabularyEntry[];
  hasMore: boolean;
  nextCursor: VocabularyPageCursor | null;
};

export function normalizeVocabularyMeaning(value: unknown): string {
  return typeof value === "string"
    ? value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase()
    : "";
}

// Match the indexed virtual phrases.text_key in migration 0049. Preserve
// existing English ASCII semantics and distinguish German ß from ss.
export function normalizeVocabularyTarget(value: unknown, language: LearningLanguage = "en"): string {
  if (typeof value !== "string") return "";
  const uppercase = language === "de" ? /[A-ZÄÖÜẞ]/gu : /[A-Z]/gu;
  return value.normalize("NFC").trim().replace(/\s+/gu, " ")
    .replace(uppercase, character => character.toLowerCase());
}
