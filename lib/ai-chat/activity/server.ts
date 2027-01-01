import { EXERCISE_MARKER } from "../exercise/protocol.ts";
import type { ChatActivity } from "./contract.ts";

function toolActivity(name: string): ChatActivity {
  switch (name) {
    case "list_phrases":
    case "get_phrase":
    case "list_examples":
      return "vocabulary";
    case "get_vocabulary_stats":
    case "get_review_candidates":
    case "get_upcoming_reviews":
    case "get_practice_history":
      return "progress";
    default:
      return "tool";
  }
}

/** Recognise the first fenced block across chunks. Retain at most a marker and a newline. */
function exerciseDetector() {
  let tail = "";
  let state: "intro" | "exercise" | "done" = "intro";
  return (delta: string) => {
    if (state === "done") return false;
    let text = tail + delta;
    const fence = "```";
    if (state === "intro") {
      const offset = text.indexOf(fence);
      if (offset < 0) {
        tail = text.slice(-3);
        return false;
      }
      const line = text.slice(offset);
      const opening = EXERCISE_MARKER + "\n";
      if (text[offset - 1] !== "\n" || (!opening.startsWith(line) && !line.startsWith(opening))) {
        state = "done";
        return false;
      }
      if (line.length < opening.length) {
        tail = "\n" + line;
        return false;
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
      if (feedback || phase === "exercise") return;
      phase = active ? "thinking" : "waiting";
      publish();
    },
    // The chat executor serializes actual calls, even when the model requests a batch.
    onTool(name: string | null) {
      tool = name === null ? null : toolActivity(name);
      phase = idle;
      publish();
    },
    text(delta: string) {
      // Canonical messages trim each step and join nonempty steps on fresh lines.
      const text = firstText ? delta.trimStart() : delta;
      if (!text) return;
      const normalized = (firstText ? "\n" : "") + text.replace(/\r\n?/gu, "\n");
      firstText = false;
      if (inExercise(normalized)) phase = "exercise";
      else if (text.trim()) phase = "writing";
      publish();
    },
    finishing() {
      phase = "finishing";
      publish();
    },
  };
}

export type ChatActivityReporter = ReturnType<typeof createChatActivity>;
