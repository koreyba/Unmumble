import { expect, it } from "vitest";
import { boardFromSnapshot, type ReviewSnapshot } from "@/lib/vocabulary/review-snapshot";
import { getReviewSnapshot } from "@/lib/vocabulary/review-queue";
import { recordPracticeReviews } from "@/lib/vocabulary/log-reviews";
import { db } from "./fixtures";

// A fixed wire example catches simultaneous changes to the producer and consumer.
const saved: ReviewSnapshot = {
  format: "queue-v1", evaluatedAt: "2026-12-03T12:00:00.000Z",
  today: { startIso: "2026-12-03T00:00:00.000Z", endIso: "2026-12-04T00:00:00.000Z" },
  autoMoveToLearned: false,
  practiced: [[
    ["c-learn-1", "run into", "custom", "случайно встретить", "I ran into Sam."],
    '[1,1,0,0,0,"missed","again","2026-12-02T10:00:00.000Z","2026-12-03T10:00:00.000Z",0,0,0,1,"learning"]',
    0, 0,
  ]],
  unpracticed: [["c-learn-2", "run into", "custom", "врезаться", "Run into a wall."]],
};

it("reads the original queue-v1 positions independently of today's encoder", () => {
  const board = boardFromSnapshot(saved);
  expect(board.dueToday).toMatchObject([{
    phraseId: "c-learn-1", text: "run into", sourceType: "custom",
    translation: "случайно встретить", context: "I ran into Sam.",
    practice: { lastRating: "again", lastErrorContext: "missed", nextReviewAt: "2026-12-03T10:00:00.000Z" },
  }]);
  expect(board.unpracticed).toMatchObject([{ translation: "врезаться", context: "Run into a wall." }]);
});

it("still produces queue-v1 for an older client", async () => {
  for (const [id, , , , context] of [saved.practiced[0][0], saved.unpracticed[0]]) {
    await db.prepare("UPDATE phrases SET context = ? WHERE id = ?").bind(context, id).run();
  }
  await recordPracticeReviews(db, "alice", [{ phraseId: "c-learn-1", rating: "again", errorContext: "missed" }],
    new Date("2026-12-02T10:00:00Z"));
  const result = await getReviewSnapshot(db, "alice", new Date(saved.evaluatedAt), "UTC");
  expect(result.practiced).toEqual(saved.practiced);
  expect(result.unpracticed).toContainEqual(saved.unpracticed[0]);
});

it("rejects malformed dates and truncated cards during decode, before the learner reveals the card", () => {
  const [card, schedule, stability, difficulty] = saved.practiced[0];
  for (const bad of [
    { today: {} },
    { today: { ...saved.today, endIso: saved.evaluatedAt } },
    { evaluatedAt: "bad" },
    { unpracticed: [card.slice(0, 4)] },
    { practiced: [[card, schedule.replace("2026-12-03T10:00:00.000Z", "2026-12-03X"), stability, difficulty]] },
    { practiced: [[card, schedule.replace("2026-12-02T10:00:00.000Z", ""), stability, difficulty]] },
  ]) {
    expect(() => boardFromSnapshot({ ...saved, ...bad } as ReviewSnapshot)).toThrow();
  }
});
