/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { getProgress } from "@/lib/progress/store";
import {
  deletePracticeEvent, getReviewBoard, getUpcomingReviews, recordPracticeReviews,
} from "@/lib/vocabulary/spaced-repetition";

const db = env.DB;
const userId = "review-calendar";
const ratings = ["again", "hard", "good", "easy"] as const;
const cards = ratings.map(rating => ({ phraseId: "calendar-" + rating, rating }));

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.batch(cards.map(({ phraseId }) => db.prepare(
    "INSERT INTO phrases (id, text, pattern, source_type, created_at, updated_at) VALUES (?, ?, '', 'preset', 'x', 'x')"
  ).bind(phraseId, phraseId)));
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM users WHERE id = ?").bind(userId),
    db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, 'x', 'x')").bind(userId),
    ...cards.map(({ phraseId }) => db.prepare(
      "INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES (?, ?, 'learning_now', 'x', 'x')"
    ).bind(userId, phraseId)),
  ]);
});

async function checkCalendar(at: Date, zone: string, tomorrow: string, count: number) {
  const snapshot = await getProgress(db, userId, zone, at);
  const upcoming = await getUpcomingReviews(db, userId, { now: at, timeZone: zone, toDay: 1 });
  const board = await getReviewBoard(db, userId, new Date(tomorrow), zone);
  expect(upcoming.dueToday).toBe(0);
  expect(upcoming.cards).toHaveLength(count);
  expect(board.dueToday.map(item => item.phraseId).sort()).toEqual(upcoming.cards.map(item => item.phraseId).sort());
  expect(snapshot.personal.tomorrow).toBe(count);
  expect(snapshot.personal.ready).toBe(board.unpracticed.length);
}

it.each([
  ["New York fall back", "2026-11-01T04:30:00Z", "America/New_York", "2026-11-02T05:01:00Z", 4],
  ["Zagreb spring forward", "2026-03-28T23:30:00Z", "Europe/Zagreb", "2026-03-29T22:01:00Z", 4],
  ["late before a short Sunday", "2026-03-28T22:30:00Z", "Europe/Zagreb", "2026-03-28T23:01:00Z", 0],
  ["ordinary day", "2026-02-01T10:00:00Z", "UTC", "2026-02-02T00:01:00Z", 4],
] as const)("agrees with the next Review day for all first ratings, including Undo (%s)", async (_, time, zone, next, count) => {
  const now = new Date(time);
  const outcome = await recordPracticeReviews(db, userId, cards, now);
  expect(outcome.recorded).toBe(cards.length);
  const state = () => db.prepare(
    "SELECT DISTINCT next_review_at AS due FROM phrase_practice_state WHERE user_id = ?"
  ).bind(userId).all();
  const due = new Date(now.getTime() + 86_400_000).toISOString();
  expect((await state()).results).toEqual([{ due }]);
  await checkCalendar(now, zone, next, count);
  const event = outcome.results[0];
  expect(await deletePracticeEvent(db, userId, cards[0].phraseId, event.eventId!, now)).toMatchObject({ deleted: true });
  await checkCalendar(now, zone, next, Math.max(0, count - 1));
  expect((await state()).results).toEqual([{ due }]);
});

it("recomputes the local day when the learner changes zone without changing the saved schedule", async () => {
  const now = new Date("2026-03-28T22:30:00Z");
  await recordPracticeReviews(db, userId, cards, now);
  await checkCalendar(now, "Europe/Zagreb", "2026-03-28T23:01:00Z", 0);
  await checkCalendar(now, "UTC", "2026-03-29T00:01:00Z", 4);
  await checkCalendar(now, "Europe/Zagreb", "2026-03-28T23:01:00Z", 0);
});
