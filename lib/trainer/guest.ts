import { readMigratedStorage } from "../browser-storage.ts";
import {
  type GuestLibraryState, type GuestPhraseStatus,
  createGuestLibrary, GUEST_LIBRARY_STORAGE_KEY, LEGACY_GUEST_LIBRARY_STORAGE_KEYS, normalizeGuestLibrary,
} from "../guest-library.ts";
import { normalizeVocabularyTarget } from "../vocabulary/contracts.ts";
import { findCard } from "../vocabulary/card-match.ts";
import { legacyPhrases } from "./legacy-phrases.ts";

export function guestPhraseKey(value: unknown) {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 240) : "";
  return normalizeVocabularyTarget(text);
}

export function loadGuestLibrary() {
  try {
    const raw = readMigratedStorage(localStorage, GUEST_LIBRARY_STORAGE_KEY, LEGACY_GUEST_LIBRARY_STORAGE_KEYS);
    if (raw) return normalizeGuestLibrary(JSON.parse(raw));
  } catch (error) {
    console.warn("Could not read guest library:", error);
  }
  return createGuestLibrary();
}

type Card = { id: string; text: string; translation: string; status: GuestPhraseStatus };

export function guestCards(library: GuestLibraryState, viewerId: string, viewerText: string) {
  function preset(id: string, text: string): Card {
    return { id, text, translation: library.catalogTranslations[id] || "", status: library.statuses[id] || "pick" };
  }

  function record(rawId: string): Card | undefined {
    const id = rawId.trim().replace(/\s+/g, " ").slice(0, 120);
    const match = /^(?:preset|base)-(\d+)$/.exec(id);
    if (match) {
      const index = Number(match[1]);
      const text = legacyPhrases[index];
      if (text) {
        // Practice uses preset-N. Older Trainer saves and their clips can still use base-N.
        const old = `base-${index}`;
        const current = `preset-${index}`;
        return preset(library.statuses[old] && !library.statuses[current] ? old : current, text);
      }
    }
    const custom = library.customPhrases.find(phrase => phrase.id === id);
    if (custom) return custom;
    if (id && id === viewerId && Object.hasOwn(library.statuses, id)) return preset(id, viewerText);
  }

  function resolve() {
    const requested = record(viewerId);
    const key = guestPhraseKey(viewerText);
    const candidates: Card[] = library.customPhrases.filter(phrase => guestPhraseKey(phrase.text) === key);
    const index = legacyPhrases.findIndex(text => guestPhraseKey(text) === key);
    if (index >= 0) candidates.push(record(`preset-${index}`)!);
    if (requested && guestPhraseKey(requested.text) === key && !candidates.some(item => item.id === requested.id)) {
      candidates.push(requested);
    }
    const active = candidates.filter(item => item.status !== "pick");
    let card = requested && requested.text.toLocaleLowerCase("en") === viewerText.toLocaleLowerCase("en")
      ? requested
      : active.find(item => item.id === viewerId) || active[0] || candidates[0];
    // Saving a clip promotes its card. Prefer the one active card matching the entire translation.
    if (card?.status === "pick") card = findCard(active, card.translation) || card;
    return { card, checkCatalog: !requested && (!card || card.status === "pick") };
  }

  return { record, resolve };
}
