import { z } from "zod";
import { REVIEW_SEPARATOR } from "../protocol.ts";
import { TEMPLATE_LIMITS as limits } from "./contract.ts";

export function normalizeAnswer(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").replace(/[‘’]/gu, "'").toLowerCase();
}

export const plain = (length: number) => z.string().trim().min(1).max(length).refine(s => !/[\r\n]/u.test(s));
export const word = plain(limits.word);
export const options = z.array(word).min(limits.minChoices).max(limits.maxChoices)
  .refine(list => new Set(list.map(normalizeAnswer)).size === list.length);
const label = plain(limits.phrase);
const text = plain(600);
const when = z.union([z.enum(["always", "wrong", "correct", "checked"]), z.number().int().min(1).max(99)]).optional();
const answer = word.optional();
const field = z.discriminatedUnion("type", [
  z.object({type:z.literal("text"), text, when}),
  z.object({type:z.literal("reveal"), label, text, when}),
  z.object({type:z.literal("input"), label, answer, when}),
  z.object({type:z.literal("choice"), label, answer, when, options}),
  z.object({type:z.literal("scale"), label, max:z.number().int().min(2).max(10).default(5), when}),
]).refine(f => f.type !== "choice" || !f.answer || f.options.includes(f.answer));

// Only explicitly named fields become disclosures. Never infer visible
// content from stray metadata such as an answer at the top level.
export const fields = z.preprocess(value => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  if ("type" in value) return [value];
  return Object.entries(value).map(([label, text]) => ({type:"reveal", label, text}));
}, z.array(field).min(1));
export type Field = z.infer<typeof field>;
export type ResultMark = "yes" | "no" | undefined;
export type Outcome = { mark: ResultMark; misses: number; pendingMiss?: boolean };
export type FieldValue = Outcome & { value: string };
export type FieldValues = Record<number, FieldValue>;

// Live typing can show feedback, but only spend one attempt when the learner
// leaves the field. A partial word must never lock a one-attempt question.
export function grade(misses: number, passed: boolean | undefined, typing = false): Outcome {
  const mark = passed === undefined ? undefined : passed ? "yes" : "no";
  return {mark, misses:misses + (mark === "no" && !typing ? 1 : 0), pendingMiss:typing && mark === "no"};
}

export function editField(previous: FieldValue | undefined, value: string, answer?: string, typing = false): FieldValue {
  if (previous?.value === value && (previous.mark || !answer)) return previous;
  const passed = answer && value.trim() ? normalizeAnswer(value) === normalizeAnswer(answer) : undefined;
  return {value, ...grade(previous?.misses ?? 0, passed, typing)};
}

function visibleField({when}: Field, {mark, misses}: Outcome) {
  if (typeof when === "number") return misses >= when;
  if (when === "wrong") return mark === "no";
  if (when === "correct") return mark === "yes";
  if (when === "checked") return !!mark;
  return true;
}

// Inside a template all conditions refer to its question. In a free layout
// use the preceding keyed control. Rendering and review use this same list.
export function shownFields(list: Field[], values: FieldValues, parent?: Outcome) {
  const shown: {field: Field; index: number}[] = [];
  let outcome = parent;
  for (const [index, field] of list.entries()) {
    if (!visibleField(field, outcome ?? {mark:undefined,misses:0})) continue;
    shown.push({field,index});
    if (!parent && "answer" in field && field.answer) outcome = values[index];
  }
  return shown;
}

// Take the visible questions before grading. A follow-up unlocked by this
// check belongs to the next round, and unchanged answers cost no more tries.
export function pendingFields(list: Field[], values: FieldValues, parent?: Outcome) {
  return shownFields(list, values, parent).flatMap(({field, index}) => {
    if (!("answer" in field) || !field.answer || values[index]?.mark) return [];
    return [{index, answer:field.answer, value:values[index]?.value ?? ""}];
  });
}

export function checkFields(values: FieldValues, pending: ReturnType<typeof pendingFields>): FieldValues {
  const next = {...values};
  for (const {index, answer, value} of pending) {
    if (!value.trim()) continue;
    next[index] = editField(values[index], value, answer);
  }
  return next;
}

// Local ratings, hints and keys never enter the review. Reserve space for
// the longest possible response, even if the field is currently hidden.
export function fieldBudget(list: Field[]) {
  return list.reduce((sum, f) => f.type === "input" || f.type === "choice"
    ? sum + f.label.length + limits.word + REVIEW_SEPARATOR.length + 8 : sum, 0);
}

export function fieldAnswers(list: Field[], values: FieldValues, parent?: Outcome) {
  return shownFields(list, values, parent).flatMap(({field:f, index}) => {
    const value = values[index]?.value.trim();
    if (!value || (f.type !== "input" && f.type !== "choice")) return [];
    return [f.label + REVIEW_SEPARATOR + value];
  });
}
