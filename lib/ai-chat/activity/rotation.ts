import type { ChatActivity } from "./contract.ts";
import { activityCopy, type ActivityPhrase } from "./copy.ts";

export const ACTIVITY_CAPTION_MS = 3_000;

// Incremental Fisher–Yates. Only the prefix [0, remaining) is still available.
export function createPhraseQueue<T>(phrases: readonly [T, ...T[]], random = Math.random) {
  const items = [...phrases];
  let remaining = items.length;
  let index = Math.floor(random() * remaining);

  return {
    peek: () => items[index],
    markShown(phrase: T) {
      // A repeated React effect must not consume a second choice.
      if (items[index] !== phrase || items.length === 1) return;
      remaining--;
      items[index] = items[remaining];
      items[remaining] = phrase;
      if (remaining === 0) {
        // The last draw ended in slot zero. Exclude it for just the first draw.
        remaining = items.length;
        index = 1 + Math.floor(random() * (remaining - 1));
      } else {
        index = Math.floor(random() * remaining);
      }
    },
  };
}

export type PhraseQueue = ReturnType<typeof createPhraseQueue<ActivityPhrase>>;

/** One instance per open chat. Allocate a phase's queue only when first used. */
export function createActivityRotation() {
  const queues = new Map<ChatActivity, PhraseQueue>();
  return (phase: ChatActivity) => {
    let queue = queues.get(phase);
    if (!queue) {
      queue = createPhraseQueue<ActivityPhrase>(activityCopy[phase]);
      queues.set(phase, queue);
    }
    return queue;
  };
}
