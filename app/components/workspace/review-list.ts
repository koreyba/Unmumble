import type { ReviewBoard, ReviewBoardItem } from "@/lib/vocabulary/spaced-repetition";
import { matchesSearch, sortUpcomingItems } from "./repeat-format.ts";

export type ReviewFilter = "all" | "struggling";

export type PendingMove = {
  phraseId: string;
  /** The card in its new place, or null when it leaves Review for Learned. */
  item: ReviewBoardItem | null;
  fromDue: boolean;
};

export function selectReviewList(
  board: ReviewBoard | null,
  normalizedQuery: string,
  pendingMove: PendingMove | null,
) {
  const rawDueToday = board?.dueToday ?? [];
  const baseDueToday = pendingMove?.fromDue
    ? rawDueToday.filter((item) => item.phraseId !== pendingMove.phraseId)
    : rawDueToday;
  const rawUpcoming = [...(board?.problematic ?? []), ...(board?.upcoming ?? [])];
  const movedItem = pendingMove?.item;
  const baseUpcoming = pendingMove
    ? [...rawUpcoming.filter((item) => item.phraseId !== pendingMove.phraseId), ...(movedItem ? [movedItem] : [])]
    : rawUpcoming;

  const allDueToday = baseDueToday.filter((item) => matchesSearch(item, normalizedQuery));
  const allUpcoming = baseUpcoming.filter((item) => matchesSearch(item, normalizedQuery));
  const strugglingCount = allDueToday.filter((item) => item.problematic).length
    + allUpcoming.filter((item) => item.problematic).length;
  const allUnpracticed = (board?.unpracticed ?? [])
    .filter((item) => item.phraseId !== pendingMove?.phraseId && matchesSearch(item, normalizedQuery));
  const hasScheduled = allDueToday.length > 0 || allUpcoming.length > 0;
  const hasAny = hasScheduled || allUnpracticed.length > 0;
  return { allDueToday, allUpcoming, allUnpracticed, strugglingCount, hasScheduled, hasAny };
}

export function visibleUpcoming(
  items: ReviewBoardItem[], filter: ReviewFilter, expanded: boolean,
) {
  const matching = filter === "struggling" ? items.filter(item => item.problematic) : items;
  return expanded ? sortUpcomingItems(matching) : matching;
}
