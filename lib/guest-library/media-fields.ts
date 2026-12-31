import { parseVideoTime } from "../video-time.ts";
import { object, text } from "./fields.ts";
import type { GuestExampleInput, GuestSavedExample, GuestSavedVideo, GuestVideoInput } from "./model.ts";

function metadata(value: unknown) {
  return Object.fromEntries(
    Object.entries(object(value))
      .slice(0, 8)
      .map(([key, item]) => [text(key, 80), text(item, 500)])
      .filter(([key, item]) => key && item),
  );
}

// IDs and timestamps belong to the stored record or the command creating it.
// Both paths accept the same provider fields and measured video anchors.
export function exampleFields(input: GuestExampleInput): Omit<GuestSavedExample, "id" | "createdAt"> | null {
  const phraseId = text(input.phraseId, 120);
  const provider = input.provider;
  const externalId = text(input.externalId, 120);
  const query = text(input.query, 240);
  if (!phraseId || (provider !== "youglish" && provider !== "tatoeba") || !externalId || !query) return null;
  return {
    phraseId,
    provider,
    externalId,
    query,
    caption: text(input.caption, 1_000),
    accent: text(input.accent, 20),
    metadata: metadata(input.metadata),
  };
}

export function videoFields(input: GuestVideoInput): Omit<GuestSavedVideo, "id" | "createdAt" | "updatedAt"> | null {
  const videoId = text(input.videoId, 20);
  const originQuery = text(input.originQuery, 240);
  const restoreQuery = text(input.restoreQuery, 240);
  const restoreAnchorTime = parseVideoTime(input.restoreAnchorTime);
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || !originQuery || !restoreQuery || restoreAnchorTime === null) return null;
  const accent = text(input.accent, 20).toLocaleLowerCase("en");
  return {
    videoId,
    originPhraseId: text(input.originPhraseId, 120),
    originQuery,
    restoreQuery,
    restoreAnchorTime,
    originCaption: text(input.originCaption, 1_000),
    language: "english",
    accent: accent === "us" || accent === "uk" ? accent : "",
  };
}
