import { findCard, translationKey } from "../vocabulary/card-match.ts";
import { normalizeVocabularyTarget } from "../vocabulary/contracts.ts";
import { id, isStatus, MAX_CUSTOM_PHRASES, nowIso, text } from "./fields.ts";
import type { GuestCustomPhrase, GuestLibraryState, GuestPhraseInput, GuestPhraseStatus } from "./model.ts";
import { normalizeGuestLibrary } from "./storage.ts";

export function setGuestPhraseStatus(
  state: GuestLibraryState,
  phraseId: string,
  status: GuestPhraseStatus,
  updatedAt = new Date().toISOString(),
) {
  const next = normalizeGuestLibrary(state);
  const idToUpdate = text(phraseId, 120);
  if (!idToUpdate || !isStatus(status)) return next;
  const timestamp = nowIso(updatedAt);
  next.statuses[idToUpdate] = status;
  next.statusUpdatedAt[idToUpdate] = timestamp;
  next.customPhrases = next.customPhrases.map((phrase) =>
    phrase.id === idToUpdate ? { ...phrase, status, updatedAt: timestamp } : phrase,
  );
  return next;
}

export function guestPhraseForSave<T extends Pick<GuestCustomPhrase, "text" | "translation" | "status">>(
  phrases: T[],
  phraseText: string,
  translation: string,
) {
  const target = normalizeVocabularyTarget(phraseText);
  const matching = phrases.filter(phrase => normalizeVocabularyTarget(phrase.text) === target);
  const active = matching.filter(phrase => phrase.status !== "pick");
  if (!translation) return active[0] ?? matching[0];
  return findCard(active, translation)
    ?? findCard(matching.filter(phrase => phrase.status === "pick"), translation)
    ?? active.find(phrase => !phrase.translation);
}

export function addGuestPhrase(
  state: GuestLibraryState,
  input: GuestPhraseInput,
  createdAt = new Date().toISOString(),
) {
  const next = normalizeGuestLibrary(state);
  const phraseText = text(input.text, 240);
  if (!phraseText) return { state: next, phrase: null, created: false };
  const translation = text(input.translation, 1_000);
  const existing = guestPhraseForSave(next.customPhrases, phraseText, translation);
  if (existing) {
    if (translation) existing.translation ||= translation;
    existing.context ||= text(input.context, 1_000);
    if (existing.status !== "pick") return { state: next, phrase: existing, created: false };
    const updated = setGuestPhraseStatus(next, existing.id, "to_learn", createdAt);
    const phrase = updated.customPhrases.find((item) => item.id === existing.id) || existing;
    return { state: updated, phrase, created: false };
  }

  const timestamp = nowIso(createdAt);
  const phrase: GuestCustomPhrase = {
    id: id("guest-custom"),
    text: phraseText,
    pattern: `[${phraseText}]`,
    ipa: "",
    context: text(input.context, 1_000),
    translation,
    status: "to_learn",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  next.customPhrases = [phrase, ...next.customPhrases].slice(0, MAX_CUSTOM_PHRASES);
  return { state: next, phrase, created: true };
}

export function editGuestPhrase(
  state: GuestLibraryState,
  phrase: { id: string; text: string; status: GuestPhraseStatus; updated_at: string; sourceType: string },
  edit: { text: string; translation: string },
) {
  const next = normalizeGuestLibrary(state);
  const custom = next.customPhrases.find((item) => item.id === phrase.id);
  const target = normalizeVocabularyTarget(edit.text);
  const key = translationKey(edit.translation);
  if (next.customPhrases.some(item => item.id !== phrase.id && item.status !== "pick"
    && normalizeVocabularyTarget(item.text) === target && translationKey(item.translation) === key)) {
    throw new Error("practice.duplicate");
  }
  if (custom) {
    // updatedAt is the time the phrase entered the queue, not the last spelling correction.
    Object.assign(custom, edit, { pattern: edit.text });
  } else if (phrase.sourceType === "custom" || phrase.status === "pick") {
    throw new Error("phrase.editConflict");
  } else if (edit.text === phrase.text) {
    next.catalogTranslations[phrase.id] = edit.translation;
  } else {
    if (next.customPhrases.length >= MAX_CUSTOM_PHRASES) throw new Error("phrase.guestFull");
    const personalId = id("guest-custom");
    next.customPhrases.unshift({
      ...edit, id: personalId, pattern: edit.text, ipa: "", context: "", status: phrase.status,
      createdAt: new Date().toISOString(), updatedAt: phrase.updated_at,
    });
    delete next.statuses[phrase.id];
    delete next.statusUpdatedAt[phrase.id];
    delete next.catalogTranslations[phrase.id];
    for (const example of next.savedExamples) {
      if (example.phraseId === phrase.id) example.phraseId = personalId;
    }
    for (const video of next.savedVideos) {
      if (video.originPhraseId === phrase.id) video.originPhraseId = personalId;
    }
  }
  return next;
}

export function removeGuestPhrase(state: GuestLibraryState, phraseId: string) {
  const next = normalizeGuestLibrary(state);
  const idToRemove = text(phraseId, 120);
  delete next.statusUpdatedAt[idToRemove];
  delete next.catalogTranslations[idToRemove];
  next.statuses = Object.fromEntries(
    Object.entries(next.statuses).filter(([id]) => id !== idToRemove),
  );
  next.customPhrases = next.customPhrases.filter((phrase) => phrase.id !== idToRemove);
  next.savedExamples = next.savedExamples.filter((example) => example.phraseId !== idToRemove);
  return next;
}
