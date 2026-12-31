import { localDayBoundsIso, localDateOf, localDayWindows } from "./page-filters.ts";
import { clampLimit, compareBinary, PRACTICE_READ_LIMIT, type PracticeRating } from "./fsrs-engine.ts";
import type { PracticeReviewCategory } from "./review-board.ts";
import { readUpcoming } from "./upcoming-queries.ts";

const DEFAULT_UPCOMING_DAYS = 7;

export type UpcomingReviewCursor = {
  nextReviewAt: string;
  phraseId: string;
};

type UpcomingReviewDay = {
  day: number;
  date: string;
  total: number;
  learning: number;
  learned: number;
};

type UpcomingReviewCard = {
  phraseId: string;
  text: string;
  category: PracticeReviewCategory;
  translation: string;
  date: string;
  nextReviewAt: string;
  lastRating: PracticeRating;
};

/**
 * Lists practiced cards of one category (learning by default, because learned
 * cards are out of review) by the local day they become due, from `fromDay` to
 * `toDay` inclusive (1 is tomorrow). Cards already due today are only counted,
 * because getReviewCandidates returns them.
 */
export async function getUpcomingReviews(
  db: D1Database,
  userId: string,
  options: {
    fromDay?: number;
    toDay?: number;
    category?: PracticeReviewCategory;
    limit?: number;
    cursor?: UpcomingReviewCursor;
    now?: Date;
    timeZone?: string;
  } = {},
): Promise<{
  evaluatedAt: string;
  timeZone: string;
  dueToday: number;
  days: UpcomingReviewDay[];
  cards: UpcomingReviewCard[];
  nextCursor: UpcomingReviewCursor | null;
  hasMore: boolean;
}> {
  const {
    fromDay = 1,
    toDay = fromDay + DEFAULT_UPCOMING_DAYS - 1,
    category = "learning",
    cursor,
    now = new Date(),
    timeZone = "UTC",
  } = options;
  const limit = clampLimit(options.limit, PRACTICE_READ_LIMIT);
  const today = localDayBoundsIso(timeZone, now);
  const windows = localDayWindows(timeZone, now, fromDay, toDay);
  const { counts, rows, wide } = await readUpcoming(db, userId, category, today, windows, limit, cursor);
  const totals = new Map(counts.map(item => [item.bucket, item.total]));
  const dueToday = counts.find(item => item.bucket === 0)?.due ?? 0;
  const carry = (totals.get(0) ?? 0) - dueToday;
  const days = windows.flatMap(({ day, date }, index) => {
    const total = (totals.get(index + 1) ?? 0) + (day === 1 ? carry : 0);
    return total ? [{ day, date, total, learning: 0, learned: 0, [category]: total }] : [];
  });

  const compareCards = (a: UpcomingReviewCursor, b: UpcomingReviewCursor) =>
    compareBinary(a.nextReviewAt, b.nextReviewAt) || compareBinary(a.phraseId, b.phraseId);
  if (wide) rows.sort(compareCards);
  const remaining = wide && cursor ? rows.filter(card => compareCards(card, cursor) > 0) : rows;
  const cards = remaining.slice(0, limit).map(({ phraseId, text, translation, nextReviewAt, lastRating }) => ({
    phraseId, text, category, translation,
    date: localDateOf(nextReviewAt < today.endIso ? today.endIso : nextReviewAt, timeZone),
    nextReviewAt, lastRating,
  }));
  const hasMore = remaining.length > cards.length;
  const last = cards.at(-1);

  return {
    evaluatedAt: now.toISOString(),
    timeZone,
    dueToday,
    days,
    cards,
    nextCursor: hasMore && last ? { nextReviewAt: last.nextReviewAt, phraseId: last.phraseId } : null,
    hasMore,
  };
}
