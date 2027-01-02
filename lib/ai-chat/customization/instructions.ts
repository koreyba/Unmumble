import { defaultCustomization, type ChatCustomization } from "./settings.ts";

const languageNames = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

function explanationLocale(language: string) {
  try {
    const tag = new Intl.Locale(language.trim().replaceAll("_", "-")).baseName;
    const name = languageNames.of(tag);
    if (name) return { tag, name };
  } catch {
    // Use the account default if a stored language tag is malformed.
  }
  return { tag: "ru", name: "Russian" };
}

export function languageInstructions(language: string, settings: ChatCustomization = defaultCustomization, feedback = false) {
  const { tag, name } = explanationLocale(language);
  const lines = [
    `Explanation language: ${name} (${tag}).`,
    `Use ${name} for explanations, feedback, and exercise instructions by default. Keep English examples and learner answers in English unless the learner asks otherwise.`,
    "Use the current explanation language even if the history or template examples use another. Follow explicit requests to switch languages, including English-only conversation or replies entirely in the learner's language.",
  ];
  if (settings.mixEnglish && !feedback && !/^en(-|$)/i.test(tag)) {
    lines.push(
      `In ordinary ${name} explanations and conversation only, replace roughly one word in ten (about 10%) with a useful English word whose meaning is easy to infer from context.`,
      "Plan roughly 2 English words in 20 words of prose, 4 in 40, or 8 in 80. Spread them throughout the reply. Before sending, silently check the proportion and adjust. Never mention the count.",
      "Choose everyday words that fit naturally without local endings or parenthetical translations. Prefer concrete nouns or simple modifiers over technical terms. Skip short replies under ten words and avoid awkward substitutions.",
      "Never mix languages this way in translations, quotations, corrections, exercises, review prompts, answer keys, saved cards, audio, code or tool calls. Skip this when the learner asks for one language only. Do not give away an answer.",
    );
  } else {
    lines.push("Do not imitate incidental language mixing from earlier replies. Keep English learning material intact.");
  }
  return lines;
}
