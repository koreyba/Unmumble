import { isPracticeTimestamp } from "./fsrs-engine.ts";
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

function unpackCard(card: Card): ReviewCard {
  if (!Array.isArray(card) || card.length !== 5 || !card.every(value => typeof value === "string")
      || !card[0] || (card[2] !== "custom" && card[2] !== "preset")) {
    throw new Error("Invalid Review card.");
  }
  const [phraseId, text, sourceType, translation, context] = card;
  return { phraseId, text, sourceType, translation, context, status: "learning_now" };
}

export function boardFromSnapshot(snapshot: ReviewSnapshot) {
  const { today, evaluatedAt } = snapshot;
  if (!isPracticeTimestamp(evaluatedAt) || !isPracticeTimestamp(today?.startIso) || !isPracticeTimestamp(today?.endIso)
      || evaluatedAt < today.startIso || evaluatedAt >= today.endIso) {
    throw new Error("Invalid Review day.");
  }
  return buildReviewBoard({
    practiced: snapshot.practiced.map(([card, schedule, fsrs_stability, fsrs_difficulty]) => {
      const unpacked = unpackCard(card);
      const state = unpackSchedule({ phrase_id: unpacked.phraseId, schedule, fsrs_stability, fsrs_difficulty });
      // Validate before returning the board. A deferred forecast runs outside the read fallback.
      if (!isPracticeTimestamp(state.last_practiced_at) || !isPracticeTimestamp(state.next_review_at)) {
        throw new Error("Invalid Review schedule.");
      }
      return { card: unpacked, state };
    }),
    unpracticed: snapshot.unpracticed.map(unpackCard),
    autoMoveToLearned: snapshot.autoMoveToLearned,
    // Preserve the server's clock and day boundaries even across DST or device clock skew.
    now: new Date(evaluatedAt),
    today,
    deferPreviews: true,
  });
}
