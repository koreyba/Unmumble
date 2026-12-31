import { id, MAX_SAVED_EXAMPLES, nowIso, text } from "./fields.ts";
import { exampleFields } from "./media-fields.ts";
import type { GuestExampleInput, GuestLibraryState, GuestSavedExample } from "./model.ts";
import { normalizeGuestLibrary } from "./storage.ts";

export function toggleGuestSavedExample(
  state: GuestLibraryState,
  input: GuestExampleInput,
  createdAt = new Date().toISOString(),
) {
  const next = normalizeGuestLibrary(state);
  const fields = exampleFields(input);
  if (!fields) return { state: next, saved: false, example: null };

  const { phraseId, provider, externalId } = fields;
  const existing = next.savedExamples.find((example) =>
    example.phraseId === phraseId && example.provider === provider && example.externalId === externalId,
  );
  if (existing) {
    next.savedExamples = next.savedExamples.filter((example) => example.id !== existing.id);
    return { state: next, saved: false, example: existing };
  }

  const example: GuestSavedExample = {
    id: id("guest-example"),
    ...fields,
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
