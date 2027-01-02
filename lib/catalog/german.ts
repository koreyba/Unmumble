// Stable preset IDs survive reordering. Keep search text free of sentence punctuation.
const phrases = [
  { id: "de-001", text: "Guten Morgen", prompt: "home.germanGreeting" },
  { id: "de-002", text: "Vielen Dank", prompt: "home.germanThanks" },
  { id: "de-003", text: "Ich weiß nicht", prompt: "home.germanUnsure" },
  { id: "de-004", text: "Kein Problem" },
  { id: "de-005", text: "Bis später" },
  { id: "de-006", text: "Tut mir leid" },
  { id: "de-007", text: "Einen Moment" },
  { id: "de-008", text: "Sehr gerne" },
  { id: "de-009", text: "Wie geht es dir" },
  { id: "de-010", text: "Das stimmt" },
  { id: "de-011", text: "Ich verstehe" },
  { id: "de-012", text: "Keine Ahnung" },
] as const;

export const GERMAN_CARDS = phrases.map(({ id, text }, index) => ({ id, text, rank: index + 1 }));

export const GERMAN_HOME_SAMPLES = phrases.flatMap(item =>
  "prompt" in item ? [{ phrase: item.text, prompt: item.prompt } as const] : []);
