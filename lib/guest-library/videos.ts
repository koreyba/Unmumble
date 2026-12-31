import { parseVideoTime } from "../video-time.ts";
import { id, isYouTubeVideoId, MAX_SAVED_VIDEOS, nowIso, text, videoAccent, videoLanguage } from "./fields.ts";
import type { GuestLibraryState, GuestSavedVideo, GuestVideoInput } from "./model.ts";
import { normalizeGuestLibrary } from "./storage.ts";

export function saveGuestVideo(
  state: GuestLibraryState,
  input: GuestVideoInput,
  updatedAt = new Date().toISOString(),
) {
  const next = normalizeGuestLibrary(state);
  const videoId = text(input.videoId, 20);
  const originQuery = text(input.originQuery, 240);
  const restoreQuery = text(input.restoreQuery, 240);
  const restoreAnchorTime = parseVideoTime(input.restoreAnchorTime);
  const existing = next.savedVideos.find((video) => video.videoId === videoId);
  if (!isYouTubeVideoId(videoId) || !originQuery || !restoreQuery || restoreAnchorTime === null) {
    return { state: next, video: null, created: false };
  }

  const timestamp = nowIso(updatedAt);
  const video: GuestSavedVideo = existing
    ? {
        ...existing,
        originPhraseId: text(input.originPhraseId, 120) || existing.originPhraseId,
        originQuery,
        restoreQuery,
        restoreAnchorTime,
        originCaption: text(input.originCaption, 1_000) || existing.originCaption,
        language: videoLanguage(),
        accent: input.accent === undefined ? existing.accent : videoAccent(input.accent),
        updatedAt: timestamp,
      }
    : {
        id: id("guest-video"),
        videoId,
        originPhraseId: text(input.originPhraseId, 120),
        originQuery,
        restoreQuery,
        restoreAnchorTime,
        originCaption: text(input.originCaption, 1_000),
        language: videoLanguage(),
        accent: videoAccent(input.accent),
        createdAt: timestamp,
        updatedAt: timestamp,
      };

  next.savedVideos = [
    video,
    ...next.savedVideos.filter((item) => item.videoId !== videoId),
  ].slice(0, MAX_SAVED_VIDEOS);
  return { state: next, video, created: !existing };
}

export function removeGuestSavedVideo(state: GuestLibraryState, videoRecordId: string) {
  const next = normalizeGuestLibrary(state);
  const idToRemove = text(videoRecordId, 160);
  next.savedVideos = next.savedVideos.filter((video) => video.id !== idToRemove);
  return next;
}
