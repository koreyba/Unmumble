import type { VocabularyEntry } from "../vocabulary/repository.ts";

function truncateCharacters(value: string, maximum: number) {
  return [...value].slice(0, maximum).join("");
}

// Without a matching catalog, show just the saved data. The tutor can still
// respond in the account language without an extra model call on chat creation.
export function buildVocabularyOpeningMessage(entries: readonly VocabularyEntry[], catalog?: Record<string, string>) {
  if (!entries.length) return catalog?.["chatOpening.empty"] ?? "";
  const vocabulary = entries.map((entry, index) => {
    const allTranslations = [...new Set(
      entry.meanings.map((meaning) => meaning.translation.trim()).filter(Boolean),
    )];
    const translations = allTranslations
      .slice(0, 3)
      .map((translation) => truncateCharacters(translation, 120));
    const hiddenMeaningCount = Math.max(0, entry.meaningCount - translations.length);
    if (translations.length && hiddenMeaningCount > 0) {
      translations.push(catalog?.["chatOpening.more"].replace("{count}", String(hiddenMeaningCount)) ?? `+${hiddenMeaningCount}`);
    }
    const meaningText = translations.join("; ") || catalog?.["chatOpening.missing"];
    return `${index + 1}. ${truncateCharacters(entry.text, 160)}${meaningText ? " — " + meaningText : ""}`;
  }).join("\n");
  if (!catalog) return vocabulary;
  return [
    catalog["chatOpening.recent"].replace("{count}", String(entries.length)),
    vocabulary,
    catalog["chatOpening.ask"],
  ].join("\n\n");
}
