import { expect, it } from "vitest";
import { recordPracticeReviews, restorePracticeEvent } from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";
import { seedBoard } from "./board-fixture";

it("restores a debounced grade only for the expected latest event and learner", async () => {
  const userId = await seedBoard();
  // Debounced overwrite omits undo metadata by default (MCP), preserves +1d scheduling, and exposes undo meta when requested.
  const firstAgain = await recordPracticeReviews(db, userId, [
    { phraseId: "b-due", rating: "easy" },
  ], new Date("2026-12-01T10:05:00.000Z"));
  expect(firstAgain.results[0].debounced).toBe(true);
  expect(firstAgain.results[0].previousEvent).toBeUndefined();
  expect(firstAgain.results[0].nextEvent).toBeUndefined();
  expect(firstAgain.results[0].practice).toMatchObject({
    nextReviewAt: "2026-12-02T10:00:00.000Z",
    retrievability: 0.9,
  });

  const undoable = await recordPracticeReviews(db, userId, [
    { phraseId: "b-due", rating: "good" },
  ], new Date("2026-12-01T10:06:00.000Z"), { includeUndoMeta: true });
  expect(undoable.results[0].debounced).toBe(true);
  expect(undoable.results[0].previousEvent).toEqual({ rating: "easy", errorContext: "" });
  expect(undoable.results[0].nextEvent).toEqual({ rating: "good", errorContext: "" });

  const dueEventId = undoable.results[0].eventId!;
  // Mismatched expected snapshot and wrong user/eventId must be rejected safely.
  expect(await restorePracticeEvent(
    db, userId, "b-due", dueEventId, "again", "missed prep",
    { rating: "easy", errorContext: "" }, new Date("2026-12-10T12:00:00.000Z"),
  )).toEqual({ ok: false, reason: "conflict" });
  expect(await restorePracticeEvent(
    db, "bob", "b-due", dueEventId, "again", "missed prep",
    { rating: "good", errorContext: "" }, new Date("2026-12-10T12:00:00.000Z"),
  )).toEqual({ ok: false, reason: "not_found" });
  expect(await restorePracticeEvent(
    db, userId, "b-due", "missing-event", "again", "missed prep",
    { rating: "good", errorContext: "" }, new Date("2026-12-10T12:00:00.000Z"),
  )).toEqual({ ok: false, reason: "not_found" });

  // Restoring to "again" reverts rating, errorContext, counts, and nextReviewAt.
  const restored = await restorePracticeEvent(
    db, userId, "b-due", dueEventId, "again", "missed prep",
    { rating: "good", errorContext: "" }, new Date("2026-12-10T12:00:00.000Z"),
  );
  expect(restored.ok).toBe(true);
  if (restored.ok) {
    expect(restored.practice).toMatchObject({
      practiceCount: 1,
      successCount: 0,
      failureCount: 1,
      lastRating: "again",
      lastErrorContext: "missed prep",
      nextReviewAt: "2026-12-02T10:00:00.000Z",
    });
  }

  // Restoring back to "good" on the lone first event clears errorContext and keeps nextReviewAt at +1 day.
  const restoredGood = await restorePracticeEvent(
    db, userId, "b-due", dueEventId, "good", "",
    { rating: "again", errorContext: "missed prep" }, new Date("2026-12-10T12:00:00.000Z"),
  );
  expect(restoredGood.ok).toBe(true);
  if (restoredGood.ok) {
    expect(restoredGood.practice).toMatchObject({
      practiceCount: 1,
      successCount: 1,
      failureCount: 0,
      lastRating: "good",
      lastErrorContext: "",
      nextReviewAt: "2026-12-02T10:00:00.000Z",
    });
  }

  // Trying to restore a non-latest event must return conflict.
  await recordPracticeReviews(db, userId, [
    { phraseId: "b-due", rating: "easy" },
  ], new Date("2026-12-01T11:00:00.000Z"));
  expect(await restorePracticeEvent(
    db, userId, "b-due", dueEventId, "again", "missed prep",
    { rating: "good", errorContext: "" }, new Date("2026-12-10T12:00:00.000Z"),
  )).toEqual({ ok: false, reason: "conflict" });
});
