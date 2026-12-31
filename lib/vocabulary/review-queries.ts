import { activeFields, personalMeaningJoin } from "./card-projection.ts";

export function practicedRowsQuery(
  db: D1Database,
  userId: string,
  statuses: readonly string[],
  bounds?: { dueBefore: string; practicedBefore?: string },
) {
  const placeholders = statuses.map(() => "?").join(", ");
  return db.prepare(`
    SELECT p.id AS phrase_id, p.text, p.source_type, progress.status,
           ${activeFields},
           state.practice_count, state.again_count, state.hard_count, state.good_count, state.easy_count,
           state.last_error_context, state.last_rating, state.last_practiced_at, state.next_review_at,
           state.fsrs_state, state.fsrs_stability, state.fsrs_difficulty, state.fsrs_reps,
           state.fsrs_lapses, state.fsrs_scheduled_days, state.fsrs_learning_step,
           state.fsrs_schedule_status, state.updated_at AS state_updated_at
    FROM phrase_practice_state AS state
    JOIN phrase_progress AS progress
      ON progress.user_id = state.user_id AND progress.phrase_id = state.phrase_id
    JOIN phrases AS p ON p.id = progress.phrase_id
    ${personalMeaningJoin}
    WHERE state.user_id = ?
      ${bounds ? "AND state.next_review_at < ?" : ""}
      ${bounds?.practicedBefore ? "AND state.last_practiced_at < ?" : ""}
      AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
      AND progress.status IN (${placeholders})
  `).bind(
    userId,
    userId,
    ...(bounds ? [bounds.dueBefore] : []),
    ...(bounds?.practicedBefore ? [bounds.practicedBefore] : []),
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
      AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
      AND progress.status IN (${placeholders})
      AND NOT EXISTS (
        SELECT 1 FROM phrase_practice_state AS state
        WHERE state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
      )
  `).bind(userId, ...statuses);
}

const UNPRACTICED_ORDER_SQL = {
  oldest: "julianday(progress.updated_at) ASC, p.id ASC",
  // The most recently moved cards first, so a word just added is at the top.
  board: "julianday(progress.updated_at) DESC, p.id ASC",
} as const;

export function unpracticedRowsQuery(
  db: D1Database,
  userId: string,
  statuses: readonly string[],
  order: keyof typeof UNPRACTICED_ORDER_SQL,
  limit = -1, // SQLite reads a negative LIMIT as "no limit".
) {
  const placeholders = statuses.map(() => "?").join(", ");
  return db.prepare(`
    SELECT p.id AS phrase_id, p.text, p.source_type, progress.status,
           ${activeFields}
    FROM phrase_progress AS progress
    JOIN phrases AS p ON p.id = progress.phrase_id
    ${personalMeaningJoin}
    WHERE progress.user_id = ?
      AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
      AND progress.status IN (${placeholders})
      AND NOT EXISTS (
        SELECT 1 FROM phrase_practice_state AS state
        WHERE state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
      )
    ORDER BY ${UNPRACTICED_ORDER_SQL[order]}
    LIMIT ?
  `).bind(userId, userId, ...statuses, limit);
}
