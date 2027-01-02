import { visiblePhraseSql } from "./visibility.ts";
import type { PracticeEventRow, PracticeStateRow } from "./fsrs-engine.ts";
import { ACTIVE_STATUS_SQL } from "./practice-events.ts";
import { stateKeys } from "./review-rows.ts";

type Inputs = {
  state: PracticeStateRow | null;
  latest: PracticeEventRow | null;
  eventCount: number;
};

type InputRow = PracticeStateRow & {
  phrase_id: string;
  event_count: number;
  id: string | null;
  rating: PracticeEventRow["rating"];
  error_context: string;
  practiced_at: string;
};

// Read all distinct cards in the same snapshot. The caller still logs in order,
// validates event versions inside each write, and refreshes only a conflicting ID.
export async function reviewInputs(db: D1Database, userId: string, ids: string[]) {
  const cache = new Map<string, Inputs>();
  if (ids.length === 0) return cache;
  const [result] = await db.batch<InputRow>([db.prepare(`
    SELECT progress.phrase_id, ${stateKeys.map(key => `state.${key}`).join(", ")},
           latest.id, latest.rating, latest.error_context, latest.practiced_at,
           (SELECT COUNT(*) FROM phrase_practice_events
             WHERE user_id = progress.user_id AND phrase_id = progress.phrase_id) AS event_count
    FROM json_each(?) AS request
    CROSS JOIN phrase_progress AS progress
    JOIN phrases AS p ON p.id = progress.phrase_id
    LEFT JOIN phrase_practice_state AS state
      ON state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
    LEFT JOIN phrase_practice_events AS latest ON latest.id = (
      SELECT id FROM phrase_practice_events
      WHERE user_id = progress.user_id AND phrase_id = progress.phrase_id
      ORDER BY practiced_at DESC, id DESC LIMIT 1
    )
    WHERE progress.user_id = ? AND progress.phrase_id = request.value
      AND progress.status IN (${ACTIVE_STATUS_SQL})
      AND ${visiblePhraseSql("p", "progress.user_id")}
  `).bind(JSON.stringify(ids), userId)]);
  for (const { phrase_id, event_count, id, rating, error_context, practiced_at, ...state } of result.results) {
    cache.set(phrase_id, {
      state: state.practice_count === null ? null : state,
      latest: id === null ? null : { id, rating, error_context, practiced_at },
      eventCount: event_count,
    });
  }
  return cache;
}
