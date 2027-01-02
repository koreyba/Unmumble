import { defaultCustomization, type ChatCustomization, type EnglishLevel } from "./settings.ts";

const levelGuidance: Record<EnglishLevel, string> = {
  A1: "Use very common words and very short sentences about concrete things. Give one simple idea at a time. Avoid idioms and complex grammar.",
  A2: "Use common everyday words, short simple sentences and one idea at a time. Avoid idioms and explain any necessary unfamiliar term in easy words.",
  B1: "Use familiar conversational vocabulary and connected sentences. Give simple reasons and explain unfamiliar expressions in plain language.",
  B2: "Use natural conversational vocabulary, varied sentence structures, precise expressions and idiomatic language when it fits. Express nuance naturally.",
  C1: "Use fluent, precise English with varied structures and natural collocations. Express subtle differences, qualify claims and adapt your tone to the situation.",
  C2: "Use idiomatic English with fine shades of meaning, natural understatement and flexible shifts in register where appropriate. Prefer the most exact, natural phrasing even when it is simple.",
};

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
    `Use ${name} for explanations, feedback, and exercise instructions. The learner's native language is ${name}, even if earlier replies, templates or the latest question are in another language.`,
    "Follow explicit requests for a different language, including English-only conversation, roleplay and translations. Continue a requested conversation in that language. Keep English examples and learner answers in English unless the learner asks otherwise.",
  ];
  const mix = settings.mixEnglish && !feedback && !/^en(-|$)/i.test(tag);
  if (mix) {
    lines.push(
      `In ordinary ${name} explanations and conversation only, replace roughly one word in ten (about 10%) with a useful English word whose meaning is easy to infer from context.`,
      "Plan roughly 2 English words in 20 words of prose, 4 in 40, or 8 in 80. Spread them throughout the reply. Before sending, silently check the proportion and adjust. Never mention the count.",
      "Insert one word at a time, never adjacent English words. Choose everyday words that fit naturally without local endings or parenthetical translations. Prefer concrete nouns or simple modifiers over technical terms. Skip short replies under ten words and avoid awkward substitutions.",
      "Never mix languages this way in translations, quotations, corrections, exercises, review prompts, answer keys, saved cards, audio, code or tool calls. Skip this when the learner asks for one language only. Do not give away an answer.",
    );
  } else {
    lines.push("Do not imitate incidental language mixing from earlier replies. Keep English learning material intact.");
  }
  lines.push(`A question written in another language is not a request to switch. Unless a different reply language is requested, write the response in ${name}. Do not mirror the input language.`);
  if (settings.englishLevel) {
    const scope = mix ? "spoken English, examples and individual English words inserted in native-language text" : "spoken English and examples";
    lines.push(
      `The learner's English level is CEFR ${settings.englishLevel}. Match this level in ${scope}.`,
      levelGuidance[settings.englishLevel],
      "Follow a different level if explicitly requested. Preserve exact translations, quotations, learner answers and target vocabulary.",
    );
  }
  return {
    system: lines,
    // Re-anchor long conversations at the current turn. This text is never persisted.
    reminder: `[Unmumble account preference: write your reply in ${name} (${tag}), unless a different language is requested. Keep language practice and exact translations as requested.]\n\n`,
  };
}
