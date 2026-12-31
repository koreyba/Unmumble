import { expect, it } from "vitest";
import { getReviewBoard } from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";
import { seedBoard } from "./board-fixture";

it("builds non-overlapping getReviewBoard sections over learning cards only", async () => {
  const userId = await seedBoard();
  const board = await getReviewBoard(db, userId, new Date("2026-12-10T12:00:00.000Z"));
  expect(board.dueToday.map(i => i.phraseId)).toEqual(["b-due"]);
  expect(board.dueToday[0].problematic).toBe(true);
  expect(board.problematic.map(i => i.phraseId)).toEqual(["b-problem"]);
  expect(board.upcoming.map(i => i.phraseId)).toEqual(["b-upcoming"]);
  // Never-practiced Learning Now cards are listed so they can join review; to_learn stays out.
  expect(board.unpracticed).toEqual([{
    phraseId: "b-unpracticed",
    text: "fresh word",
    sourceType: "custom",
    category: "learning",
    translation: "новое",
    context: "",
    problematic: false,
    practice: null,
  }]);
  expect(board.dueToday[0].nextDays).toEqual({ again: 1, hard: 2, good: 3, easy: 8 });

  // Inside the 20m debounce window of a 1st-learning card, nextDays reports 1d across all grades.
  const withinDebounceBoard = await getReviewBoard(db, userId, new Date("2026-12-01T10:10:00.000Z"));
  expect(withinDebounceBoard.problematic.find(i => i.phraseId === "b-due")?.nextDays).toEqual({
    again: 1, hard: 1, good: 1, easy: 1,
  });
});
