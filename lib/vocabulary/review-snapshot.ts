import { buildReviewBoard, type ReviewCard } from "./review-board.ts";
import { unpackSchedule, type QueueCard } from "./review-rows.ts";
import { REVIEW_QUEUE_FORMAT } from "./review-request.ts";

// Queue v1 contains only Learning Now cards. Keep the two FSRS floats out of
// SQLite's json_array so projecting an interval never loses precision.
type Card = [id: string, text: string, source: ReviewCard["sourceType"], translation: string, context: string];
export type ReviewSnapshot = {
  format: typeof REVIEW_QUEUE_FORMAT;
  evaluatedAt: string;
  today: { startIso: string; endIso: string };
  autoMoveToLearned: boolean;
  practiced: [card: Card, schedule: string, stability: number, difficulty: number][];
  unpracticed: Card[];
};

export function packCard(row: QueueCard): Card {
  return [row.phrase_id, row.text, row.source_type, row.translation, row.context];
}

function unpackCard([phraseId, text, sourceType, translation, context]: Card): ReviewCard {
  return { phraseId, text, sourceType, translation, context, status: "learning_now" };
}

export function boardFromSnapshot(snapshot: ReviewSnapshot) {
  return buildReviewBoard({
    practiced: snapshot.practiced.map(([card, schedule, fsrs_stability, fsrs_difficulty]) => ({
      card: unpackCard(card),
      state: unpackSchedule({ phrase_id: card[0], schedule, fsrs_stability, fsrs_difficulty }),
    })),
    unpracticed: snapshot.unpracticed.map(unpackCard),
    autoMoveToLearned: snapshot.autoMoveToLearned,
    // Preserve the server's clock and day boundaries even across DST or device clock skew.
    now: new Date(snapshot.evaluatedAt),
    today: snapshot.today,
    deferPreviews: true,
  });
}
