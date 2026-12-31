import type { VocabularyStatus } from "./contracts.ts";
import type { PracticeStateRow, ReviewState } from "./fsrs-engine.ts";
import type { ReviewCard } from "./review-board.ts";

export type QueueCard = {
  phrase_id: string;
  text: string;
  source_type: "preset" | "custom";
  status: VocabularyStatus;
  translation: string;
  context: string;
};

export const stateKeys = [
  "practice_count", "again_count", "hard_count", "good_count", "easy_count",
  "last_error_context", "last_rating", "last_practiced_at", "next_review_at",
  "fsrs_state", "fsrs_reps", "fsrs_lapses", "fsrs_scheduled_days", "fsrs_learning_step",
  "fsrs_schedule_status", "updated_at", "fsrs_stability", "fsrs_difficulty",
] as const satisfies readonly (keyof PracticeStateRow)[];

// This order is part of queue-v1. Keep FSRS floats as native columns and
// leave write metadata out of the read model.
export const scheduleKeys = stateKeys.filter(key =>
  key !== "fsrs_stability" && key !== "fsrs_difficulty" && key !== "updated_at" && key !== "fsrs_learning_step");

export type ScheduledRow = QueueCard & { schedule: string; fsrs_stability: number; fsrs_difficulty: number };

export function unpackSchedule(row: Pick<ScheduledRow, "phrase_id" | "schedule" | "fsrs_stability" | "fsrs_difficulty">) {
  const values = JSON.parse(row.schedule) as unknown[];
  if (values.length !== scheduleKeys.length || values.includes(null) || row.fsrs_stability == null || row.fsrs_difficulty == null) {
    throw new Error(`Corrupt phrase_practice_state row for ${row.phrase_id}.`);
  }
  const state = { fsrs_stability: row.fsrs_stability, fsrs_difficulty: row.fsrs_difficulty } as ReviewState;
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
