import type { PracticeRating, ReviewBoard, ReviewBoardItem, ReviewNewItem } from "@/lib/vocabulary/spaced-repetition";
import { getBrowserTimeZone } from "./practice-memory-client";
import { predictFirstReviewItem, predictNextReviewItem, willMoveToLearned } from "./repeat-format";
import type { RecentOutcome } from "./review-outcome";

/** An updated session gets its earlier grade back; a new one is deleted. */
export function undoRequest({ phraseId, eventId, debounced, previousEvent, nextEvent, movedToLearned }: RecentOutcome) {
  const timeZone = getBrowserTimeZone();
  const target = { phraseId, eventId, ...(timeZone ? { timeZone } : {}) };
  if (!debounced) return { method: "DELETE" as const, body: target };
  if (!previousEvent || !nextEvent) return null;
  return { method: "PATCH" as const, body: { ...target, ...previousEvent, expected: nextEvent, undoMove: movedToLearned } };
}

export function predictMove(
  board: ReviewBoard | null, item: ReviewBoardItem | ReviewNewItem, rating: PracticeRating, nowIso: string,
) {
  const wasInDue = Boolean(board?.dueToday.some((entry) => entry.phraseId === item.phraseId));
  const leavingDue = wasInDue && typeof item.nextDays?.[rating] === "number" && item.nextDays[rating] > 0;
  const predictedItem = item.practice
    ? predictNextReviewItem(item, rating, nowIso)
    : predictFirstReviewItem(item, nowIso);
  const leavingReview = willMoveToLearned(item, rating, Boolean(board?.autoMoveToLearned));
  const movingUp = leavingReview || (!wasInDue && item.practice !== null
    && Date.parse(predictedItem.practice.nextReviewAt) < Date.parse(item.practice.nextReviewAt));
  const move = !wasInDue || leavingDue
    ? { phraseId: item.phraseId, item: leavingReview ? null : predictedItem, fromDue: leavingDue }
    : null;
  return { move, movingUp, leavingReview };
}
