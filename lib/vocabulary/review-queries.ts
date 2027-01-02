import { visiblePhraseSql } from "./visibility.ts";
import { activeFields, personalMeaningJoin } from "./card-projection.ts";
import { scheduleKeys } from "./review-rows.ts";

const cardFields = `p.id AS phrase_id, p.text, p.source_type, progress.status, ${activeFields}`;
const scheduleSql = scheduleKeys.map(key => `state.${key}`).join(", ");

// Visit Learning Now once. Sort new cards separately from scheduled cards.
// Preserve SQLite's original Julian date and UTF-8 byte order for equal times.
export function queueRowsQuery(db: D1Database, userId: string) {
  return db.prepare(`
    SELECT ${cardFields},
           state.fsrs_stability, state.fsrs_difficulty,
           CASE WHEN state.user_id IS NOT NULL THEN json_array(${scheduleSql}) END AS schedule,
           CASE WHEN state.user_id IS NULL THEN julianday(progress.updated_at) END AS added,
           CASE WHEN state.user_id IS NULL THEN hex(p.id) END AS binary_id
    FROM phrase_progress AS progress
    JOIN phrases AS p ON p.id = progress.phrase_id
    LEFT JOIN phrase_practice_state AS state
      ON progress.user_id = state.user_id AND progress.phrase_id = state.phrase_id
    ${personalMeaningJoin}
    WHERE progress.user_id = ? AND progress.status = 'learning_now'
      AND ${visiblePhraseSql("p", "progress.user_id")}
  `).bind(userId, userId);
}

const practicedCards = `
    FROM phrase_practice_state AS state
    JOIN phrase_progress AS progress
      ON progress.user_id = state.user_id AND progress.phrase_id = state.phrase_id
    JOIN phrases AS p ON p.id = progress.phrase_id`;
const dueFilter = () => `
    WHERE state.user_id = ?
      AND state.next_review_at < ?
      AND state.last_practiced_at < ?
      AND ${visiblePhraseSql("p", "progress.user_id")}`;

// Other Practice tabs only show the due badge. No card text, meanings or history.
export function reviewCountQuery(db: D1Database, userId: string, today: { startIso: string; endIso: string }) {
  return db.prepare(`
    SELECT COUNT(*) AS n
    ${practicedCards}
    ${dueFilter()}
      AND progress.status = 'learning_now'
  `).bind(userId, today.endIso, today.startIso);
}

export function practicedRowsQuery(
  db: D1Database,
  userId: string,
  statuses: readonly string[],
  bounds: { dueBefore: string; practicedBefore: string },
) {
  const placeholders = statuses.map(() => "?").join(", ");
  return db.prepare(`
    SELECT ${cardFields}, state.fsrs_stability, state.fsrs_difficulty,
           json_array(${scheduleSql}) AS schedule
    ${practicedCards}
    ${personalMeaningJoin}
    ${dueFilter()}
      AND progress.status IN (${placeholders})
  `).bind(
    userId,
    userId,
    bounds.dueBefore,
    bounds.practicedBefore,
    ...statuses,
  );
}

export function unpracticedCountQuery(db: D1Database, userId: string, statuses: readonly string[]) {
  const placeholders = statuses.map(() => "?").join(", ");
  return db.prepare(`
    SELECT COUNT(*) AS n
    FROM phrase_progress AS progress
    JOIN phrases AS p ON p.id = progress.phrase_id
    WHERE progress.user_id = ?
      AND ${visiblePhraseSql("p", "progress.user_id")}
      AND progress.status IN (${placeholders})
      AND NOT EXISTS (
        SELECT 1 FROM phrase_practice_state AS state
        WHERE state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
      )
  `).bind(userId, ...statuses);
}

export function unpracticedRowsQuery(
  db: D1Database,
  userId: string,
  statuses: readonly string[],
  limit: number,
) {
  const placeholders = statuses.map(() => "?").join(", ");
  return db.prepare(`
    SELECT ${cardFields}
    FROM phrase_progress AS progress
    JOIN phrases AS p ON p.id = progress.phrase_id
    ${personalMeaningJoin}
    WHERE progress.user_id = ?
      AND ${visiblePhraseSql("p", "progress.user_id")}
      AND progress.status IN (${placeholders})
      AND NOT EXISTS (
        SELECT 1 FROM phrase_practice_state AS state
        WHERE state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
      )
    ORDER BY julianday(progress.updated_at) ASC, p.id ASC
    LIMIT ?
  `).bind(userId, userId, ...statuses, limit);
}
