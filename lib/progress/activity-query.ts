import { localDayBoundsIso } from "../vocabulary/page-filters.ts";

export const SAVED_CARDS = "progress.user_id = ?1 AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')";

// Match isDueToday in review-board. On a long local day, +24 hours can still
// fall today, but Review never offers a card twice on the same local date.
const dueToday = "(state.next_review_at < ?3 AND state.last_practiced_at < ?2)";

export function activityQuery(db: D1Database, userId: string, timeZone: string, now: Date) {
  const { startIso, endIso } = localDayBoundsIso(timeZone, now);
  const tomorrowEnd = localDayBoundsIso(timeZone, now, 1).endIso;
  return db.prepare(`
    WITH library AS (
      SELECT count(*) AS saved,
        count(*) FILTER (WHERE status IN ('learnt', 'learned')) AS learned,
        count(*) FILTER (WHERE status = 'to_learn') AS waiting
      FROM phrase_progress progress WHERE ${SAVED_CARDS}
    ), queue AS (
      SELECT count(*) FILTER (WHERE state.phrase_id IS NULL OR ${dueToday}) AS ready,
        count(*) FILTER (WHERE state.next_review_at < ?4 AND NOT ${dueToday}) AS tomorrow
      FROM phrase_progress progress
      LEFT JOIN phrase_practice_state state ON state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
      WHERE progress.user_id = ?1 AND progress.status = 'learning_now'
    )
    SELECT library.*, queue.*,
      (SELECT count(*) FROM progress_listens WHERE user_id = ?1) AS listened,
      (SELECT prior_uses + (SELECT count(*) FROM progress_chat_words WHERE user_id = ?1)
       FROM progress_chat_start WHERE user_id = ?1) AS wordUses,
      (SELECT count(*) FROM saved_videos WHERE user_id = ?1 AND first_played_at IS NOT NULL) AS videos
    FROM library CROSS JOIN queue
  `).bind(userId, startIso, endIso, tomorrowEnd);
}
