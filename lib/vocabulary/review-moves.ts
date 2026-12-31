import { hasReachedLearned, type PracticeEventRow } from "./fsrs-engine.ts";

/**
 * Runs right after the state write of a practice. It stamps the card with the
 * practice time, so undoAutoMoveStatement can tell this move from a manual one.
 */
export function autoMoveStatement(db: D1Database, userId: string, phraseId: string, practicedAt: string) {
  return db.prepare(`
    UPDATE phrase_progress SET status = 'learnt', updated_at = ?
    WHERE user_id = ? AND phrase_id = ? AND status = 'learning_now' AND changes() = 1
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND auto_move_to_learned = 1)
  `).bind(practicedAt, userId, phraseId, userId);
}

/** Returns a card to Learning Now when the practice that moved it is corrected or deleted. */
export function undoAutoMoveStatement(
  db: D1Database,
  userId: string,
  phraseId: string,
  practicedAt: string,
  nowIso: string,
) {
  return db.prepare(`
    UPDATE phrase_progress SET status = 'learning_now', updated_at = ?
    WHERE user_id = ? AND phrase_id = ? AND status = 'learnt' AND updated_at = ? AND changes() = 1
  `).bind(nowIso, userId, phraseId, practicedAt);
}

export function undoAutoMoveUnlessLearned(
  db: D1Database,
  userId: string,
  phraseId: string,
  state: Parameters<typeof hasReachedLearned>[0] | null,
  latest: PracticeEventRow | undefined,
  nowIso: string,
) {
  if (!latest || (state && hasReachedLearned(state))) return [];
  return [undoAutoMoveStatement(db, userId, phraseId, latest.practiced_at, nowIso)];
}

export async function setAutoMoveToLearned(
  db: D1Database,
  userId: string,
  enabled: boolean,
  now: Date = new Date(),
): Promise<void> {
  await db.prepare("UPDATE users SET auto_move_to_learned = ?, updated_at = ? WHERE id = ?")
    .bind(enabled ? 1 : 0, now.toISOString(), userId)
    .run();
}
