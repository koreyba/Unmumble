import { visiblePhraseSql } from "./visibility.ts";
import type { PracticeRating, PracticeEventRow } from "./fsrs-engine.ts";

export const MAX_CONCURRENCY_RETRIES = 2;
export const ACTIVE_STATUS_SQL = "'to_learn', 'learning_now', 'learnt', 'learned'";

export function eventSnapshot(events: readonly PracticeEventRow[]): string {
  return JSON.stringify(events.map(event => [event.id, event.rating, event.error_context, event.practiced_at]));
}

export const activePhraseExistsSql = () => `
  SELECT 1 FROM phrase_progress AS progress
  JOIN phrases AS p ON p.id = progress.phrase_id
  WHERE progress.user_id = ? AND progress.phrase_id = ?
    AND progress.status IN (${ACTIVE_STATUS_SQL})
    AND ${visiblePhraseSql("p", "progress.user_id")}
`;

export const EVENT_SNAPSHOT_SQL = `
  COALESCE(
    (SELECT json_group_array(json_array(id, rating, error_context, practiced_at))
     FROM (SELECT id, rating, error_context, practiced_at
           FROM phrase_practice_events
           WHERE user_id = ? AND phrase_id = ?
           ORDER BY practiced_at ASC, id ASC)),
    '[]'
  )
`;

export const APPEND_GUARD_SQL = `
  (SELECT COUNT(*) FROM phrase_practice_events WHERE user_id = ? AND phrase_id = ?) = ?
  AND COALESCE(
    (SELECT json_array(id, rating, error_context, practiced_at)
     FROM phrase_practice_events
     WHERE user_id = ? AND phrase_id = ?
     ORDER BY practiced_at DESC, id DESC LIMIT 1),
    'null'
  ) = ?
`;

export function latestSnapshot(latest: PracticeEventRow | null): string {
  return latest ? JSON.stringify([latest.id, latest.rating, latest.error_context, latest.practiced_at]) : "null";
}

export async function readOrderedEvents(
  db: D1Database,
  userId: string,
  phraseId: string,
): Promise<PracticeEventRow[]> {
  const { results } = await db.prepare(`
    SELECT id, rating, error_context, practiced_at
    FROM phrase_practice_events
    WHERE user_id = ? AND phrase_id = ?
    ORDER BY practiced_at ASC, id ASC
  `).bind(userId, phraseId).all<PracticeEventRow>();
  return results;
}

export function updateEventStatement(
  db: D1Database,
  userId: string,
  phraseId: string,
  eventId: string,
  rating: PracticeRating,
  errorContext: string,
  snapshot: string,
) {
  return db.prepare(`
    UPDATE phrase_practice_events
    SET rating = ?, error_context = ?
    WHERE id = ? AND user_id = ? AND phrase_id = ?
      AND EXISTS (${activePhraseExistsSql()})
      AND ${EVENT_SNAPSHOT_SQL} = ?
  `).bind(rating, errorContext, eventId, userId, phraseId, userId, phraseId, userId, phraseId, snapshot);
}
