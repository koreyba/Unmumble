import { expect, it } from "vitest";
import {
  advancePracticeState,
  estimateRetrievability,
  hasReachedLearned,
  isFirstLearningState,
  presentPracticeSummary,
  previewNextReviewDays,
  replayPracticeEvents,
} from "@/lib/vocabulary/fsrs-engine";

it("schedules a 1-day first learning step and continuous-day FSRS-6 intervals starting on the second review", () => {
  const base = "2026-12-01T12:00:00.000Z";
  const day1 = "2026-12-02T12:00:00.000Z";
  const expectedDays: Array<["again" | "hard" | "good" | "easy", number]> = [
    ["again", 1], ["hard", 2], ["good", 3], ["easy", 8],
  ];
  for (const [rating, days] of expectedDays) {
    // First practice always schedules tomorrow regardless of grade and leaves real FSRS for session #2.
    const firstState = replayPracticeEvents(
      [{ id: "e0", rating, error_context: rating === "again" || rating === "hard" ? "hinted" : "", practiced_at: base }],
      "p1",
      base,
    );
    expect(firstState.fsrs_scheduled_days).toBe(1);
    expect(firstState.next_review_at).toBe(day1);
    expect(firstState.fsrs_schedule_status).toBe("learning");
    expect(firstState.fsrs_reps).toBe(0);
    expect(firstState.fsrs_stability).toBe(0);
    expect(firstState.fsrs_difficulty).toBe(0);
    expect(isFirstLearningState(firstState)).toBe(true);
    expect(firstState.last_error_context).toBe(rating === "again" || rating === "hard" ? "hinted" : "");
    expect(estimateRetrievability(firstState, new Date(day1))).toBeCloseTo(0.9, 16);
    expect(previewNextReviewDays(firstState, new Date(day1))).toEqual({
      again: 1, hard: 2, good: 3, easy: 8,
    });

    // Second session runs real FSRS-6 from a fresh card (1d / 2d / 3d / 8d), with full replay/incremental parity.
    const e0 = { id: "e0", rating: "again" as const, error_context: "missed first time", practiced_at: base };
    const e1 = { id: "e1", rating, error_context: "", practiced_at: day1 };
    const firstWithNote = replayPracticeEvents([e0], "p1", base);
    const secondState = replayPracticeEvents([e0, e1], "p1", day1);
    const incrementalSecond = advancePracticeState(firstWithNote, e1, day1);
    expect(incrementalSecond).toEqual(secondState);
    expect(secondState.fsrs_scheduled_days).toBe(days);
    expect(secondState.next_review_at).toBe(new Date(Date.parse(day1) + days * 86_400_000).toISOString());
    expect(secondState.fsrs_schedule_status).toBe("review");
    expect(secondState.fsrs_reps).toBe(1);
    expect(secondState.last_error_context).toBe("missed first time");
    expect(isFirstLearningState(secondState)).toBe(false);

    // 2nd -> 3rd incremental parity matches full replay bit-for-bit.
    const dayLater = new Date(Date.parse(day1) + days * 86_400_000).toISOString();
    const e2 = { id: "e2", rating: "good" as const, error_context: "", practiced_at: dayLater };
    expect(advancePracticeState(incrementalSecond, e2, dayLater)).toEqual(
      replayPracticeEvents([e0, e1, e2], "p1", dayLater),
    );
  }

  // Legacy pre-PR-#90 row (reps >= 1, schedule_status = 'review') is not treated as first learning.
  const legacyState = {
    ...replayPracticeEvents([{ id: "e0", rating: "easy", error_context: "", practiced_at: base }], "p1", base),
    fsrs_state: 2,
    fsrs_stability: 8.2956,
    fsrs_difficulty: 1,
    fsrs_reps: 1,
    fsrs_scheduled_days: 8,
    fsrs_schedule_status: "review" as const,
  };
  expect(isFirstLearningState(legacyState)).toBe(false);
  expect(previewNextReviewDays(legacyState, new Date(base)).easy).toBeGreaterThan(8);

  // Crossing UTC midnight after 25m on follow-up FSRS reviews must produce the exact same state as same UTC day +25m.
  const midnight = replayPracticeEvents([
    { id: "e0", rating: "good", error_context: "", practiced_at: "2026-11-30T10:00:00.000Z" },
    { id: "e1", rating: "good", error_context: "", practiced_at: "2026-12-01T23:50:00.000Z" },
    { id: "e2", rating: "good", error_context: "", practiced_at: "2026-12-02T00:15:00.000Z" },
  ], "p1", "2026-12-02T00:15:00.000Z");
  const sameDay = replayPracticeEvents([
    { id: "e0", rating: "good", error_context: "", practiced_at: "2026-11-30T10:00:00.000Z" },
    { id: "e1", rating: "good", error_context: "", practiced_at: "2026-12-01T10:00:00.000Z" },
    { id: "e2", rating: "good", error_context: "", practiced_at: "2026-12-01T10:25:00.000Z" },
  ], "p1", "2026-12-01T10:25:00.000Z");
  expect(midnight.fsrs_stability).toBeCloseTo(sameDay.fsrs_stability, 6);
  expect(midnight.fsrs_scheduled_days).toBe(sameDay.fsrs_scheduled_days);

  // Out-of-order input events are sorted deterministically before replay.
  const sorted = replayPracticeEvents([
    { id: "e2", rating: "again", error_context: "forgot meaning", practiced_at: "2026-12-12T12:00:00.000Z" },
    { id: "e0", rating: "good", error_context: "", practiced_at: "2026-11-30T12:00:00.000Z" },
    { id: "e1", rating: "good", error_context: "", practiced_at: "2026-12-01T12:00:00.000Z" },
    { id: "e3", rating: "good", error_context: "", practiced_at: "2026-12-04T12:00:00.000Z" },
  ], "p1", "2026-12-12T12:00:00.000Z");
  expect(sorted.fsrs_lapses).toBe(1);
  expect(sorted.last_error_context).toBe("forgot meaning");
  expect(sorted.practice_count).toBe(4);

  expect(() => replayPracticeEvents([], "p1", base)).toThrow();

  const goodState = replayPracticeEvents(
    [
      { id: "e0", rating: "good", error_context: "", practiced_at: base },
      { id: "e1", rating: "good", error_context: "", practiced_at: day1 },
    ],
    "p1",
    day1,
  );
  const rPast = estimateRetrievability(goodState, new Date(Date.parse(day1) - 86_400_000));
  const r0 = estimateRetrievability(goodState, new Date(day1));
  const r3 = estimateRetrievability(goodState, new Date(Date.parse(day1) + 3 * 86_400_000));
  const r30 = estimateRetrievability(goodState, new Date(Date.parse(day1) + 30 * 86_400_000));
  expect(rPast).toBe(r0);
  expect(r0!).toBeGreaterThan(r3!);
  expect(r3!).toBeGreaterThan(r30!);
  expect(estimateRetrievability(null, new Date(day1))).toBeNull();

  const summary = presentPracticeSummary(goodState, new Date(day1));
  expect(summary).toMatchObject({
    practiceCount: 2,
    successCount: 2,
    failureCount: 0,
    ratings: { again: 0, hard: 0, good: 2, easy: 0 },
  });
  expect(summary).not.toHaveProperty("fsrs_stability");
  expect(summary).not.toHaveProperty("fsrs_difficulty");
});

it("never counts a missed card as learned", () => {
  expect(hasReachedLearned({ fsrs_scheduled_days: 89, last_rating: "good" })).toBe(false);
  expect(hasReachedLearned({ fsrs_scheduled_days: 90, last_rating: "good" })).toBe(true);
  expect(hasReachedLearned({ fsrs_scheduled_days: 90, last_rating: "again" })).toBe(false);
});
