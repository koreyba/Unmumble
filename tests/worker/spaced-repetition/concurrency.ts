import { expect, it } from "vitest";
import type { PracticeEventRow } from "@/lib/vocabulary/fsrs-engine";
import {
  deletePracticeEvent,
  presentPracticeSummary,
  recordPracticeReviews,
  replayPracticeEvents,
  restorePracticeEvent,
} from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";
import { observeDb } from "./observe-db";

it("debounces two concurrent ratings of the same card into one event", async () => {
  // Concurrent appends on the same card must not lose an event from practice_count.
  const t0 = new Date("2026-12-05T10:00:00.000Z");
  const [first, second] = await Promise.all([
    recordPracticeReviews(db, "alice", [{ phraseId: "c-race", rating: "good" }], t0),
    recordPracticeReviews(db, "alice", [{ phraseId: "c-race", rating: "hard", errorContext: "slow" }], new Date(t0.getTime() + 1000)),
  ]);
  expect(first.failed + second.failed).toBe(0);
  expect(first.recorded + second.recorded).toBe(1);
  expect(first.updated + second.updated).toBe(1);
  expect(first.results[0].eventId).toBe(second.results[0].eventId);
  const eventCount = await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'alice' AND phrase_id = 'c-race'").first("n");
  const stateCount = await db.prepare("SELECT practice_count FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-race'").first("practice_count");
  expect(eventCount).toBe(1); // second call debounces onto the first via snapshot guard + retry
  expect(stateCount).toBe(eventCount);
});

// Commit a competing write after the real D1 read and before the caller can use that snapshot.
function afterSnapshot(eventId: string, compete: () => Promise<void>) {
  let pending = true;
  return observeDb({
    async batch<T>(statements: D1PreparedStatement[]) {
      const rows = await db.batch<T>(statements);
      if (pending) {
        expect(rows.flatMap(row => row.results)).toContainEqual(expect.objectContaining({ id: eventId }));
        pending = false;
        await compete();
      }
      return rows;
    },
  });
}

const nextAt = new Date("2026-12-06T10:00:00.000Z");
const nextGrade = { phraseId: "c-race", rating: "hard", errorContext: "keep me" } as const;

async function seedInitialEvent() {
  const logged = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-race", rating: "again", errorContext: "remove me" },
  ], new Date("2026-12-05T10:00:00.000Z"));
  expect(logged.recorded).toBe(1);
  return logged.results[0].eventId!;
}

async function replaySurvivingGrade(eventId: string, now: Date) {
  const { results: events } = await db.prepare(`
    SELECT id, rating, error_context, practiced_at FROM phrase_practice_events
    WHERE user_id = 'alice' AND phrase_id = 'c-race' ORDER BY practiced_at, id
  `).all<PracticeEventRow>();
  expect(events).toEqual([{
    id: eventId, rating: nextGrade.rating, error_context: nextGrade.errorContext, practiced_at: nextAt.toISOString(),
  }]);
  const replayed = replayPracticeEvents(events, "c-race", now.toISOString());
  const state = await db.prepare(
    "SELECT * FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-race'",
  ).first();
  expect(state).toMatchObject(replayed);
  return presentPracticeSummary(replayed, now);
}

it("replays a grade appended, corrected and undone while deletion holds an older snapshot", async () => {
  const initialId = await seedInitialEvent();
  let survivingId = "";
  const deletingDb = afterSnapshot(initialId, async () => {
    const appended = await recordPracticeReviews(db, "alice", [nextGrade], nextAt);
    expect(appended.recorded).toBe(1);
    survivingId = appended.results[0].eventId!;

    const correction = await recordPracticeReviews(db, "alice", [
      { phraseId: "c-race", rating: "easy" },
    ], new Date("2026-12-06T10:01:00.000Z"), { includeUndoMeta: true });
    expect(correction.updated).toBe(1);
    const { eventId, previousEvent, nextEvent } = correction.results[0];
    expect(eventId).toBe(survivingId);
    expect(previousEvent).toEqual({ rating: "hard", errorContext: "keep me" });
    expect(nextEvent).toEqual({ rating: "easy", errorContext: "" });
    const undo = await restorePracticeEvent(
      db, "alice", "c-race", survivingId, previousEvent!.rating, previousEvent!.errorContext,
      nextEvent!, new Date("2026-12-06T10:02:00.000Z"),
    );
    expect(undo.ok).toBe(true);
  });

  const now = new Date("2026-12-06T10:03:00.000Z");
  const deleted = await deletePracticeEvent(deletingDb, "alice", "c-race", initialId, now);
  expect(survivingId).toBeTruthy();
  expect(deleted?.deleted).toBe(true);
  expect(deleted?.practice).toEqual(await replaySurvivingGrade(survivingId, now));
});

it("replays only the appended grade if the previous event is deleted after the append read", async () => {
  const initialId = await seedInitialEvent();
  const appendingDb = afterSnapshot(initialId, async () => {
    const deleted = await deletePracticeEvent(db, "alice", "c-race", initialId, new Date("2026-12-06T09:59:00.000Z"));
    expect(deleted).toMatchObject({ deleted: true, practice: null });
  });
  const appended = await recordPracticeReviews(appendingDb, "alice", [nextGrade], nextAt);
  expect(appended.recorded).toBe(1);
  const { eventId, practice } = appended.results[0];
  expect(practice).toEqual(await replaySurvivingGrade(eventId!, nextAt));
});
