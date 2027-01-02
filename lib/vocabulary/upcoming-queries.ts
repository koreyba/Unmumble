import { visiblePhraseSql } from "./visibility.ts";
import type { VocabularyStatus } from "./contracts.ts";
import { personalMeaningJoin, practiceTranslation } from "./card-projection.ts";
import type { PracticeRating } from "./fsrs-engine.ts";
import type { UpcomingReviewCursor } from "./upcoming-reviews.ts";
import type { PracticeReviewCategory } from "./review-board.ts";

const statuses: Record<PracticeReviewCategory, readonly VocabularyStatus[]> = {
  learning: ["learning_now"],
  learned: ["learnt", "learned"],
};

type Bounds = { startIso: string; endIso: string };
type Day = Bounds & { day: number; date: string };
type Count = { bucket: number; total: number; due: number; wideIds: number };
type UpcomingRow = UpcomingReviewCursor & {
  text: string;
  translation: string;
  lastRating: PracticeRating;
};

const visible = () => `
  JOIN phrase_progress AS progress
    ON progress.user_id = state.user_id AND progress.phrase_id = state.phrase_id
  JOIN phrases AS p ON p.id = state.phrase_id
    AND ${visiblePhraseSql("p", "state.user_id")}`;

export async function readUpcoming(
  db: D1Database, userId: string, category: PracticeReviewCategory,
  today: Bounds, days: Day[], limit: number, cursor?: UpcomingReviewCursor,
) {
  const values = statuses[category];
  const status = `progress.status IN (${values.map(() => "?").join(", ")})`;
  // Bucket zero includes overdue cards. Separate those already practiced
  // today, which next appear tomorrow even on a 25-hour day.
  const ranges = [["", today.endIso], ...days.map(day => [day.startIso, day.endIso])];
  const totals = db.prepare(`
    SELECT dates.key AS bucket, COUNT(*) AS total,
      SUM(CASE WHEN dates.key = 0 AND state.last_practiced_at < ? THEN 1 ELSE 0 END) AS due,
      MAX(length(state.phrase_id) <> length(CAST(state.phrase_id AS BLOB))) AS wideIds
    FROM json_each(?) AS dates
    CROSS JOIN phrase_practice_state AS state
    ${visible()}
    WHERE state.user_id = ? AND ${status}
      AND state.next_review_at >= json_extract(dates.value, '$[0]')
      AND state.next_review_at < json_extract(dates.value, '$[1]')
    GROUP BY dates.key
  `).bind(today.startIso, JSON.stringify(ranges), userId, ...values);

  // A stored FSRS due instant cannot precede the session that set it.
  // Seek past overdue days even if the new local day lasts 25 hours.
  const first = days[0];
  const start = first.day === 1
    ? { sql: "state.next_review_at >= ? AND (state.next_review_at >= ? OR state.last_practiced_at >= ?)",
      args: [today.startIso, today.endIso, today.startIso] }
    : { sql: "state.next_review_at >= ?", args: [first.startIso] };
  function page(after: UpcomingReviewCursor | undefined, size: number) {
    return db.prepare(`
      SELECT state.phrase_id AS phraseId, p.text, ${practiceTranslation} AS translation,
             state.next_review_at AS nextReviewAt, state.last_rating AS lastRating
      FROM phrase_practice_state AS state
      ${visible()}
      ${personalMeaningJoin}
      WHERE state.user_id = ? AND ${status}
        AND state.next_review_at < ? AND ${start.sql}
        ${after ? "AND (state.next_review_at, state.phrase_id) > (?, ?)" : ""}
      ORDER BY state.next_review_at, state.phrase_id
      LIMIT ?
    `).bind(userId, userId, ...values, days[days.length - 1].endIso,
      ...start.args, ...(after ? [after.nextReviewAt, after.phraseId] : []), size);
  }

  // The totals and the page must describe the same snapshot. Generated IDs
  // are ASCII. For imported IDs preserve JavaScript's UTF-16 tie ordering.
  let [counts, cards] = await db.batch([totals, page(cursor, limit + 1)]);
  const wide = (counts.results as Count[]).some(row => row.wideIds);
  if (wide) [counts, cards] = await db.batch([totals, page(undefined, -1)]);
  return { counts: counts.results as Count[], rows: cards.results as UpcomingRow[], wide };
}
