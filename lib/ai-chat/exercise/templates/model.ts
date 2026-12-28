import { z } from "zod";
import { MAX_ANSWER, MAX_SOURCE, REVIEW_SEPARATOR } from "../protocol.ts";
import { TEMPLATE_LIMITS as limits, type TemplateId } from "./contract.ts";

export function normalizeAnswer(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").replace(/[‘’]/gu, "'").toLowerCase();
}

const plain = (length: number) => z.string().trim().min(1).max(length).refine(s => !/[\r\n]/u.test(s));
const word = plain(limits.word);
const phrase = plain(limits.phrase);
const hint = plain(limits.hint).optional();
const gap = phrase.refine(s => /^[^_]*___[^_]*$/u.test(s));
const choice = z.strictObject({
  prompt: gap,
  answer: word,
  options: z.array(word).length(limits.choices),
}).refine(({answer, options}) => options.includes(answer) && new Set(options.map(normalizeAnswer)).size === options.length);
const input = z.strictObject({
  prompt: gap,
  answer: word,
  accept: z.array(word).max(limits.alternatives).optional(),
  hint,
});
const pair = z.strictObject({ prompt: word, answer: word });
const flashcard = z.strictObject({
  prompt: phrase, answer: phrase, transcription: phrase.optional(), example: phrase.optional(),
});
const fragments = z.array(plain(limits.part).refine(part => !/[.!?]$/u.test(part)))
  .min(limits.minParts).max(limits.maxParts)
  .refine(parts => parts.join(" ").length <= limits.phrase);
const signature = (parts: string[]) =>
  JSON.stringify(parts.map(normalizeAnswer).sort((a, b) => a.localeCompare(b, "en")));
const sentence = z.strictObject({
  prompt: phrase,
  parts: fragments,
  end: z.enum([".", "?", "!"]),
  accept: z.array(fragments).max(limits.alternatives).optional(),
  hint,
}).refine(({ parts, accept }) =>
  new Set(parts.map(normalizeAnswer)).size > 1 &&
  (accept ?? []).every(order => signature(order) === signature(parts))
);

const schemas = {
  "gap-select": choice,
  "gap-buttons": choice,
  "gap-input": input,
  "match-translations": pair,
  flashcards: flashcard,
  "build-sentence": sentence,
} satisfies Record<TemplateId, z.ZodType>;

export type ExerciseItem = z.infer<(typeof schemas)[TemplateId]>;
export const themeSchema = z.strictObject({
  accent: z.string().regex(/^#[\da-f]{6}$/iu).optional(),
  fontSize: z.number().int().min(limits.minFontSize).max(limits.maxFontSize).optional(),
  radius: z.number().int().min(0).max(limits.maxRadius).optional(),
});
export type ExerciseTheme = z.infer<typeof themeSchema>;
export type Template = { template: TemplateId; items: ExerciseItem[]; theme?: ExerciseTheme };

// The envelope is parsed before the item schema is looked up. Never dispatch arbitrary names.
const envelope = z.strictObject({
  template: z.string(), items: z.array(z.unknown()).min(1), theme: themeSchema.optional(),
});
export function parseTemplate(source: string): Template | null {
  if (source.length > MAX_SOURCE) return null;
  let json: unknown;
  try { json = JSON.parse(source); } catch { return null; }
  const parsed = envelope.safeParse(json);
  if (!parsed.success || !Object.hasOwn(schemas, parsed.data.template)) return null;
  const template = parsed.data.template as TemplateId;
  const result = schemas[template].array().safeParse(parsed.data.items);
  if (!result.success) return null;
  return { ...parsed.data, template, items: result.data };
}

export function answerKey(item: ExerciseItem) {
  return "parts" in item ? item.parts.join(" ") + item.end : item.answer;
}

// A moved chunk may need different capitalization. Only use the spelling of
// a complete accepted order, keeping the learner's actual sequence on a miss.
export function orderedParts(item: Extract<ExerciseItem, { parts: string[] }>, order: number[]) {
  const chosen = order.map(i => item.parts[i]);
  if (order.length !== item.parts.length) return chosen;
  const normalized = chosen.map(normalizeAnswer);
  return [item.parts, ...(item.accept ?? [])].find(parts =>
    parts.every((part, i) => normalizeAnswer(part) === normalized[i])
  ) ?? chosen;
}

export function responseText(item: ExerciseItem, response: string | number[]) {
  if (typeof response === "string") return response;
  if (!("parts" in item) || response.length !== item.parts.length) return "";
  return orderedParts(item, response).join(" ") + item.end;
}

export function correct(item: ExerciseItem, answer: string) {
  const response = normalizeAnswer(answer);
  if (normalizeAnswer(answerKey(item)) === response) return true;
  if ("parts" in item) {
    return (item.accept ?? []).some(parts => normalizeAnswer(parts.join(" ") + item.end) === response);
  }
  return "accept" in item && (item.accept ?? []).some(value => normalizeAnswer(value) === response);
}

// Groups stay small enough to drag on a phone. Keep every possible reviewed answer
// under the existing host limit, including typed text, global numbering and separators.
export function exercisePages({ template, items }: Template) {
  if (template === "build-sentence" || template === "flashcards") return items.map((_, index) => [index]);
  const promptLength = items.reduce((longest, item) => Math.max(longest, item.prompt.length), 0);
  const rowLength = promptLength + limits.word + String(items.length).length + REVIEW_SEPARATOR.length + 3;
  const limit = Math.min(template === "match-translations" ? 5 : 10, Math.floor(MAX_ANSWER / rowLength));
  const groups = Math.ceil(items.length / limit);
  return Array.from({ length: groups }, (_, group) => {
    const from = Math.ceil(group * items.length / groups);
    const to = Math.ceil((group + 1) * items.length / groups);
    return Array.from({ length: to - from }, (_, i) => from + i);
  });
}

export function reviewText(items: ExerciseItem[], indices: number[], answers: string[]) {
  return indices.filter(i => answers[i].trim())
    .map(i => `${i + 1}. ${items[i].prompt}${REVIEW_SEPARATOR}${answers[i].trim()}`).join("\n");
}
