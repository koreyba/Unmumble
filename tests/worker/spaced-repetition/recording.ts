import { expect, it } from "vitest";
import {
  getPracticeSummary,
  recordPracticeReviews,
  replayPracticeEvents,
} from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";

it("records batches, handles debounce/note-preservation/clock-skew, and keeps incremental state identical to replay", async () => {
  const t0 = new Date("2026-12-02T10:00:00.000Z");
  const batch = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: String.raw`confused with "run\across" 😀` },
    { phraseId: "c-learn-1", rating: "hard" }, // omitted errorContext preserves prior note during debounce
    { phraseId: "c-learn-2", rating: "good", errorContext: null },
    { phraseId: "c-learn-3", rating: "good", errorContext: "invalid note" },
    { phraseId: "a02", rating: "good" },
    { phraseId: "c-bob", rating: "good" },
    { phraseId: "missing-id", rating: "good" },
  ], t0);
  expect(batch.recorded).toBe(2);
  expect(batch.updated).toBe(1);
  expect(batch.failed).toBe(4);
  expect(batch.results[0]).toMatchObject({ ok: true, debounced: false });
  expect(batch.results[1]).toMatchObject({
    ok: true,
    debounced: true,
    eventId: batch.results[0].eventId,
    practice: {
      practiceCount: 1,
      successCount: 1,
      failureCount: 0,
      lastRating: "hard",
      lastErrorContext: String.raw`confused with "run\across" 😀`,
    },
  });
  expect(batch.results[3].ok).toBe(false);
  expect(batch.results[4].ok).toBe(false);
  expect(batch.results[5].ok).toBe(false);
  expect(batch.results[6].ok).toBe(false);

  // Backward clock skew (earlier than latest.practiced_at) must debounce safely without throwing.
  const skew = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: "blanked out" },
  ], new Date(t0.getTime() - 2 * 86_400_000));
  expect(skew.updated).toBe(1);
  expect(skew.results[0].practice).toMatchObject({
    practiceCount: 1,
    failureCount: 1,
    lastPracticedAt: t0.toISOString(),
    lastErrorContext: "blanked out",
  });

  // 20m - 1ms still debounces; explicit "" clears errorContext on again/hard.
  const clearedNote = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: "" },
  ], new Date(t0.getTime() + 20 * 60_000 - 1));
  expect(clearedNote.updated).toBe(1);
  expect(clearedNote.results[0].practice?.lastErrorContext).toBe("");

  // Restore the note before advancing past exact 20m boundary.
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: "blanked out" },
  ], new Date(t0.getTime() + 20 * 60_000 - 1));

  // Exact 20m boundary creates a new event via incremental advancePracticeState.
  const t20m = new Date(t0.getTime() + 20 * 60_000);
  const second = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "good" },
  ], t20m);
  expect(second.recorded).toBe(1);
  expect(second.results[0].practice).toMatchObject({
    practiceCount: 2,
    successCount: 1,
    failureCount: 1,
    lastRating: "good",
    lastErrorContext: "blanked out",
  });

  // Verify incremental state matches full event replay exactly.
  const { results: storedEvents } = await db.prepare(
    "SELECT id, rating, error_context, practiced_at FROM phrase_practice_events WHERE user_id = 'alice' AND phrase_id = 'c-learn-1' ORDER BY practiced_at ASC, id ASC",
  ).all<{ id: string; rating: "again" | "hard" | "good" | "easy"; error_context: string; practiced_at: string }>();
  const replayed = replayPracticeEvents(storedEvents, "c-learn-1", t20m.toISOString());
  const storedState = await db.prepare(
    "SELECT fsrs_state, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, fsrs_scheduled_days, fsrs_learning_step, fsrs_schedule_status, last_rating, last_error_context, next_review_at FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-learn-1'",
  ).first();
  expect(storedState).toEqual({
    fsrs_state: replayed.fsrs_state,
    fsrs_stability: replayed.fsrs_stability,
    fsrs_difficulty: replayed.fsrs_difficulty,
    fsrs_reps: replayed.fsrs_reps,
    fsrs_lapses: replayed.fsrs_lapses,
    fsrs_scheduled_days: replayed.fsrs_scheduled_days,
    fsrs_learning_step: replayed.fsrs_learning_step,
    fsrs_schedule_status: replayed.fsrs_schedule_status,
    last_rating: replayed.last_rating,
    last_error_context: replayed.last_error_context,
    next_review_at: replayed.next_review_at,
  });

  // Categories and phrase_progress.updated_at must never change automatically.
  const statuses = await db.prepare(
    "SELECT phrase_id, status, updated_at FROM phrase_progress WHERE user_id = 'alice' AND phrase_id IN ('c-learn-1', 'c-learn-2', 'c-to-learn') ORDER BY phrase_id",
  ).all();
  expect(statuses.results).toEqual([
    { phrase_id: "c-learn-1", status: "learning_now", updated_at: "2026-12-01T01:00:00.000Z" },
    { phrase_id: "c-learn-2", status: "learning_now", updated_at: "2026-12-01T02:00:00.000Z" },
    { phrase_id: "c-to-learn", status: "to_learn", updated_at: "2026-12-01T00:00:00.000Z" },
  ]);

  // Different translations of the same spelling stay independent.
  expect(batch.results[2].practice?.practiceCount).toBe(1);
  expect(second.results[0].practice?.practiceCount).toBe(2);
});

it("hides removed phrases and rejects debounced updates without changing the saved grade", async () => {
  // Removed catalog phrase hides getPracticeSummary.
  await recordPracticeReviews(db, "alice", [{ phraseId: "a03", rating: "again", errorContext: "hidden after remove" }], new Date("2026-12-01T12:00:00.000Z"));
  await db.prepare("UPDATE phrase_progress SET status = 'pick' WHERE user_id = 'alice' AND phrase_id = 'a03'").run();
  expect(await getPracticeSummary(db, "alice", "a03")).toBeNull();
  expect((await recordPracticeReviews(db, "alice", [{ phraseId: "a03", rating: "hard", errorContext: "must not stick" }], new Date("2026-12-01T12:05:00.000Z"))).failed).toBe(1);
  // Original stored event/state must remain untouched when debounced update rejects.
  expect(await db.prepare("SELECT last_rating, last_error_context FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'a03'").first())
    .toEqual({ last_rating: "again", last_error_context: "hidden after remove" });
});
