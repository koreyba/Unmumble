import { defaultCustomization, type ChatCustomization } from "./settings.ts";

const targetWordPercent = 10;
const exampleWords = 80;
const exampleCount = Math.round(exampleWords * targetWordPercent / 100);

export function languageInstructions(settings: ChatCustomization = defaultCustomization, feedback = false, language = "English") {
  const lines: string[] = [];
  if (settings.mixEnglish && !feedback) {
    lines.push(
      `In ordinary replies in any language other than ${language}, replace about ${targetWordPercent}% (${exampleCount} in ${exampleWords}) of the words with ${language} words that are clear from context.`,
      "Skip this when the learner explicitly asks for one language only. Never mix words into translations, quotations, corrections, exercises, review prompts, answer keys, saved cards, audio, code or tool calls.",
    );
  } else {
    lines.push("Do not imitate incidental language mixing from earlier replies.");
  }
  if (settings.englishLevel) {
    lines.push(
      `Use CEFR ${settings.englishLevel} vocabulary and grammar whenever generating ${language}, including individual words.`,
      "Follow a different level if explicitly requested. Preserve exact translations, quotations, learner answers and target vocabulary.",
    );
  }
  return lines;
}
