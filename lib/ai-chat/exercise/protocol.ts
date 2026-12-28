import type { AiChatPublicMessage } from "../public-contracts.ts";

// One versioned attachment inside the existing canonical text message.
// Ordinary HTML, Markdown code fences and vocabulary openings are never runnable.
const FENCE = "```";
const MARKER = FENCE + "unmumble-v1";
export const MAX_SOURCE = 12_000;
export const MAX_ANSWER = 1_500;
export const ANSWER_PREFIX = "exercise-v1:";

export function readExercise(text: string) {
  const offset = text.indexOf(MARKER);
  if (offset < 0 || (offset > 0 && text[offset - 1] !== "\n")) return null;
  const intro = text.slice(0, offset).trim();
  const invalid = { intro, source: null };
  const block = text.slice(offset).trimEnd();
  const end = block.indexOf(FENCE, MARKER.length);
  if (intro.includes(FENCE) || !block.startsWith(MARKER + "\n") || end < 0 || block[end - 1] !== "\n") {
    return invalid;
  }
  const source = block.slice(MARKER.length + 1, end).trim();
  if (!source || source.length > MAX_SOURCE) return invalid;
  const after = block.slice(end + FENCE.length);
  if (!after) return { intro, source };
  // Only data templates can have a follow-up. Custom code must still be final.
  if (!source.startsWith("{") || !after.startsWith("\n") || after.includes(FENCE)) return invalid;
  return { intro: [intro, after.trim()].filter(Boolean).join("\n\n"), source };
}

export function isExerciseAnswer(id?: string) {
  return Boolean(id?.startsWith(ANSWER_PREFIX));
}

export function savedExercises(messages: readonly AiChatPublicMessage[]) {
  const exercises = new Map<string, NonNullable<ReturnType<typeof readExercise>>>();
  let latest = "";
  for (const message of messages) {
    if (message.role !== "assistant" || message.status !== "complete"
      || message.clientMessageId.startsWith("opening:")) continue;
    const exercise = readExercise(message.content);
    if (exercise) exercises.set(message.id, exercise);
    if (exercise?.source) latest = message.id;
  }
  return { exercises, latest };
}

export function exerciseAnswerId(sourceId: string) {
  return ANSWER_PREFIX + sourceId + ":" + crypto.randomUUID();
}

export function exerciseSourceId(id: string) {
  return isExerciseAnswer(id) ? id.split(":")[1] : null;
}

export type ExerciseAction = { id: string; fields: Record<string, string> };
export type ExerciseRequest = { source: string } | ExerciseAction;
export type ExerciseNode = string | {
  tag: string;
  id: string;
  attrs: Record<string, string>;
  style: Record<string, string>;
  children: ExerciseNode[];
};
export type ExerciseUpdate = {
  nodes?: ExerciseNode[];
  text?: Record<string, string>;
  hidden?: Record<string, boolean>;
  disabled?: Record<string, boolean>;
  answer?: string;
};
