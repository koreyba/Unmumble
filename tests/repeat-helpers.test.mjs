import assert from "node:assert/strict";
import test from "node:test";
import {
  findBoardItem,
  formatDue,
  formatPast,
  matchesSearch,
  predictFirstReviewItem,
  predictNextReviewItem,
  ratingLabel,
  sortUpcomingItems,
  willMoveToLearned,
} from "../app/components/workspace/repeat-format.ts";

const t = (id, values) => values
  ? `${id}:${Object.entries(values).map(([k, v]) => `${k}=${v}`).join(",")}`
  : id;

const base = "2026-12-22T12:00:00.000Z";

function makeItem(overrides = {}) {
  return {
    phraseId: "p-1",
    text: "run into",
    sourceType: "custom",
    category: "learning",
    translation: "случайно встретить",
    context: "I ran into Alex.",
    problematic: false,
    nextDays: { again: 1, hard: 2, good: 5, easy: 10 },
    practice: {
      practiceCount: 2,
      successCount: 1,
      failureCount: 1,
      ratings: { again: 1, hard: 0, good: 1, easy: 0 },
      lastRating: "again",
      lastErrorContext: "confused with run across",
      lastPracticedAt: "2026-12-20T12:00:00.000Z",
      nextReviewAt: "2026-12-24T12:00:00.000Z",
      retrievability: 0.8,
    },
    ...overrides,
  };
}

test("formatPast and formatDue format calendar day offsets across time zones and guard invalid dates", () => {
  assert.equal(formatPast(t, "2026-12-22T11:00:00.000Z", base, "UTC"), "practice.time.today");
  assert.equal(formatPast(t, "2026-12-20T12:00:00.000Z", base, "UTC"), "repeat.daysAgo:count=2");
  // Europe/Zagreb (UTC+1): 22:30Z is Dec 22 23:30 local, 23:30Z is Dec 23 00:30 local.
  assert.equal(formatPast(t, "2026-12-22T22:30:00.000Z", "2026-12-22T23:30:00.000Z", "Europe/Zagreb"), "repeat.daysAgo:count=1");
  assert.equal(formatPast(t, "2026-12-22T22:30:00.000Z", "2026-12-22T23:30:00.000Z", "UTC"), "practice.time.today");
  assert.equal(formatPast(t, "2026-12-22T22:30:00.000Z", "2026-12-22T23:30:00.000Z"), "practice.time.today");
  assert.equal(formatPast(t, "invalid", base, "UTC"), "practice.time.today");

  assert.equal(formatDue(t, "2026-12-22T12:00:00.000Z", base, "UTC"), "practice.time.today");
  assert.equal(formatDue(t, "2026-12-22T13:00:00.000Z", base, "UTC"), "practice.time.today");
  assert.equal(formatDue(t, "2026-12-22T23:59:59.999Z", base, "UTC"), "practice.time.today");
  assert.equal(formatDue(t, "2026-12-23T00:00:00.000Z", base, "UTC"), "repeat.tomorrow");
  assert.equal(formatDue(t, "2026-12-23T22:00:00.000Z", "2026-12-22T08:00:00.000Z", "UTC"), "repeat.tomorrow");
  assert.equal(formatDue(t, "2026-12-24T12:00:00.000Z", base, "UTC"), "repeat.inDays:count=2");
  assert.equal(formatDue(t, "2026-12-25T12:00:00.000Z", base, "UTC"), "repeat.inDays:count=3");
  assert.equal(formatDue(t, "2026-12-21T12:00:00.000Z", base, "UTC"), "practice.time.today");
  // Europe/Zagreb (UTC+1 in winter): 2026-12-22T22:30Z is 23:30 local, 2026-12-22T23:30Z is 00:30 Dec 23 local.
  assert.equal(formatDue(t, "2026-12-22T23:30:00.000Z", "2026-12-22T22:30:00.000Z", "Europe/Zagreb"), "repeat.tomorrow");
  assert.equal(formatDue(t, "2026-12-22T23:30:00.000Z", "2026-12-22T22:30:00.000Z", "UTC"), "practice.time.today");
  // Omitted and invalid timeZones default safely to UTC (matching server fallback).
  assert.equal(formatDue(t, "2026-12-22T23:30:00.000Z", "2026-12-22T22:30:00.000Z"), "practice.time.today");
  assert.equal(formatDue(t, "2026-12-22T23:30:00.000Z", "2026-12-22T22:30:00.000Z", "Mars/Olympus"), "practice.time.today");
  // DST spring-forward in America/New_York: 23:30 EST Mar 7 + 24h lands at 00:30 EDT Mar 9 (2 calendar dates ahead).
  assert.equal(formatDue(t, "2026-03-09T04:30:00.000Z", "2026-03-08T04:30:00.000Z", "America/New_York"), "repeat.inDays:count=2");
  // DST fall-back 25h day in America/New_York: 00:30 EDT Nov 1 + 24h lands at 23:30 EST Nov 1 (same calendar date).
  assert.equal(formatDue(t, "2026-11-02T04:30:00.000Z", "2026-11-01T04:30:00.000Z", "America/New_York"), "practice.time.today");
  assert.equal(formatDue(t, "2026-11-02T04:30:00.000Z", "2026-11-01T04:30:00.000Z", "America/New_York", 1), "repeat.tomorrow");
  assert.equal(formatDue(t, "invalid", base, "UTC"), "practice.time.today");
});

