import type { VocabularyStatus } from "./contracts.ts";
import type { PracticeRating, PracticeScheduleStatus, PracticeStateRow } from "./fsrs-engine.ts";
import type { ReviewCard } from "./review-board.ts";

export type CandidateRow = {
  phrase_id: string;
  text: string;
  source_type: "preset" | "custom";
  status: VocabularyStatus;
  translation: string;
  context: string;
  practice_count: number | null;
  again_count: number | null;
  hard_count: number | null;
  good_count: number | null;
  easy_count: number | null;
  last_error_context: string | null;
  last_rating: PracticeRating | null;
  last_practiced_at: string | null;
  next_review_at: string | null;
  fsrs_state: number | null;
  fsrs_stability: number | null;
  fsrs_difficulty: number | null;
  fsrs_reps: number | null;
  fsrs_lapses: number | null;
  fsrs_scheduled_days: number | null;
  fsrs_learning_step: number | null;
  fsrs_schedule_status: PracticeScheduleStatus | null;
  state_updated_at: string | null;
};

export function rowToState(row: CandidateRow): PracticeStateRow {
  if (
    row.practice_count === null
    || row.again_count === null
    || row.hard_count === null
    || row.good_count === null
    || row.easy_count === null
    || row.last_error_context === null
    || row.last_rating === null
    || row.last_practiced_at === null
    || row.next_review_at === null
    || row.fsrs_state === null
    || row.fsrs_stability === null
    || row.fsrs_difficulty === null
    || row.fsrs_reps === null
    || row.fsrs_lapses === null
    || row.fsrs_scheduled_days === null
    || row.fsrs_learning_step === null
    || row.fsrs_schedule_status === null
    || row.state_updated_at === null
  ) {
    throw new Error(`Corrupt phrase_practice_state row for ${row.phrase_id}.`);
  }
  return {
    practice_count: row.practice_count,
    again_count: row.again_count,
    hard_count: row.hard_count,
    good_count: row.good_count,
    easy_count: row.easy_count,
    last_error_context: row.last_error_context,
    last_rating: row.last_rating,
    last_practiced_at: row.last_practiced_at,
    next_review_at: row.next_review_at,
    fsrs_state: row.fsrs_state,
    fsrs_stability: row.fsrs_stability,
    fsrs_difficulty: row.fsrs_difficulty,
    fsrs_reps: row.fsrs_reps,
    fsrs_lapses: row.fsrs_lapses,
    fsrs_scheduled_days: row.fsrs_scheduled_days,
    fsrs_learning_step: row.fsrs_learning_step,
    fsrs_schedule_status: row.fsrs_schedule_status,
    updated_at: row.state_updated_at,
  };
}

export function rowToCard(row: CandidateRow): ReviewCard {
  return {
    phraseId: row.phrase_id,
    text: row.text,
    sourceType: row.source_type,
    status: row.status,
    translation: row.translation,
    context: row.context,
  };
}
