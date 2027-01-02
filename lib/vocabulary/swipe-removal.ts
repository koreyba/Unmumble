import { languageFilter } from "../learning-context.ts";
import { personalMeaningJoin, practiceContext, practiceTranslation } from "./edit-practice-phrase.ts";
import { practiceStatuses } from "./practice-input.ts";

export type SwipedCard = { text: string; translation: string; context: string; status: string; updated_at: string; boardEvaluatedAt?: string };

export function isSwipedCard(value: unknown): value is SwipedCard {
  if (!value || typeof value !== "object") return false;
  const card = value as Partial<SwipedCard>;
  return typeof card.text === "string" && typeof card.translation === "string" && typeof card.context === "string"
    && typeof card.updated_at === "string" && typeof card.status === "string"
    && (card.boardEvaluatedAt === undefined || (typeof card.boardEvaluatedAt === "string"
      && Number.isFinite(Date.parse(card.boardEvaluatedAt))))
    && card.status !== "pick" && practiceStatuses.has(card.status);
}

// Editing text or a meaning deliberately leaves the queue timestamp alone.
// Compare what the learner swiped inside the write, including personal meanings.
export async function removeSwipedCard(
  db: D1Database, user: string, id: string, preset: boolean, previous: SwipedCard,
) {
  // Ratings do not change queue order. Compare against the server time captured
  // at swipe, with one indexed lookup inside the delete. Older clients omit it.
  const match = `EXISTS (
    SELECT 1 FROM phrases AS p
    JOIN phrase_progress AS progress ON progress.phrase_id = p.id AND progress.user_id = ?
    ${personalMeaningJoin}
    WHERE p.id = ? AND ${languageFilter("p")} AND p.source_type = ? AND p.text = ?
      AND ${practiceTranslation} = ? AND ${practiceContext} = ?
      AND CASE progress.status WHEN 'learned' THEN 'learnt' ELSE progress.status END = ?
      AND progress.updated_at = ?
      AND NOT EXISTS (
        SELECT 1 FROM phrase_practice_state AS state
        WHERE state.user_id = progress.user_id AND state.phrase_id = p.id AND state.updated_at > ?
      )
  )`;
  const values = [user, user, id, preset ? "preset" : "custom", previous.text, previous.translation,
    previous.context, previous.status, previous.updated_at, previous.boardEvaluatedAt ?? null];
  const command = preset
    ? db.prepare(`UPDATE phrase_progress SET status = 'pick', updated_at = ?
        WHERE user_id = ? AND phrase_id = ? AND ${match}`).bind(new Date().toISOString(), user, id, ...values)
    : db.prepare(`DELETE FROM phrases WHERE owner_id = ? AND id = ? AND ${match}`).bind(user, id, ...values);
  // Custom deletion also cascades to progress and related rows in D1.
  return (await command.run()).meta.changes > 0;
}
