import { z } from "zod";
import type { AiChatPublicMessage } from "../public-contracts.ts";
import { MAX_SOURCE, readExercise } from "./protocol.ts";
import { parseTemplate, themeSchema } from "./templates/model.ts";

type Attachment = NonNullable<ReturnType<typeof readExercise>>;
const change = z.strictObject({ restyle: themeSchema });

// Only a previous validated data template can be reused. Never copy or run earlier HTML.
function resolveStyle(exercise: Attachment, previous?: Attachment): Attachment {
  const { source } = exercise;
  if (!source?.startsWith("{") || !source.includes('"restyle"')) return exercise;
  let json: unknown;
  try { json = JSON.parse(source); } catch { return exercise; }
  const parsed = change.safeParse(json);
  if (!parsed.success) return exercise;
  const task = previous?.source && parseTemplate(previous.source);
  if (!task) return { ...exercise, source: null };
  const { restyle } = parsed.data;
  const theme = Object.keys(restyle).length ? { ...task.theme, ...restyle } : undefined;
  const updated = JSON.stringify({ ...task, theme });
  return { ...exercise, intro: exercise.intro || previous.intro, source: updated.length <= MAX_SOURCE ? updated : null };
}

export function savedExercises(messages: readonly AiChatPublicMessage[]) {
  const exercises = new Map<string, Attachment>();
  let latest = "";
  for (const message of messages) {
    if (message.role !== "assistant" || message.status !== "complete"
      || message.clientMessageId.startsWith("opening:")) continue;
    const exercise = readExercise(message.content);
    if (!exercise) continue;
    const resolved = resolveStyle(exercise, exercises.get(latest));
    exercises.set(message.id, resolved);
    if (resolved.source) latest = message.id;
  }
  return { exercises, latest };
}
