import { expect, it, vi } from "vitest";
import * as fsrs from "@/lib/vocabulary/fsrs-engine";
import { recordPracticeReviews } from "@/lib/vocabulary/log-reviews";
import { getReviewBoard, getReviewCount, getReviewSnapshot } from "@/lib/vocabulary/review-queue";
import { boardFromSnapshot } from "@/lib/vocabulary/review-snapshot";
import { scheduleKeys } from "@/lib/vocabulary/review-rows";
import { seedBoard } from "./board-fixture";
import { db } from "./fixtures";

it("keeps the positional queue-v1 schedule readable by earlier builds", () => {
  expect(scheduleKeys).toEqual([
    "practice_count", "again_count", "hard_count", "good_count", "easy_count",
    "last_error_context", "last_rating", "last_practiced_at", "next_review_at",
    "fsrs_state", "fsrs_reps", "fsrs_lapses", "fsrs_scheduled_days", "fsrs_schedule_status",
  ]);
});

it("round-trips every section and projects only revealed cards at the original evaluation time", async () => {
  const user = await seedBoard();
  const now = new Date("2026-12-10T12:00:00Z");
  const zone = "Europe/Zagreb";
  const expected = await getReviewBoard(db, user, now, zone);
  const preview = vi.spyOn(fsrs, "previewNextReviewDays");
  try {
    const json = JSON.stringify(await getReviewSnapshot(db, user, now, zone));
    const utf8 = new TextEncoder();
    expect(utf8.encode(json).byteLength).toBeLessThan(utf8.encode(JSON.stringify(expected)).byteLength * 0.6);
    expect(json).not.toContain("hidden");
    const board = boardFromSnapshot(JSON.parse(json));
    expect(preview).not.toHaveBeenCalled();
    const card = board.upcoming[0];
    expect(card.nextDays?.good).toBe(expected.upcoming[0].nextDays?.good);
    expect(card.nextDays?.easy).toBe(expected.upcoming[0].nextDays?.easy);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledWith(expect.anything(), now);
    expect(JSON.parse(JSON.stringify(board))).toEqual(expected);
  } finally {
    preview.mockRestore();
  }
});

it("keeps a card reviewed on the 25-hour day out of today's queue and observes edits on another device", async () => {
  const zone = "Europe/Zagreb";
  const now = new Date("2026-10-25T22:30:00Z");
  const rated = await recordPracticeReviews(db, "alice", [{ phraseId: "c-learn-1", rating: "good" }],
    new Date("2026-10-24T22:05:00Z"));
  expect(rated.recorded).toBe(1);
  const read = async () => boardFromSnapshot(await getReviewSnapshot(db, "alice", now, zone));
  const board = await read();
  expect(board.upcoming[0].phraseId).toBe("c-learn-1");
  expect((await getReviewCount(db, "alice", now, zone)).dueCount).toBe(0);
  const tomorrow = new Date("2026-10-25T23:00:00Z");
  expect((await getReviewCount(db, "alice", tomorrow, zone)).dueCount).toBe(1);
  expect(board).toEqual(await getReviewBoard(db, "alice", now, zone));
  await db.prepare("DELETE FROM phrase_progress WHERE user_id = 'alice' AND phrase_id = 'c-learn-2'").run();
  expect(board.unpracticed.some(item => item.phraseId === "c-learn-2")).toBe(true);
  expect((await read()).unpracticed.some(item => item.phraseId === "c-learn-2")).toBe(false);
});
