import type { VocabularyEntry } from "../../../vocabulary/repository.ts";

function truncateCharacters(value: string, maximum: number) {
  return [...value].slice(0, maximum).join("");
}

export function buildVocabularyOpeningMessage(entries: readonly VocabularyEntry[]) {
  if (!entries.length) {
    return "В словаре пока нет слов. Можешь назвать слово или фразу для практики — сохранять их буду только по твоей прямой команде.";
  }
  const vocabulary = entries.map((entry, index) => {
    const allTranslations = [...new Set(
      entry.meanings.map((meaning) => meaning.translation.trim()).filter(Boolean),
    )];
    const translations = allTranslations
      .slice(0, 3)
      .map((translation) => truncateCharacters(translation, 120));
    const hiddenMeaningCount = Math.max(0, entry.meaningCount - translations.length);
    const meaningText = translations.length
      ? `${translations.join("; ")}${hiddenMeaningCount > 0 ? `; ещё ${hiddenMeaningCount}` : ""}`
      : "перевод пока не сохранён";
    return `${index + 1}. ${truncateCharacters(entry.text, 160)} — ${meaningText}`;
  }).join("\n");
  return [
    `Последние ${entries.length} добавленных слов и фраз:`,
    vocabulary,
    "Хочешь потренировать все или выберешь несколько? Можешь также попросить, например, последние 10.",
  ].join("\n\n");
}
