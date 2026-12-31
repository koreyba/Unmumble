import { presentPracticeSummary, type PracticeStateRow, type PracticeSummary, type PracticeEventRow } from "./fsrs-engine.ts";
import { ACTIVE_PHRASE_EXISTS_SQL } from "./practice-events.ts";
import { stateKeys } from "./review-rows.ts";

const STATE_COLUMNS_SQL = stateKeys.join(", ");

export async function readPhraseAndState(db: D1Database, userId: string, phraseId: string) {
  const [active, state, latest, countRow] = await db.batch([
    db.prepare(ACTIVE_PHRASE_EXISTS_SQL).bind(userId, phraseId),
    db.prepare(`SELECT ${STATE_COLUMNS_SQL} FROM phrase_practice_state WHERE user_id = ? AND phrase_id = ?`)
      .bind(userId, phraseId),
    db.prepare(`
      SELECT id, rating, error_context, practiced_at FROM phrase_practice_events
      WHERE user_id = ? AND phrase_id = ?
      ORDER BY practiced_at DESC, id DESC LIMIT 1
    `).bind(userId, phraseId),
    db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = ? AND phrase_id = ?")
      .bind(userId, phraseId),
  ]);
  const eventCount = Number((countRow.results[0] as { n: number } | undefined)?.n ?? 0);
  return {
    active: active.results.length > 0,
    state: (state.results[0] as PracticeStateRow | undefined) ?? null,
    latest: (latest.results[0] as PracticeEventRow | undefined) ?? null,
    eventCount,
  };
}

export function upsertStateStatement(
  db: D1Database,
  userId: string,
  phraseId: string,
  state: PracticeStateRow,
  requirePriorChange = false,
) {
  return db.prepare(`
    INSERT INTO phrase_practice_state (
      user_id, phrase_id, practice_count, again_count, hard_count, good_count, easy_count,
      last_error_context, last_rating, last_practiced_at, next_review_at,
      fsrs_state, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses,
      fsrs_scheduled_days, fsrs_learning_step, fsrs_schedule_status, updated_at
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    ${requirePriorChange ? "WHERE changes() = 1" : ""}
    ON CONFLICT(user_id, phrase_id) DO UPDATE SET
      practice_count = excluded.practice_count,
      again_count = excluded.again_count,
      hard_count = excluded.hard_count,
      good_count = excluded.good_count,
      easy_count = excluded.easy_count,
      last_error_context = excluded.last_error_context,
      last_rating = excluded.last_rating,
      last_practiced_at = excluded.last_practiced_at,
      next_review_at = excluded.next_review_at,
      fsrs_state = excluded.fsrs_state,
      fsrs_stability = excluded.fsrs_stability,
      fsrs_difficulty = excluded.fsrs_difficulty,
      fsrs_reps = excluded.fsrs_reps,
      fsrs_lapses = excluded.fsrs_lapses,
      fsrs_scheduled_days = excluded.fsrs_scheduled_days,
      fsrs_learning_step = excluded.fsrs_learning_step,
      fsrs_schedule_status = excluded.fsrs_schedule_status,
      updated_at = excluded.updated_at
  `).bind(
    userId,
    phraseId,
    state.practice_count,
    state.again_count,
    state.hard_count,
    state.good_count,
    state.easy_count,
    state.last_error_context,
    state.last_rating,
    state.last_practiced_at,
    state.next_review_at,
    state.fsrs_state,
    state.fsrs_stability,
    state.fsrs_difficulty,
    state.fsrs_reps,
    state.fsrs_lapses,
    state.fsrs_scheduled_days,
    state.fsrs_learning_step,
    state.fsrs_schedule_status,
    state.updated_at,
  );
}

export async function getPracticeSummary(
  db: D1Database,
  userId: string,
  phraseId: string,
  now: Date = new Date(),
): Promise<PracticeSummary | null> {
  const row = await db.prepare(`
    SELECT ${STATE_COLUMNS_SQL}
    FROM phrase_practice_state
    WHERE user_id = ? AND phrase_id = ?
      AND EXISTS (${ACTIVE_PHRASE_EXISTS_SQL})
  `).bind(userId, phraseId, userId, phraseId).first<PracticeStateRow>();
  return row ? presentPracticeSummary(row, now) : null;
}
