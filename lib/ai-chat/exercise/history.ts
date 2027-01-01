import { splitAudio } from "../../chat-audio/contract.ts";
import { z } from "zod";
import type { AiChatPublicMessage } from "../public-contracts.ts";
import { MAX_SOURCE, readExercise } from "./protocol.ts";
import { parseActivity, themeSchema } from "./templates/model.ts";

type Attachment = NonNullable<ReturnType<typeof readExercise>> & { inheritedAudio?: boolean };
const change = z.strictObject({ restyle: themeSchema });

// Only a previous validated data template can be reused. Never copy or run earlier HTML.
function resolveStyle(exercise: Attachment, previous?: Attachment): Attachment {
  const { source } = exercise;
  if (!source?.startsWith("{") || !source.includes('"restyle"')) return exercise;
  let json: unknown;
  try { json = JSON.parse(source); } catch { return exercise; }
  const parsed = change.safeParse(json);
  if (!parsed.success) return exercise;
  if (!previous?.source) return { ...exercise, source: null };
  const { audio, exercise: activitySource } = splitAudio(previous.source);
  const activity = activitySource && parseActivity(activitySource);
  if (!activity) return { ...exercise, source: null };
  const task = activity.sections.length === 1 && !activity.title && !activity.theme ? activity.sections[0] : activity;
  const { restyle } = parsed.data;
  const theme = Object.keys(restyle).length ? { ...task.theme, ...restyle } : undefined;
  const updated = JSON.stringify({ ...task, theme, audio });
  return {
    ...exercise, intro: exercise.intro || previous.intro,
    source: updated.length <= MAX_SOURCE ? updated : null,
    ...(audio && { inheritedAudio: true }),
  };
}

type SavedMessage = Pick<AiChatPublicMessage, "id" | "role" | "content" | "clientMessageId" | "status">;
export function savedExercises(messages: readonly SavedMessage[]) {
  const exercises = new Map<string, Attachment>();
  let latest = "";
  let latestActivity = "";
  for (const message of messages) {
    if (message.role !== "assistant" || message.status !== "complete"
      || message.clientMessageId.startsWith("opening:")) continue;
    const exercise = readExercise(message.content);
    if (!exercise) continue;
    const resolved = resolveStyle(exercise, exercises.get(latestActivity));
    exercises.set(message.id, resolved);
    if (!resolved.source) continue;
    // A standalone passage can be revised without replacing the open exercise.
    const { audio, exercise: activity } = splitAudio(resolved.source);
    if (activity) latestActivity = message.id;
    if (activity || (audio && "text" in audio)) latest = message.id;
  }
  return { exercises, latest, latestActivity };
}

// The repository already scopes this window to completed turns in the owner's
// conversation. Resolve style-only replies exactly as the client does.
export function latestExerciseSource(history: readonly Omit<SavedMessage, "status">[]) {
  const { exercises, latest } = savedExercises(history.map(row => ({...row, status: "complete"})));
  return exercises.get(latest)?.source ?? undefined;
}
