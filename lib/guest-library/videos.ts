import { id, MAX_SAVED_VIDEOS, nowIso, text } from "./fields.ts";
import { videoFields } from "./media-fields.ts";
import type { GuestLibraryState, GuestSavedVideo, GuestVideoInput } from "./model.ts";
import { normalizeGuestLibrary } from "./storage.ts";

export function saveGuestVideo(
  state: GuestLibraryState,
  input: GuestVideoInput,
  updatedAt = new Date().toISOString(),
) {
  const next = normalizeGuestLibrary(state);
  const fields = videoFields(input);
  if (!fields) return { state: next, video: null, created: false };

  const existing = next.savedVideos.find((video) => video.videoId === fields.videoId);
  const timestamp = nowIso(updatedAt);
  const video: GuestSavedVideo = existing
    ? {
        ...existing,
        ...fields,
        originPhraseId: fields.originPhraseId || existing.originPhraseId,
        originCaption: fields.originCaption || existing.originCaption,
        accent: input.accent === undefined ? existing.accent : fields.accent,
        updatedAt: timestamp,
      }
    : { id: id("guest-video"), ...fields, createdAt: timestamp, updatedAt: timestamp };

  next.savedVideos = [
    video,
    ...next.savedVideos.filter((item) => item.videoId !== fields.videoId),
  ].slice(0, MAX_SAVED_VIDEOS);
  return { state: next, video, created: !existing };
}

export function removeGuestSavedVideo(state: GuestLibraryState, videoRecordId: string) {
  const next = normalizeGuestLibrary(state);
  const idToRemove = text(videoRecordId, 160);
  next.savedVideos = next.savedVideos.filter((video) => video.id !== idToRemove);
  return next;
}
