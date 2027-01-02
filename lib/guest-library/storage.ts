import { clientLanguage, languageKey } from "../learning-language.ts";
import { exampleFields, videoFields } from "./media-fields.ts";
import type { GuestCustomPhrase, GuestLibraryState, GuestPhraseStatus, GuestSavedExample, GuestSavedVideo } from "./model.ts";
import {
  isStatus, nowIso, object, text,
  MAX_CUSTOM_PHRASES, MAX_SAVED_EXAMPLES, MAX_SAVED_VIDEOS, MAX_STATUSES,
} from "./fields.ts";

export const GUEST_LIBRARY_STORAGE_KEY = languageKey("unmumble-guest-library-v1");
export const LEGACY_GUEST_LIBRARY_STORAGE_KEYS = clientLanguage() === "en" ? ["listen-to-learn-guest-library-v1"] : [];

export function createGuestLibrary(): GuestLibraryState {
  return {
    version: 2,
    statuses: {},
    statusUpdatedAt: {},
    catalogTranslations: {},
    customPhrases: [],
    savedExamples: [],
    savedVideos: [],
  };
}

function storedTime(value: unknown) {
  return nowIso(typeof value === "string" ? value : undefined);
}

export function normalizeGuestLibrary(value: unknown): GuestLibraryState {
  const input = object(value);
  const statuses: Record<string, GuestPhraseStatus> = {};
  const statusUpdatedAt: Record<string, string> = {};
  const rawStatuses = object(input.statuses);
  const rawTimes = object(input.statusUpdatedAt);
  const catalogTranslations: Record<string, string> = {};
  const rawTranslations = object(input.catalogTranslations);
  for (const [key, valueForKey] of Object.entries(rawStatuses).slice(0, MAX_STATUSES)) {
    const phraseId = text(key, 120);
    if (!phraseId || !isStatus(valueForKey)) continue;
    statuses[phraseId] = valueForKey;
    const time = rawTimes[phraseId];
    if (typeof time === "string" && Number.isFinite(Date.parse(time))) statusUpdatedAt[phraseId] = time;
    const translation = text(rawTranslations[phraseId], 1_000);
    if (translation) catalogTranslations[phraseId] = translation;
  }

  const customPhrases: GuestCustomPhrase[] = [];
  const rawPhrases = Array.isArray(input.customPhrases) ? input.customPhrases : [];
  for (const candidate of rawPhrases.slice(0, MAX_CUSTOM_PHRASES)) {
    const item = object(candidate);
    const phraseText = text(item.text, 240);
    const phraseId = text(item.id, 120);
    if (!phraseText || !phraseId) continue;
    customPhrases.push({
      id: phraseId,
      text: phraseText,
      pattern: text(item.pattern, 600) || `[${phraseText}]`,
      ipa: text(item.ipa, 240),
      context: text(item.context, 1_000),
      translation: text(item.translation, 1_000),
      status: isStatus(item.status) ? item.status : "to_learn",
      createdAt: storedTime(item.createdAt),
      updatedAt: storedTime(item.updatedAt),
    });
  }

  const savedExamples: GuestSavedExample[] = [];
  const rawExamples = Array.isArray(input.savedExamples) ? input.savedExamples : [];
  for (const candidate of rawExamples.slice(0, MAX_SAVED_EXAMPLES)) {
    const item = object(candidate);
    const id = text(item.id, 160);
    const fields = exampleFields(item);
    if (!id || !fields) continue;
    savedExamples.push({ id, ...fields, createdAt: storedTime(item.createdAt) });
  }

  const savedVideos: GuestSavedVideo[] = [];
  const rawVideos = Array.isArray(input.savedVideos) ? input.savedVideos : [];
  for (const candidate of rawVideos.slice(0, MAX_SAVED_VIDEOS)) {
    const item = object(candidate);
    const id = text(item.id, 160);
    const fields = videoFields(item);
    if (!id || !fields) continue;
    savedVideos.push({ id, ...fields, createdAt: storedTime(item.createdAt), updatedAt: storedTime(item.updatedAt) });
  }

  return { version: 2, statuses, statusUpdatedAt, catalogTranslations, customPhrases, savedExamples, savedVideos };
}
