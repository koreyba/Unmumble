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
    description: "Single flip card or deck. Prefer short phrases. Include IPA and a short example unless declined. Hide translation until flipped.",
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

// These are format examples for the model. Keep the rendered prompts and keys
// in the language being studied so the examples do not steer it back to English.
const germanChoice = { prompt: "Ich ___ jeden Tag zur Arbeit.", options: ["fahre", "fährst", "fahrt"], answer: "fahre" };
export const germanExamples = {
  "gap-select": germanChoice,
  "gap-buttons": germanChoice,
  "gap-input": { prompt: "Ich ___ einen Apfel.", answer: "esse", hint: "Используй глагол essen." },
  "match-translations": { prompt: "die Pause", answer: "перерыв" },
  flashcards: { prompt: "die Tür", transcription: "/tyːɐ̯/", answer: "дверь", example: "Die Tür ist offen." },
  "build-sentence": {
    prompt: "Сегодня я работаю дома.",
    parts: ["Heute", "arbeite", "ich", "zu Hause"], end: ".",
    accept: [["Ich", "arbeite", "heute", "zu Hause"]],
    hint: "Спрягаемый глагол стоит на втором месте.",
  },
} satisfies Record<TemplateId, object>;

export const germanComposition = {
  sections: [
    { template: "gap-input", maxAttempts: 3, items: [{
      prompt: "Du ___ sehr gut Deutsch.", answer: "sprichst",
      fields: [
        { type: "reveal", label: "Перевод", text: "Ты очень хорошо говоришь по-немецки." },
        { type: "text", when: "wrong", text: "Вспомни форму sprechen для du." },
        { type: "text", when: 3, text: "Замени e на i и добавь окончание -st." },
      ],
    }] },
    { title: "Теперь вы", fields: [
      { type: "choice", label: "Welche Form passt zu er?", options: ["spreche", "spricht"], answer: "spricht" },
      { type: "input", label: "Schreib einen Satz mit sprechen." },
      { type: "scale", label: "Насколько вы уверены?", max: 5 },
    ] },
  ],
};
