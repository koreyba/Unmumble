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
export type CandidateRow = QueueCard & PracticeStateRow;

export function rowToState(row: CandidateRow): PracticeStateRow {
  if (stateKeys.some(key => row[key] == null)) {
    throw new Error(`Corrupt phrase_practice_state row for ${row.phrase_id}.`);
  }
  return row;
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