test("ratingLabel, matchesSearch, and findBoardItem handle lookup cleanly", () => {
  assert.equal(ratingLabel(t, "again"), "repeat.ratingAgain");
  assert.equal(ratingLabel(t, "easy"), "repeat.ratingEasy");

  const item = makeItem();
  assert.equal(matchesSearch(item, ""), true);
  assert.equal(matchesSearch(item, "run into"), true);
  assert.equal(matchesSearch(item, "run across"), false);
  assert.equal(matchesSearch(item, "встретить"), true);
  assert.equal(matchesSearch(item, "alex"), true);
  assert.equal(matchesSearch(item, "missing"), false);

  const board = {
    evaluatedAt: base,
    unpracticed: [],
    dueToday: [makeItem({ phraseId: "d1" })],
    problematic: [makeItem({ phraseId: "p1" })],
    upcoming: [makeItem({ phraseId: "u1" })],
  };
  assert.equal(findBoardItem(board, "d1")?.phraseId, "d1");
  assert.equal(findBoardItem(board, "p1")?.phraseId, "p1");
  assert.equal(findBoardItem(board, "u1")?.phraseId, "u1");
  assert.equal(findBoardItem(board, "none"), null);
  assert.equal(findBoardItem(null, "d1"), null);
});

test("predictFirstReviewItem schedules a word just added to review for tomorrow", () => {
  const fresh = makeItem({ practice: null, nextDays: undefined });
  assert.equal(matchesSearch(fresh, "встретить"), true);
  assert.equal(matchesSearch(fresh, "run across"), false);

  const added = predictFirstReviewItem(fresh, base);
  assert.equal(added.problematic, false);
  assert.equal(added.practice.nextReviewAt, "2026-12-23T12:00:00.000Z");
  assert.equal(added.practice.lastRating, "good");
  assert.deepEqual(added.practice.ratings, { again: 0, hard: 0, good: 1, easy: 0 });
});

test("predictNextReviewItem and sortUpcomingItems order upcoming rows deterministically", () => {
  const item = makeItem({ phraseId: "b" });
  const predicted = predictNextReviewItem(item, "easy", base);
  assert.equal(predicted.practice.lastRating, "easy");
  assert.equal(predicted.practice.nextReviewAt, "2027-01-01T12:00:00.000Z");

  const withoutPreview = makeItem({ nextDays: undefined });
  assert.equal(predictNextReviewItem(withoutPreview, "good", base).practice.nextReviewAt, withoutPreview.practice.nextReviewAt);

  const a = makeItem({ phraseId: "a", practice: { ...item.practice, nextReviewAt: "2026-12-25T12:00:00.000Z" } });
  const c = makeItem({ phraseId: "c", practice: { ...item.practice, nextReviewAt: "2026-12-25T12:00:00.000Z" } });
  const sorted = sortUpcomingItems([predicted, c, a]);
  assert.deepEqual(sorted.map((entry) => entry.phraseId), ["a", "c", "b"]);
});

test("willMoveToLearned follows the setting, the grade and the 90-day gap", () => {
  const item = makeItem({ nextDays: { again: 120, hard: 60, good: 90, easy: 300 } });
  assert.equal(willMoveToLearned(item, "good", true), true);
  assert.equal(willMoveToLearned(item, "easy", true), true);
  assert.equal(willMoveToLearned(item, "good", false), false);
  assert.equal(willMoveToLearned(item, "hard", true), false);
  assert.equal(willMoveToLearned(item, "again", true), false);
  assert.equal(willMoveToLearned(makeItem({ nextDays: undefined }), "easy", true), false);
});
