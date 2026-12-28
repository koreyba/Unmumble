// Stable identifiers are part of saved messages. Keep the catalog free of UI and runtime imports.
const choice = { prompt: "I always ___ my best.", options: ["make", "do", "take"], answer: "do" };

export const templates = {
  "gap-select": { description: "inline dropdown with three choices", example: choice },
  "gap-buttons": { description: "three clickable words below each sentence", example: choice },
  "gap-input": {
    description: "type the missing word, optional translated hint and accepted alternatives",
    example: { prompt: "Let's ___ a break.", answer: "take", hint: "сделать перерыв", accept: ["have"] },
  },
  "match-translations": {
    description: "drag translations from a shared word bank to English words or phrases",
    example: { prompt: "a break", answer: "перерыв" },
  },
  flashcards: {
    description: "one square two-sided flashcard or a deck, tap to flip, previous/next. One item per word or phrase. Include English IPA and a short English example unless asked to omit them. Keep the translation off the front and out of the introduction.",
    example: { prompt: "departure", transcription: "/dɪˈpɑːtʃə/", answer: "отправление", example: "Our departure was delayed." },
  },
  "build-sentence": {
    description: "rearrange words or phrases to build a sentence",
    example: {
      prompt: "Я ещё не закончил работу.",
      parts: ["I", "haven't", "finished", "work", "yet"], end: ".",
      accept: [["I", "haven't", "yet", "finished", "work"]],
      hint: "Поставь отрицание после подлежащего.",
    },
  },
} as const;

export type TemplateId = keyof typeof templates;
export const templateIds = Object.keys(templates) as TemplateId[];
