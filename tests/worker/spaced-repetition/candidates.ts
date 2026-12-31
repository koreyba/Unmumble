import { expect, it } from "vitest";
import { getReviewBoard, getReviewCandidates, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";
import { db, seedReviewedMeanings } from "./fixtures";
import { callMcp } from "./mcp";

it("ranks due learning candidates and adds learned cards only on request (never to_learn or future)", async () => {
  await seedReviewedMeanings();
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-race", rating: "hard", errorContext: "slow" },
  ], new Date("2026-12-05T10:00:00.000Z"));
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learned-1", rating: "good" },
  ], new Date("2026-12-01T12:00:00.000Z"));
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-3", rating: "again", errorContext: "total miss" },
  ], new Date("2026-12-02T12:00:00.000Z"));
  // Future-due card: first exposure on Dec 8 -> second review 'easy' on Dec 9 (+8d = Dec 17 > Dec 10) must be excluded.
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-future", rating: "good" },
  ], new Date("2026-12-08T12:00:00.000Z"));
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-future", rating: "easy" },
  ], new Date("2026-12-09T12:00:00.000Z"));

  const now = new Date("2026-12-10T12:00:00.000Z");
  const all = await getReviewCandidates(db, "alice", { limit: 10, includeLearned: true, now });
  const ids = all.candidates.map(c => c.phraseId);
  expect(ids).not.toContain("c-to-learn");
  expect(ids).not.toContain("a02");
  expect(ids).not.toContain("c-bob");
  expect(ids).not.toContain("c-learned-new");
  expect(ids).not.toContain("c-future");
  expect(ids.indexOf("c-learned-1")).toBeLessThan(ids.indexOf("c-delete-me"));
  expect(all.candidates.find(c => c.phraseId === "c-learn-3")?.reason).toBe("recent_again");
  expect(all.candidates.find(c => c.phraseId === "c-learned-1")?.reason).toBe("due_learned");
  expect(all.candidates.find(c => c.phraseId === "a01")?.reason).toBe("new");

  const truncated = await getReviewCandidates(db, "alice", { limit: 1, includeNew: false, now });
  expect(truncated.candidates).toHaveLength(1);
  expect(truncated.counts.dueLearning).toBe(4);
  expect(truncated.counts.newLearning).toBe(4);

  const withoutLearned = await getReviewCandidates(db, "alice", { includeNew: false, now });
  expect(withoutLearned.candidates.every(c => c.category === "learning" && c.reason !== "new")).toBe(true);
  expect(withoutLearned.counts.dueLearned).toBe(0);

  const learnedOnly = await getReviewCandidates(db, "alice", { category: "learned", now });
  expect(learnedOnly.candidates.map(c => c.phraseId)).toEqual(["c-learned-1", "c-learned-new"]);
  expect(learnedOnly.counts).toMatchObject({ dueLearning: 0, dueLearned: 1, newLearning: 0, newLearned: 1 });

  const learnedDueOnly = await getReviewCandidates(db, "alice", { category: "learned", includeNew: false, now });
  expect(learnedDueOnly.candidates.map(c => c.phraseId)).toEqual(["c-learned-1"]);

  // Conflicting flags are rejected over MCP.
  expect((await callMcp("get_review_candidates", { category: "learned", includeLearned: false })).isError).toBe(true);
});

it("ranks day-one cards ahead of older reviews without exposing internal flags", async () => {
  // Day-1 first-practice cards rank ahead of older multi-review cards while keeping placeholder retrievability 0.9.
  const rankUser = "rank-user";
  await db.batch([
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'rank@example.org', 'Rank', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')").bind(rankUser),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('r-old', 'old forgotten', 'old forgotten', 'старое', 'custom', 'rank-user', 'rk1', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z'),
      ('r-new-day1', 'yesterday easy', 'yesterday easy', 'вчерашнее', 'custom', 'rank-user', 'rk2', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('rank-user', 'r-old', 'learning_now', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z'),
      ('rank-user', 'r-new-day1', 'learning_now', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')`),
  ]);
  await recordPracticeReviews(db, rankUser, [{ phraseId: "r-old", rating: "again" }], new Date("2026-11-01T10:00:00.000Z"));
  await recordPracticeReviews(db, rankUser, [{ phraseId: "r-old", rating: "good" }], new Date("2026-11-02T10:00:00.000Z"));
  await recordPracticeReviews(db, rankUser, [{ phraseId: "r-new-day1", rating: "easy" }], new Date("2026-12-22T10:00:00.000Z"));
  const rankNow = new Date("2026-12-23T12:00:00.000Z");
  const rankBoard = await getReviewBoard(db, rankUser, rankNow, "UTC");
  expect(rankBoard.dueToday.map(i => i.phraseId)).toEqual(["r-new-day1", "r-old"]);
  expect(rankBoard.dueToday[0].practice.retrievability).toBeCloseTo(0.9, 16);
  expect(rankBoard.dueToday[0]).not.toHaveProperty("firstLearning");
  expect(rankBoard.dueToday[1].practice.retrievability).toBeLessThan(0.9);
  const rankCandidates = await getReviewCandidates(db, rankUser, { includeNew: false, now: rankNow, timeZone: "UTC" });
  expect(rankCandidates.candidates.map(c => c.phraseId)).toEqual(["r-new-day1", "r-old"]);
  expect(rankCandidates.candidates[0]).not.toHaveProperty("firstLearning");
});
