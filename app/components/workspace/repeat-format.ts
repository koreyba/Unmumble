import { LEARNED_INTERVAL_DAYS } from "../../../lib/vocabulary/contracts.ts";
import { calendarDaysBetween } from "../../../lib/vocabulary/page-filters.ts";
import type { Translate } from "../interface-language.tsx";
import type {
  PracticeRating,
  ReviewBoard,
  ReviewBoardItem,
  ReviewNewItem,
} from "../../../lib/vocabulary/spaced-repetition.ts";

export const MS_PER_DAY = 86_400_000;

export const ratingOptions: Array<{ value: PracticeRating; label: string; hint: string }> = [
  { value: "again", label: "repeat.ratingAgain", hint: "repeat.againHint" },
  { value: "hard", label: "repeat.ratingHard", hint: "repeat.hardHint" },
  { value: "good", label: "repeat.ratingGood", hint: "repeat.goodHint" },
  { value: "easy", label: "repeat.ratingEasy", hint: "repeat.easyHint" },
];

export function formatPast(
  t: Translate,
  iso: string,
  evaluatedAt: string,
  timeZone = "UTC",
): string {
  const pastMs = Date.parse(iso);
  const baseMs = Date.parse(evaluatedAt);
  if (!Number.isFinite(pastMs) || !Number.isFinite(baseMs)) return t("practice.time.today");
  const days = calendarDaysBetween(pastMs, baseMs, timeZone);
  if (days <= 0) return t("practice.time.today");
  return t("repeat.daysAgo", { count: days });
}

export function formatDue(
  t: Translate,
  iso: string,
  evaluatedAt: string,
  timeZone = "UTC",
  minimumDays = 0,
): string {
  const targetMs = Date.parse(iso);
  const baseMs = Date.parse(evaluatedAt);
  if (!Number.isFinite(targetMs) || !Number.isFinite(baseMs)) return t("practice.time.today");
  const days = Math.max(minimumDays, calendarDaysBetween(baseMs, targetMs, timeZone));
  if (days <= 0) return t("practice.time.today");
  if (days === 1) return t("repeat.tomorrow");
  return t("repeat.inDays", { count: days });
}

export function formatTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(ms);
}

export function ratingLabel(t: Translate, rating: PracticeRating): string {
  return t(ratingOptions.find((option) => option.value === rating)?.label ?? "repeat.ratingGood");
}

export function matchesSearch(item: ReviewBoardItem | ReviewNewItem, query: string): boolean {
  if (!query) return true;
  const hay = `${item.text} ${item.translation} ${item.context} ${item.practice?.lastErrorContext ?? ""}`.toLowerCase();
  return hay.includes(query);
}

export function findBoardItem(board: ReviewBoard | null, phraseId: string | null): ReviewBoardItem | null {
  if (!board || !phraseId) return null;
  return board.dueToday.find((item) => item.phraseId === phraseId)
    ?? board.problematic.find((item) => item.phraseId === phraseId)
    ?? board.upcoming.find((item) => item.phraseId === phraseId)
    ?? null;
}

/** Shows the meanings of a guest's sample cards in the interface language. */
export function translateExamples(board: ReviewBoard, t: Translate): ReviewBoard {
  if (!board.exampleIds) return board;
  const ids = new Set(board.exampleIds);
  const translate = (items: ReviewBoardItem[]) => items.map((item) =>
    ids.has(item.phraseId) ? { ...item, translation: t(item.translation) } : item);
  return {
    ...board,
    dueToday: translate(board.dueToday),
    problematic: translate(board.problematic),
    upcoming: translate(board.upcoming),
  };
}

export function predictNextReviewItem(
  item: ReviewBoardItem,
  rating: PracticeRating,
  evaluatedAt: string,
): ReviewBoardItem {
  const predictedDays = item.nextDays?.[rating];
  const nextReviewAt = typeof predictedDays === "number"
    ? new Date(Date.parse(evaluatedAt) + predictedDays * MS_PER_DAY).toISOString()
    : item.practice.nextReviewAt;
  return {
    ...item,
    practice: {
      ...item.practice,
      lastRating: rating,
      nextReviewAt,
    },
  };
}

/** Predicts the automatic move, so the card does not flash in Upcoming before the server answers. */
export function willMoveToLearned(
  item: ReviewBoardItem | ReviewNewItem,
  rating: PracticeRating,
  autoMoveToLearned: boolean,
): boolean {
  return autoMoveToLearned && rating !== "again" && (item.nextDays?.[rating] ?? 0) >= LEARNED_INTERVAL_DAYS;
}

/** Any first grade returns the card tomorrow, so adding a word to review needs no question. */
export const FIRST_REVIEW_RATING: PracticeRating = "good";

/** Shows a word just added to review as the scheduled card the server is about to return. */
export function predictFirstReviewItem(item: ReviewNewItem, evaluatedAt: string): ReviewBoardItem {
  return {
    ...item,
    practice: {
      practiceCount: 1,
      successCount: 1,
      failureCount: 0,
      ratings: { again: 0, hard: 0, good: 0, easy: 0, [FIRST_REVIEW_RATING]: 1 },
      lastRating: FIRST_REVIEW_RATING,
      lastErrorContext: "",
      lastPracticedAt: evaluatedAt,
      nextReviewAt: new Date(Date.parse(evaluatedAt) + MS_PER_DAY).toISOString(),
      retrievability: 0.9,
    },
  };
}

export function sortUpcomingItems(items: readonly ReviewBoardItem[]): ReviewBoardItem[] {
  return [...items].sort((a, b) =>
    a.practice.nextReviewAt.localeCompare(b.practice.nextReviewAt)
    || a.phraseId.localeCompare(b.phraseId));
}
