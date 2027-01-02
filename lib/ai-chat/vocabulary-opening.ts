import { learningLanguage } from "../learning-context.ts";
import type { VocabularyEntry } from "../vocabulary/repository.ts";

const openings = {
  en: {
    empty: "В словаре пока нет слов. Можешь назвать слово или фразу для практики — сохранять их буду только по твоей прямой команде.",
    heading: (count: number) => `Последние ${count} добавленных слов и фраз:`,
    more: (count: number) => `ещё ${count}`,
    missing: "перевод пока не сохранён",
    question: "Хочешь потренировать все или выберешь несколько? Можешь также попросить, например, последние 10.",
  },
  de: {
    empty: "Deine Wortliste ist noch leer. Was möchtest du üben? Ich speichere Wörter nur, wenn du mich darum bittest.",
    heading: () => "Zuletzt hinzugefügt",
    more: (count: number) => `+${count}`,
    missing: "noch ohne Übersetzung",
    question: "Möchtest du alle üben oder nur einige davon?",
  },
};

function truncateCharacters(value: string, maximum: number) {
  return [...value].slice(0, maximum).join("");
}

export function buildVocabularyOpeningMessage(entries: readonly VocabularyEntry[]) {
  const opening = openings[learningLanguage()];
  if (!entries.length) return opening.empty;
  const vocabulary = entries.map((entry, index) => {
    const allTranslations = [...new Set(
      entry.meanings.map((meaning) => meaning.translation.trim()).filter(Boolean),
    )];
    const translations = allTranslations
      .slice(0, 3)
      .map((translation) => truncateCharacters(translation, 120));
    const hiddenMeaningCount = Math.max(0, entry.meaningCount - translations.length);
    const meaningText = translations.length
      ? `${translations.join("; ")}${hiddenMeaningCount > 0 ? `; ${opening.more(hiddenMeaningCount)}` : ""}`
      : opening.missing;
    return `${index + 1}. ${truncateCharacters(entry.text, 160)} — ${meaningText}`;
  }).join("\n");
  return [opening.heading(entries.length), vocabulary, opening.question].join("\n\n");
}
