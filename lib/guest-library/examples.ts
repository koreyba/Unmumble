import { id, isProvider, MAX_SAVED_EXAMPLES, metadata, nowIso, text } from "./fields.ts";
import type { GuestExampleInput, GuestLibraryState, GuestSavedExample } from "./model.ts";
import { normalizeGuestLibrary } from "./storage.ts";

export function toggleGuestSavedExample(
  state: GuestLibraryState,
  input: GuestExampleInput,
  createdAt = new Date().toISOString(),
) {
  const next = normalizeGuestLibrary(state);
  const phraseId = text(input.phraseId, 120);
  const provider = input.provider;
  const externalId = text(input.externalId, 120);
  const query = text(input.query, 240);
  if (!phraseId || !isProvider(provider) || !externalId || !query) {
    return { state: next, saved: false, example: null };
  }

  const existing = next.savedExamples.find((example) =>
    example.phraseId === phraseId && example.provider === provider && example.externalId === externalId,
  );
  if (existing) {
    next.savedExamples = next.savedExamples.filter((example) => example.id !== existing.id);
    return { state: next, saved: false, example: existing };
  }

  const example: GuestSavedExample = {
    id: id("guest-example"),
    phraseId,
    provider,
    externalId,
    query,
    caption: text(input.caption, 1_000),
    accent: text(input.accent, 20),
    metadata: metadata(input.metadata),
    createdAt: nowIso(createdAt),
  };
  next.savedExamples = [example, ...next.savedExamples].slice(0, MAX_SAVED_EXAMPLES);
  return { state: next, saved: true, example };
}

export function removeGuestSavedExample(state: GuestLibraryState, exampleId: string) {
  const next = normalizeGuestLibrary(state);
  const idToRemove = text(exampleId, 160);
  next.savedExamples = next.savedExamples.filter((example) => example.id !== idToRemove);
  return next;
}

export function guestSavedExamplesForPhrase(state: GuestLibraryState, phraseId: string) {
  const normalized = text(phraseId, 120);
  return normalizeGuestLibrary(state).savedExamples.filter((example) => example.phraseId === normalized);
}
