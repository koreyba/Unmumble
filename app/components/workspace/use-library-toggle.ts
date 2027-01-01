import { useEffect, useRef, useState } from "react";
import { requestPhraseSave } from "@/lib/pending-save";
import { cardMove } from "./card-move";
import type { Phrase, PhraseStatus } from "./model";
import { deletePhrase, updateStatus } from "./phrase-commands";
import { UNDO_MS } from "./use-swipe-removal";
import type { WorkspaceData } from "./use-workspace-data";

export function useLibraryToggle({ viewer, allPhrases, accountFetch, isCurrentAccount, setPhrases, setError, loadAccount }: WorkspaceData) {
  const [pending, setPending] = useState<string[]>([]);
  const [previous, setPrevious] = useState<Phrase | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    if (!previous) return;
    const timer = window.setTimeout(() => setPrevious(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [previous]);

  async function changeStatus(id: string, status: PhraseStatus, undo = false) {
    const phrase = allPhrases.find(item => item.id === id);
    if (!phrase || phrase.source_type !== "preset" || pending.includes(id)) return;
    if (!viewer) {
      if (status === "to_learn") requestPhraseSave(phrase.text);
      return;
    }

    // Other rows stay interactive. Only the most recent tap can offer Undo.
    const request = ++latest.current;
    setPending(current => [...current, id]);
    setPrevious(null);
    setError("");
    try {
      // The queue is sorted by the move timestamp. Restore the original position too.
      const position = undo && status !== "pick" ? previous?.updated_at : undefined;
      // Check the saved status and version inside the write, just like a Practice swipe.
      const result = status === "pick"
        ? await deletePhrase(accountFetch, phrase, true, () => { void loadAccount(viewer); })
        : await updateStatus(accountFetch, id, status, position);
      if (!isCurrentAccount()) return;
      setPhrases(cardMove(phrase, status).confirm(result));
      if (!undo && request === latest.current) setPrevious(phrase);
    } catch (reason) {
      if (!isCurrentAccount()) return;
      // A conflict can reload a different queue. Never replay Undo against that new version.
      setError(reason instanceof Error ? reason.message : "practice.statusError");
    } finally {
      setPending(current => current.filter(item => item !== id));
    }
  }

  function undo() {
    if (previous) void changeStatus(previous.id, previous.status, true);
  }

  return { changeStatus, pending, previous, undo };
}
