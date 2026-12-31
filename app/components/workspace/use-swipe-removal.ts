import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { Phrase, RemovalSnapshot } from "./model";

export const UNDO_MS = 3000;

/** Hide swiped rows until Undo expires, keeping translations and examples intact. */
export function useSwipeRemoval(all: Phrase[], boardEvaluatedAt: string | undefined, remove: (batch: RemovalSnapshot[]) => Promise<void>) {
  const [pending, setPending] = useState<RemovalSnapshot[]>([]);
  const [deleting, setDeleting] = useState<Phrase[]>([]);
  const phrases = useMemo(() => {
    if (!pending.length && !deleting.length) return all;
    const hidden = new Set([...pending, ...deleting].map(item => item.id));
    return all.filter(item => !hidden.has(item.id));
  }, [all, pending, deleting]);

  const commit = useEffectEvent(async () => {
    // Only delete entries that still match the version that was swiped.
    const batch = pending.filter(item => all.some(current =>
      current.id === item.id && current.status === item.status && current.updated_at === item.updated_at
    ));
    setPending([]);
    if (!batch.length) return;
    setDeleting(current => [...current, ...batch]);
    try {
      await remove(batch);
    } finally {
      setDeleting(current => current.filter(item => !batch.includes(item)));
    }
  });

  useEffect(() => {
    if (!pending.length) return;
    // Rapid swipes share a single Undo window starting at the last swipe.
    const finish = () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", finish);
      void commit();
    };
    const timer = window.setTimeout(finish, UNDO_MS);
    window.addEventListener("pagehide", finish);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", finish);
    };
  }, [pending]);

  return {
    phrases,
    pending,
    queueRemoval: (phrase: Phrase) => setPending(current =>
      current.some(item => item.id === phrase.id) ? current : [...current, { ...phrase, boardEvaluatedAt }]),
    undoRemoval: (phrase?: Phrase) => setPending(current =>
      phrase ? current.filter(item => item.id !== phrase.id) : []),
  };
}
