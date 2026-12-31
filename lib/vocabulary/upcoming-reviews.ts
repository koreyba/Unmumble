import { vocabularyCategoryFromStatus, type VocabularyStatus } from "./contracts.ts";
import { calendarDaysBetween, localDateOf, localDayBoundsIso } from "./page-filters.ts";
import { clampLimit, compareBinary, PRACTICE_READ_LIMIT, type PracticeRating } from "./fsrs-engine.ts";
import { isDueToday, type PracticeReviewCategory } from "./review-board.ts";
import { practicedRowsQuery } from "./review-queries.ts";
import { rowToState, type CandidateRow } from "./review-rows.ts";

const DEFAULT_UPCOMING_DAYS = 7;
const REVIEW_STATUSES: Record<PracticeReviewCategory, readonly VocabularyStatus[]> = {
  learning: ["learning_now"],
  learned: ["learnt", "learned"],
};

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
  const { results } = await practicedRowsQuery(db, userId, REVIEW_STATUSES[category], {
    dueBefore: localDayBoundsIso(timeZone, now, toDay).endIso,
  }).all<CandidateRow>();

  let dueToday = 0;
  const days = new Map<number, UpcomingReviewDay>();
  const upcoming: UpcomingReviewCard[] = [];

  for (const row of results) {
    const mappedCategory = vocabularyCategoryFromStatus(row.status);
    if (mappedCategory === "to_learn") continue;
    const state = rowToState(row);
    if (isDueToday(state, today)) {
      dueToday += 1;
      continue;
    }
    // A card practiced today can fall due before midnight on a 25h day. It is next offered tomorrow.
    const dueAt = state.next_review_at < today.endIso ? today.endIso : state.next_review_at;
    const day = calendarDaysBetween(now.getTime(), Date.parse(dueAt), timeZone);
    if (day < fromDay) continue;
    const date = localDateOf(dueAt, timeZone);
    const summary = days.get(day) ?? { day, date, total: 0, learning: 0, learned: 0 };
    summary.total += 1;
    summary[mappedCategory] += 1;
    days.set(day, summary);
    upcoming.push({
      phraseId: row.phrase_id,
      text: row.text,
      category: mappedCategory,
      translation: row.translation,
      date,
      nextReviewAt: state.next_review_at,
      lastRating: state.last_rating,
    });
  }

  const compareCards = (a: UpcomingReviewCursor, b: UpcomingReviewCursor) =>
    compareBinary(a.nextReviewAt, b.nextReviewAt) || compareBinary(a.phraseId, b.phraseId);
  upcoming.sort(compareCards);
  const remaining = cursor ? upcoming.filter(card => compareCards(card, cursor) > 0) : upcoming;
  const cards = remaining.slice(0, limit);
  const hasMore = remaining.length > cards.length;
  const last = cards.at(-1);

  return {
    evaluatedAt: now.toISOString(),
    timeZone,
    dueToday,
    days: [...days.values()].sort((a, b) => a.day - b.day),
    cards,
    nextCursor: hasMore && last ? { nextReviewAt: last.nextReviewAt, phraseId: last.phraseId } : null,
    hasMore,
  };
}
