import { languageFilter } from "../learning-context.ts";
import { localDayBoundsIso } from "../vocabulary/page-filters.ts";
import { DEFAULT_GOAL } from "./model.ts";
import { isSharedDemo } from "./settings.ts";

export type TodayProgress = { today: number; goal: number; credited: boolean };

// Keep the review response independent of lifetime history, chat and the league.
export async function getTodayProgress(
  db: D1Database,
  userId: string,
  event: { phraseId: string; eventId?: string; debounced?: boolean },
  timeZone: string,
  now: Date,
): Promise<TodayProgress | undefined> {
  if (isSharedDemo(userId)) return;
  const { startIso } = localDayBoundsIso(timeZone, now);
  const row = await db.prepare(`
    SELECT count(DISTINCT phrase_id) AS today,
      (SELECT goal FROM progress_settings WHERE user_id = ?1 AND ${languageFilter()}) AS goal,
      (SELECT id FROM phrase_practice_events
       WHERE user_id = ?1 AND phrase_id = ?4 AND practiced_at BETWEEN ?2 AND ?3
       ORDER BY practiced_at, id LIMIT 1) AS firstEvent
    FROM phrase_practice_events e JOIN phrases p ON p.id = e.phrase_id AND ${languageFilter("p")}
    WHERE user_id = ?1 AND practiced_at BETWEEN ?2 AND ?3
  `).bind(userId, startIso, now.toISOString(), event.phraseId)
    .first<{ today: number; goal: number | null; firstEvent: string | null }>();
  if (!row) return;
  return {
    today: row.today,
    goal: row.goal ?? DEFAULT_GOAL,
    credited: event.debounced === false && event.eventId === row.firstEvent,
  };
}
