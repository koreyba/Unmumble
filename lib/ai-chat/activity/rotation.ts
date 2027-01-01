import type { ChatActivity } from "./contract.ts";
import { activityCopy, type ActivityPhrase } from "./copy.ts";

export const MIN_CAPTION_MS = 2_000;
const MAX_CAPTION_MS = 5_000;

/** Time left for this caption. A pending phase takes priority over another joke. */
export function captionDelay(elapsed: number, pending: boolean, rotate: boolean) {
  if (!pending && !rotate) return null;
  return Math.max(0, Math.ceil((pending ? MIN_CAPTION_MS : MAX_CAPTION_MS) - elapsed));
}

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

type PhraseQueue = ReturnType<typeof createPhraseQueue<ActivityPhrase>>;
export type ActivityRotation = ReturnType<typeof createActivityRotation>;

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
