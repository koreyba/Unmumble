import { presentPracticeSummary, type PracticeStateRow, type PracticeSummary } from "./fsrs-engine.ts";
import { ACTIVE_PHRASE_EXISTS_SQL } from "./practice-events.ts";
import { stateKeys } from "./review-rows.ts";

const STATE_COLUMNS_SQL = stateKeys.join(", ");

const placeholders = stateKeys.map(() => "?").join(", ");
const assignments = stateKeys.map(key => `${key} = excluded.${key}`).join(", ");

// Always follows the guarded event mutation in the same D1 batch.
export function upsertStateStatement(db: D1Database, userId: string, phraseId: string, state: PracticeStateRow) {
  return db.prepare(`
    INSERT INTO phrase_practice_state (user_id, phrase_id, ${STATE_COLUMNS_SQL})
    SELECT ?, ?, ${placeholders} WHERE changes() = 1
    ON CONFLICT(user_id, phrase_id) DO UPDATE SET ${assignments}
  `).bind(userId, phraseId, ...stateKeys.map(key => state[key]));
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
