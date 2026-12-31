import { expect, it } from "vitest";
import {
  deletePracticeEvent,
  listPracticeHistory,
  recordPracticeReviews,
} from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";

it("reverts error notes after deleting middle and oldest events", async () => {
  // Multi-event rollback reverting lastErrorContext after deleting the event owning it.
  await recordPracticeReviews(db, "alice", [{ phraseId: "c-rollback", rating: "again", errorContext: "err 1" }], new Date("2026-12-01T10:00:00.000Z"));
  await recordPracticeReviews(db, "alice", [{ phraseId: "c-rollback", rating: "hard", errorContext: "err 2" }], new Date("2026-12-02T10:00:00.000Z"));
  await recordPracticeReviews(db, "alice", [{ phraseId: "c-rollback", rating: "good" }], new Date("2026-12-04T10:00:00.000Z"));
  const rbHist = await listPracticeHistory(db, "alice", "c-rollback", { limit: 10 });
  expect(rbHist.ok).toBe(true);
  if (rbHist.ok) {
    const middleId = rbHist.entries[1].eventId; // "err 2"
    const afterMiddle = await deletePracticeEvent(db, "alice", "c-rollback", middleId);
    expect(afterMiddle?.practice).toMatchObject({
      practiceCount: 2,
      lastRating: "good",
      lastErrorContext: "err 1",
    });
    const oldestId = rbHist.entries[2].eventId; // "err 1"
    const afterOldest = await deletePracticeEvent(db, "alice", "c-rollback", oldestId);
    expect(afterOldest?.practice).toMatchObject({
      practiceCount: 1,
      lastRating: "good",
      lastErrorContext: "",
      nextReviewAt: "2026-12-05T10:00:00.000Z",
      retrievability: 0.9,
    });
    const rollbackRow = await db.prepare(
      "SELECT fsrs_state, fsrs_reps, fsrs_stability, fsrs_schedule_status FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-rollback'",
    ).first();
    expect(rollbackRow).toEqual({
      fsrs_state: 0,
      fsrs_reps: 0,
      fsrs_stability: 0,
      fsrs_schedule_status: "learning",
    });
  }
});

it("restores first-learning state after deleting the second review", async () => {
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-3", rating: "again", errorContext: "total miss" },
  ], new Date("2026-12-02T12:00:00.000Z"));
  // Deleting event #2 reverts a 2-event card back to its 1st-learning state (+1d, learning, retrievability 0.9).
  await recordPracticeReviews(db, "alice", [{ phraseId: "c-learn-3", rating: "easy" }], new Date("2026-12-04T12:00:00.000Z"));
  const learn3Hist = await listPracticeHistory(db, "alice", "c-learn-3", { limit: 10 });
  expect(learn3Hist.ok).toBe(true);
  if (learn3Hist.ok) {
    const reverted = await deletePracticeEvent(db, "alice", "c-learn-3", learn3Hist.entries[0].eventId);
    expect(reverted?.practice).toMatchObject({
      practiceCount: 1,
      lastRating: "again",
      lastErrorContext: "total miss",
      nextReviewAt: "2026-12-03T12:00:00.000Z",
      retrievability: 0.9,
    });
    const row = await db.prepare(
      "SELECT fsrs_state, fsrs_reps, fsrs_stability, fsrs_schedule_status FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-learn-3'",
    ).first();
    expect(row).toEqual({
      fsrs_state: 0,
      fsrs_reps: 0,
      fsrs_stability: 0,
      fsrs_schedule_status: "learning",
    });
  }
});
