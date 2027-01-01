import { VOCABULARY_BULK_ENTRY_LIMIT } from "../../vocabulary/mutation-plans/contracts.ts";
import { EXERCISE_MARKER } from "../exercise/protocol.ts";
import type { ChatActivity } from "./contract.ts";

// Most tools do a short local lookup or write. Only opt in work that can require
// external translation or multiple save batches. Never time a call or delay the reply.
function toolActivity(name: string | null, input?: Record<string, unknown>): ChatActivity | null {
  if (name !== "add_phrases" || !Array.isArray(input?.phrases)) return null;
  const rows = input.phrases.filter(row => typeof row?.text === "string" && row.text.trim());
  return rows.length > VOCABULARY_BULK_ENTRY_LIMIT || rows.some(row => !row.translation) ? "tool" : null;
}

/** Recognise the first fenced block across chunks. Retain at most a marker and a newline. */
function exerciseDetector() {
  let tail = "";
  let state: "intro" | "exercise" | "done" = "intro";
  return (delta: string, newStep: boolean) => {
    if (state === "done") return false;
    // A new step starts on a fresh line. Its opening marker may arrive one byte at a time.
    if (newStep && state === "intro") tail = "";
    let text = tail + delta;
    const fence = "```";
    if (state === "intro") {
      const offset = text.indexOf(fence);
      if (offset < 0) {
        tail = text.slice(-3);
        // A split opening marker alone should never flash the writing cue.
        return text === "\n`" || text === "\n``" ? null : false;
      }
      const line = text.slice(offset);
      const opening = EXERCISE_MARKER + "\n";
      if (text[offset - 1] !== "\n" || (!opening.startsWith(line) && !line.startsWith(opening))) {
        state = "done";
        return false;
      }
      if (line.length < opening.length) {
        tail = "\n" + line;
        return offset === 1 ? null : false;
      }
      state = "exercise";
      text = line.slice(opening.length - 1);
    }
    const end = text.indexOf("\n" + fence);
    if (end < 0) {
      tail = text.slice(-3);
      return true;
    }
    state = "done";
    return !text.slice(end + 4).trim();
  };
}

/** One instance per live attempt. Only the current activity survives a slow connection. */
export function createChatActivity(feedback: boolean) {
  const idle = feedback ? "checking" : "waiting";
  let phase: ChatActivity = idle;
  let tool: ChatActivity | null = null;
  let last: ChatActivity | undefined;
  let send: ((activity: ChatActivity) => void) | undefined;
  const inExercise = exerciseDetector();
  let firstText = true;

  function publish() {
    const current = tool ?? phase;
    if (!send || current === last) return;
    last = current;
    // A disconnected status listener must never interrupt the executing tool.
    try { send(current); } catch { send = undefined; }
  }

  return {
    connect(listener: (activity: ChatActivity) => void) {
      send = listener;
      publish();
    },
    disconnect() { send = undefined; },
    step() {
      firstText = true;
      phase = idle;
      publish();
    },
    reasoning(active: boolean) {
      if (feedback || phase === "exercise" || (!active && phase !== "thinking")) return;
      phase = active ? "thinking" : "waiting";
      publish();
    },
    // The chat executor serializes actual calls, even when the model requests a batch.
    onTool(name: string | null, input?: Record<string, unknown>) {
      tool = toolActivity(name, input);
      phase = idle;
      publish();
    },
    text(delta: string) {
      // Canonical messages trim each step and join nonempty steps on fresh lines.
      const text = firstText ? delta.trimStart() : delta;
      if (!text) return;
      const normalized = (firstText ? "\n" : "") + text.replace(/\r\n?/gu, "\n");
      const exercise = inExercise(normalized, firstText);
      firstText = false;
      if (exercise === null) return;
      if (exercise) phase = "exercise";
      else if (text.trim()) phase = "writing";
      publish();
    },
  };
}

export type ChatActivityReporter = ReturnType<typeof createChatActivity>;
