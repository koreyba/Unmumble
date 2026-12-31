import { parseVideoTime } from "../video-time.ts";
import type { GuestCustomPhrase, GuestLibraryState, GuestPhraseStatus, GuestSavedExample, GuestSavedVideo } from "./model.ts";
import {
  isProvider, isStatus, isYouTubeVideoId, metadata, nowIso, object, text, videoAccent, videoLanguage,
  MAX_CUSTOM_PHRASES, MAX_SAVED_EXAMPLES, MAX_SAVED_VIDEOS, MAX_STATUSES,
} from "./fields.ts";

export const GUEST_LIBRARY_STORAGE_KEY = "unmumble-guest-library-v1";
export const LEGACY_GUEST_LIBRARY_STORAGE_KEYS = ["listen-to-learn-guest-library-v1"] as const;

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
      createdAt: nowIso(typeof item.createdAt === "string" ? item.createdAt : undefined),
      updatedAt: nowIso(typeof item.updatedAt === "string" ? item.updatedAt : undefined),
    });
  }

  const savedExamples: GuestSavedExample[] = [];
  const rawExamples = Array.isArray(input.savedExamples) ? input.savedExamples : [];
  for (const candidate of rawExamples.slice(0, MAX_SAVED_EXAMPLES)) {
    const item = object(candidate);
    const phraseId = text(item.phraseId, 120);
    const provider = item.provider;
    const externalId = text(item.externalId, 120);
    const query = text(item.query, 240);
    const exampleId = text(item.id, 160);
    if (!phraseId || !isProvider(provider) || !externalId || !query || !exampleId) continue;
    savedExamples.push({
      id: exampleId,
      phraseId,
      provider,
      externalId,
      query,
      caption: text(item.caption, 1_000),
      accent: text(item.accent, 20),
      metadata: metadata(item.metadata),
      createdAt: nowIso(typeof item.createdAt === "string" ? item.createdAt : undefined),
    });
  }

  const savedVideos: GuestSavedVideo[] = [];
  const rawVideos = Array.isArray(input.savedVideos) ? input.savedVideos : [];
  for (const candidate of rawVideos.slice(0, MAX_SAVED_VIDEOS)) {
    const item = object(candidate);
    const videoId = text(item.videoId, 20);
    const savedVideoId = text(item.id, 160);
    const originQuery = text(item.originQuery, 240);
    const restoreQuery = text(item.restoreQuery, 240);
    const restoreAnchorTime = parseVideoTime(item.restoreAnchorTime);
    if (!savedVideoId || !isYouTubeVideoId(videoId) || !originQuery || !restoreQuery
        || restoreAnchorTime === null) continue;
    savedVideos.push({
      id: savedVideoId,
      videoId,
      originPhraseId: text(item.originPhraseId, 120),
      originQuery,
      restoreQuery,
      restoreAnchorTime,
      originCaption: text(item.originCaption, 1_000),
      language: videoLanguage(),
      accent: videoAccent(item.accent),
      createdAt: nowIso(typeof item.createdAt === "string" ? item.createdAt : undefined),
      updatedAt: nowIso(typeof item.updatedAt === "string" ? item.updatedAt : undefined),
    });
  }

  return { version: 2, statuses, statusUpdatedAt, catalogTranslations, customPhrases, savedExamples, savedVideos };
}
