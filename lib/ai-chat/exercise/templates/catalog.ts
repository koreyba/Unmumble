import type { TemplateId } from "./contract.ts";

// Server-only authoring examples. The picker needs just the IDs from contract.ts.
const choice = { prompt: "I always ___ my best.", options: ["make", "do", "take"], answer: "do" };

export const templates = {
  "gap-select": { description: "Inline dropdown", example: choice },
  "gap-buttons": { description: "Clickable words below each sentence", example: choice },
  "gap-input": {
    description: "Type a missing word (hint and accept optional)",
    example: { prompt: "Let's ___ a break.", answer: "take", hint: "сделать перерыв", accept: ["have"] },
  },
  "match-translations": {
    description: "Drag translations from one bank",
    example: { prompt: "a break", answer: "перерыв" },
  },
  flashcards: {
    description: "Single flip card or deck. Prefer short phrases. Include English IPA and a short example unless declined. Hide translation until flipped.",
    example: { prompt: "departure", transcription: "/dɪˈpɑːtʃə/", answer: "отправление", example: "Our departure was delayed." },
  },
  "build-sentence": {
    description: "Build a sentence",
    example: {
      prompt: "Я ещё не закончил работу.",
      parts: ["I", "haven't", "finished", "work", "yet"], end: ".",
      accept: [["I", "haven't", "yet", "finished", "work"]],
      hint: "Поставь отрицание после подлежащего.",
    },
  },
} as const satisfies Record<TemplateId, { description: string; example: object }>;

// A worked example, not another preset. Mix reusable controls with free-form fields.
export const compositionExample = {
  sections: [
    { template:"gap-input", maxAttempts:3, items:[{
      prompt:"She ___ at him yesterday.", answer:"glared",
      fields:[
        {type:"reveal", label:"Перевод", text:"Вчера она сердито посмотрела на него."},
        {type:"text", when:"wrong", text:"Yesterday указывает на прошедшее время."},
        {type:"text", when:3, text:"К основе glare добавь d."},
      ],
    }] },
    { title:"Теперь вы", fields:[
      {type:"choice", label:"Which is stronger?", options:["look","glare"], answer:"glare"},
      {type:"input", label:"Write your own sentence with glare."},
      {type:"scale", label:"Насколько вы уверены?", max:5},
    ] },
  ],
};
