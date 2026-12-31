/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getProgress } from "@/lib/progress/store";
import { deletePracticeEvent, getReviewBoard, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";
import { db, resetReviewCards } from "./spaced-repetition/fixtures";

// Keep one Worker entry point and one migration pass. Select any scenario with -t.
import "./spaced-repetition/fsrs";
import "./spaced-repetition/validation";
import "./spaced-repetition/recording";
import "./spaced-repetition/concurrency";
import "./spaced-repetition/query-plan";
import "./spaced-repetition/candidates";
import "./spaced-repetition/calendar";
import "./spaced-repetition/upcoming";
import "./spaced-repetition/history";
import "./spaced-repetition/mcp-validation";
import "./spaced-repetition/rollback";
import "./spaced-repetition/integrity";
import "./spaced-repetition/board";
import "./spaced-repetition/snapshot";
import "./spaced-repetition/snapshot-contract";
import "./spaced-repetition/undo";
import "./spaced-repetition/auto-learned";

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  // MCP tools use the server clock even when the underlying query accepts an explicit date.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T07:00:00.000Z"));
  await resetReviewCards();
});

afterEach(() => {
  vi.useRealTimers();
});

it("keeps every first grade due tomorrow when the learner joins the leaderboard", async () => {
  const learner = "first-review-learner";
  const now = new Date("2026-12-10T12:00:00.000Z");
  const tomorrow = new Date("2026-12-11T12:00:00.000Z");
  const reviews = [
    { phraseId: "a01", rating: "again" },
    { phraseId: "a02", rating: "hard" },
    { phraseId: "a03", rating: "good" },
    { phraseId: "a04", rating: "easy" },
  ] as const;
  await db.batch([
    db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?1, ?2, ?2)").bind(learner, now.toISOString()),
    ...reviews.map(({ phraseId }) => db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES (?1, ?2, 'learning_now', ?3, ?3)
    `).bind(learner, phraseId, now.toISOString())),
  ]);
  expect((await recordPracticeReviews(db, learner, reviews, now)).recorded).toBe(4);
  const { personal } = await getProgress(db, learner, "UTC", now, { joined: true });
  expect(personal).toMatchObject({ practice: 4, recall: null });
  expect((await getReviewBoard(db, learner, now)).dueToday).toEqual([]);
  const { dueToday } = await getReviewBoard(db, learner, tomorrow);
  expect(dueToday).toHaveLength(4);
  for (const { phraseId, rating } of reviews) {
    expect(dueToday.find(item => item.phraseId === phraseId)?.practice).toMatchObject({
      practiceCount: 1, lastRating: rating, nextReviewAt: tomorrow.toISOString(),
    });
  }
});

it("moves a card from unpracticed to scheduled on its first rating and back when that event is deleted", async () => {
  const userId = "fresh-user";
  const at = "2026-12-01T00:00:00.000Z";
  await db.batch([
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'fresh@example.org', 'Fresh', ?, ?)").bind(userId, at, at),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('f-old', 'old word', 'old word', 'старое', 'custom', 'fresh-user', 'fk1', ?1, ?1),
      ('f-new', 'new word', 'new word', 'новое', 'custom', 'fresh-user', 'fk2', ?1, ?1),
      ('f-learned', 'known word', 'known word', 'знакомое', 'custom', 'fresh-user', 'fk3', ?1, ?1),
      ('f-to-learn', 'later word', 'later word', 'потом', 'custom', 'fresh-user', 'fk4', ?1, ?1)`).bind(at),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('fresh-user', 'f-old', 'learning_now', ?1, '2026-12-02T00:00:00.000Z'),
      ('fresh-user', 'f-new', 'learning_now', ?1, '2026-12-05T00:00:00.000Z'),
      ('fresh-user', 'f-learned', 'learned', ?1, '2026-12-08T00:00:00.000Z'),
      ('fresh-user', 'f-to-learn', 'to_learn', ?1, '2026-12-09T00:00:00.000Z')`).bind(at),
  ]);

  const now = new Date("2026-12-10T12:00:00.000Z");
  const before = await getReviewBoard(db, userId, now);
  expect(before.unpracticed.map(i => i.phraseId)).toEqual(["f-new", "f-old"]);
  expect([...before.dueToday, ...before.problematic, ...before.upcoming]).toEqual([]);

  const rated = await recordPracticeReviews(db, userId, [{ phraseId: "f-new", rating: "good" }], now);
  expect(rated.results[0]).toMatchObject({ ok: true, practice: { nextReviewAt: "2026-12-11T12:00:00.000Z" } });
  const after = await getReviewBoard(db, userId, now);
  expect(after.unpracticed.map(i => i.phraseId)).toEqual(["f-old"]);
  expect(after.upcoming.map(i => i.phraseId)).toEqual(["f-new"]);

  await deletePracticeEvent(db, userId, "f-new", rated.results[0].eventId!, now);
  const undone = await getReviewBoard(db, userId, now);
  expect(undone.unpracticed.map(i => i.phraseId)).toEqual(["f-new", "f-old"]);
  expect(undone.upcoming).toEqual([]);
});
