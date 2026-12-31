import type { VocabularyStatus } from "./contracts.ts";
import type { PracticeStateRow } from "./fsrs-engine.ts";
import type { ReviewCard } from "./review-board.ts";

export type QueueCard = {
  phrase_id: string;
  text: string;
  source_type: "preset" | "custom";
  status: VocabularyStatus;
  translation: string;
  context: string;
};

// Keep floating point FSRS values as native columns. A new card needs no
// schedule, so it avoids serializing the individual state columns as nulls.
export const scheduleKeys = [
  "practice_count", "again_count", "hard_count", "good_count", "easy_count",
  "last_error_context", "last_rating", "last_practiced_at", "next_review_at",
  "fsrs_state", "fsrs_reps", "fsrs_lapses", "fsrs_scheduled_days", "fsrs_learning_step",
  "fsrs_schedule_status", "updated_at",
] as const satisfies readonly (keyof PracticeStateRow)[];

export const stateKeys = [...scheduleKeys, "fsrs_stability", "fsrs_difficulty"] as const;

export type ScheduledRow = QueueCard & { schedule: string; fsrs_stability: number; fsrs_difficulty: number };

export function unpackSchedule(row: ScheduledRow) {
  const values = JSON.parse(row.schedule) as unknown[];
  if (values.length !== scheduleKeys.length || values.includes(null) || row.fsrs_stability == null || row.fsrs_difficulty == null) {
    throw new Error(`Corrupt phrase_practice_state row for ${row.phrase_id}.`);
  }
  const state = { fsrs_stability: row.fsrs_stability, fsrs_difficulty: row.fsrs_difficulty } as PracticeStateRow;
  for (const [i, key] of scheduleKeys.entries()) (state as Record<string, unknown>)[key] = values[i];
  return state;
}

export function rowToCard(row: QueueCard): ReviewCard {
  return {
    phraseId: row.phrase_id,
    text: row.text,
    sourceType: row.source_type,
    status: row.status,
    translation: row.translation,
    context: row.context,
  };
}
