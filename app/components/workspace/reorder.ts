import type { PracticeTimeReorderUpdate as Update } from "@/lib/practice-time-groups";
import type { Phrase } from "./model";

type ReorderResult = { error?: string; updated_at?: string; reorders?: Update[] };

export function practiceReorder(phrases: Phrase[], updates: Update[]) {
  const originals = new Map(phrases.map(item => [item.id, item]));
  const entries = updates.map(update => {
    const original = originals.get(update.id)!;
    return { ...update, status: original.status, previous_updated_at: original.updated_at };
  });
  const byId = new Map(entries.map(move => [move.id, move]));

  // The move owns the timestamp only. Preserve edits and later moves even if
  // their responses arrived before this request completed.
  function settle(result?: ReorderResult) {
    const confirmed = new Map(result?.reorders?.map(item => [item.id, item.updated_at]));
    return (current: Phrase[]) => current.map(item => {
      const move = byId.get(item.id);
      if (!move || item.status !== move.status || item.updated_at !== move.updated_at) return item;
      const updated_at = result
        ? confirmed.get(item.id) ?? result.updated_at ?? move.updated_at
        : move.previous_updated_at;
      return item.updated_at === updated_at ? item : { ...item, updated_at };
    });
  }

  return {
    apply: (current: Phrase[]) => current.map(item => {
      const move = byId.get(item.id);
      return move && item.status === move.status && item.updated_at === move.previous_updated_at
        ? { ...item, updated_at: move.updated_at }
        : item;
    }),
    rollback: settle(),
    async save(onConflict: () => void, accountFetch = fetch) {
      const response = await accountFetch("/api/phrases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entries.length === 1 ? entries[0] : { reorders: entries }),
      });
      const result = await response.json() as ReorderResult;
      if (response.status === 409) onConflict();
      if (!response.ok) throw new Error(result.error || "Could not update the phrase status.");
      return settle(result);
    },
  };
}
