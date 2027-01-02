// Stable preset IDs survive reordering. Keep search text free of sentence punctuation.
export const GERMAN_EXAMPLES = {
  greeting: { id: "de-001", text: "Guten Morgen", prompt: "home.germanGreeting", after: ", wie hast du geschlafen?" },
  thanks: { id: "de-002", text: "Vielen Dank", prompt: "home.germanThanks", after: " für deine Hilfe!" },
  unsure: { id: "de-003", text: "Ich weiß nicht", prompt: "home.germanUnsure", after: ", ob sie heute kommt." },
  noProblem: { id: "de-004", text: "Kein Problem", prompt: "repeat.exampleNoProblem", after: ", ich warte hier." },
  seeYou: { id: "de-005", text: "Bis später", prompt: "repeat.exampleSeeYouLater", after: ", wir sehen uns im Café!" },
} as const;

const phrases = [
  ...Object.values(GERMAN_EXAMPLES),
  { id: "de-006", text: "Tut mir leid" },
  { id: "de-007", text: "Einen Moment" },
  { id: "de-008", text: "Sehr gerne" },
  { id: "de-009", text: "Wie geht es dir" },
  { id: "de-010", text: "Das stimmt" },
  { id: "de-011", text: "Ich verstehe" },
  { id: "de-012", text: "Keine Ahnung" },
] as const;

export const GERMAN_CARDS = phrases.map(({ id, text }, index) => ({ id, text, rank: index + 1 }));

const { greeting, thanks, unsure } = GERMAN_EXAMPLES;
export const GERMAN_HOME_SAMPLES = [greeting, thanks, unsure].map(({ text, prompt }) => ({ phrase: text, prompt }));
