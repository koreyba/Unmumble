// Saved messages use these IDs. Keep this module free of examples and runtime dependencies.
export const templateIds = [
  "gap-select", "gap-buttons", "gap-input", "match-translations", "flashcards", "build-sentence",
] as const;
export type TemplateId = typeof templateIds[number];

// The tutor, validator and controls share the same bounds. Text lengths use JS string units.
export const TEMPLATE_LIMITS = {
  phrase: 180, word: 96, hint: 120, minChoices: 2, maxChoices: 10, alternatives: 8,
  minParts: 2, maxParts: 16, part: 48,
  minFontSize: 14, maxFontSize: 22, maxRadius: 28,
} as const;
