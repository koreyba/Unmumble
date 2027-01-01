import { z } from "zod";
import { MAX_ANSWER, MAX_SOURCE, REVIEW_SEPARATOR } from "../protocol.ts";
import { TEMPLATE_LIMITS as limits, type TemplateId } from "./contract.ts";
import { fieldBudget, fields, normalizeAnswer, options, plain, word, type Field } from "./fields.ts";
export { normalizeAnswer } from "./fields.ts";

const additions = { fields: fields.optional() };
const phrase = plain(limits.phrase);
const hint = plain(limits.hint).optional();
const gap = phrase.refine(s => /^[^_]*___[^_]*$/u.test(s));
const choice = z.object({
  ...additions,
  prompt: gap,
  answer: word,
  options,
}).refine(({answer, options}) => options.includes(answer));
const input = z.object({
  ...additions,
  prompt: gap,
  answer: word,
  accept: z.array(word).max(limits.alternatives).optional(),
  hint,
});
const pair = z.object({
  ...additions, prompt: word, answer: word,
});
const flashcard = z.object({
  ...additions,
  prompt: phrase, answer: phrase, transcription: phrase.optional(), example: phrase.optional(),
});
const fragments = z.array(plain(limits.part).refine(part => !/[.!?]$/u.test(part)))
  .min(limits.minParts).max(limits.maxParts)
  .refine(parts => parts.join(" ").length <= limits.phrase);
const signature = (parts: string[]) =>
  JSON.stringify(parts.map(normalizeAnswer).sort((a, b) => a.localeCompare(b, "en")));
const sentence = z.object({
  ...additions,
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
const heading = { title: plain(limits.phrase).optional(), theme: themeSchema.optional() };
const section = { ...heading, immediateFeedback: z.boolean().optional() };
const envelope = z.object({
  ...section, ...additions, template: z.string(), items: z.array(z.unknown()).min(1),
  maxAttempts: z.number().int().min(1).max(99).optional(),
});
export type Template = Omit<z.infer<typeof envelope>, "template" | "items"> & {
  template: TemplateId; items: ExerciseItem[];
};

export function rowFields(task: Template, item: ExerciseItem): Field[] {
  return [...(task.fields ?? []), ...(item.fields ?? [])];
}

function reviewBudget(task: Template, item: ExerciseItem) {
  const size = task.template === "build-sentence" ? limits.phrase + 1 : limits.word;
  return item.prompt.length + size + String(task.items.length).length + REVIEW_SEPARATOR.length + 3
    + fieldBudget(rowFields(task, item));
}

// Unknown metadata is stripped by z.object. Never forward raw keys to the DOM,
// treat a JSON object as code, or accept an embedded program as a data field.
function readData(source: string): unknown {
  if (source.length > MAX_SOURCE) return null;
  try {
    return JSON.parse(source, (key, value) => {
      if (/^(?:html|script|onclick|onload|onerror|dangerouslySetInnerHTML|__proto__|constructor|prototype)$/iu.test(key)) {
        throw new Error("Reserved exercise key");
      }
      return value;
    });
  } catch { return null; }
}

function templateFrom(data: unknown): Template | null {
  const parsed = envelope.safeParse(data);
  if (!parsed.success || !Object.hasOwn(schemas, parsed.data.template)) return null;
  const template = parsed.data.template as TemplateId;
  const result = schemas[template].array().safeParse(parsed.data.items);
  if (!result.success) return null;
  const task = { ...parsed.data, template, items: result.data };
  if (task.maxAttempts && !template.startsWith("gap-")) return null;
  if (task.items.some(item => reviewBudget(task, item) > MAX_ANSWER)) return null;
  return task;
}

export function parseTemplate(source: string) {
  return templateFrom(readData(source));
}

const form = z.object({ ...section, fields }).refine(section =>
  fieldBudget(section.fields) <= MAX_ANSWER && section.fields.some(f => !f.when || f.when === "always"));
const collection = z.object({ ...heading, sections:z.array(z.unknown()).min(1) });
export type FieldSection = z.infer<typeof form>;
export type Section = Template | FieldSection;
export type Activity = { title?: string; theme?: ExerciseTheme; sections: Section[] };

function readSection(data: unknown): Section | null {
  if (!data || typeof data !== "object" || "sections" in data) return null;
  if ("template" in data || "items" in data) return templateFrom(data);
  return form.safeParse(data).data ?? null;
}

// A plain v1 template is a one-section activity. Sections are deliberately flat.
export function parseActivity(source: string): Activity | null {
  const data = readData(source);
  if (!data || typeof data !== "object") return null;
  if (!("sections" in data)) {
    const single = readSection(data);
    return single ? { sections: [single] } : null;
  }
  if ("template" in data || "items" in data || "fields" in data) return null;
  const parsed = collection.safeParse(data);
  if (!parsed.success) return null;
  const sections: Section[] = [];
  for (const raw of parsed.data.sections) {
    const section = readSection(raw);
    if (!section) return null;
    sections.push(section);
  }
  return { ...parsed.data, sections };
}

export function answerKey(item: ExerciseItem) {
  return "parts" in item ? item.parts.join(" ") + item.end : item.answer;
}

// A moved chunk may need different capitalization. Only use the spelling of
// a complete accepted order, keeping the learner's actual sequence on a miss.
export function orderedParts(item: Extract<ExerciseItem, { parts: string[] }>, order: number[], useAcceptedSpelling = true) {
  const chosen = order.map(i => item.parts[i]);
  if (!useAcceptedSpelling || order.length !== item.parts.length) return chosen;
  const normalized = chosen.map(normalizeAnswer);
  return [item.parts, ...(item.accept ?? [])].find(parts =>
    parts.every((part, i) => normalizeAnswer(part) === normalized[i])
  ) ?? chosen;
}

export function responseText(item: ExerciseItem, response: string | number[], useAcceptedSpelling = true) {
  if (typeof response === "string") return response;
  if (!("parts" in item) || response.length !== item.parts.length) return "";
  return orderedParts(item, response, useAcceptedSpelling).join(" ") + item.end;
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
export function exercisePages(task: Template) {
  const { template, items } = task;
  if (template === "build-sentence" || template === "flashcards") return items.map((_, index) => [index]);
  const rowLength = Math.max(...items.map(item => reviewBudget(task, item)));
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
