// One versioned attachment inside the existing canonical text message.
// Ordinary HTML, Markdown code fences and vocabulary openings are never runnable.
const FENCE = "```";
export const EXERCISE_MARKER = FENCE + "unmumble-v1";
export const MAX_SOURCE = 12_000;
export const MAX_ANSWER = 1_500;
export const ANSWER_PREFIX = "exercise-v1:";
export const REVIEW_SEPARATOR = " → ";

// Keep the tutor's HTML vocabulary identical to the worker's allowlist.
export const CUSTOM_STYLE = "<!--custom-style-->";
export const HTML_TAGS = [
  "div", "section", "p", "span", "b", "strong", "em", "i", "small", "mark", "code", "br",
  "h2", "h3", "h4", "ul", "ol", "li", "label", "input", "textarea", "button", "select", "option",
  "table", "thead", "tbody", "tr", "th", "td", "details", "summary", "hr",
];
export const HTML_ATTRIBUTES = [
  "class", "id", "style", "hidden", "disabled", "aria-label", "lang", "placeholder",
  "for", "value", "selected", "checked", "type",
];
export const CONTROL_TYPES = ["button", "text", "checkbox"];

export function readExercise(text: string) {
  const offset = text.indexOf(EXERCISE_MARKER);
  if (offset < 0 || (offset > 0 && text[offset - 1] !== "\n")) return null;
  const intro = text.slice(0, offset).trim();
  const invalid = { intro, source: null };
  const block = text.slice(offset).trimEnd();
  const end = block.indexOf(FENCE, EXERCISE_MARKER.length);
  if (intro.includes(FENCE) || !block.startsWith(EXERCISE_MARKER + "\n") || end < 0 || block[end - 1] !== "\n") {
    return invalid;
  }
  const source = block.slice(EXERCISE_MARKER.length + 1, end).trim();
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
