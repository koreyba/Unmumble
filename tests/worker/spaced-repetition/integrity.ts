import { expect, it } from "vitest";
import { editPracticePhrase, readPracticePhrase } from "@/lib/vocabulary/edit-practice-phrase";
import { recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";

it("enforces SQLite CHECK constraints for practice events and state", async () => {
  // Invalid rating & note on good/easy rejected by CHECK.
  await expect(db.prepare(
    "INSERT INTO phrase_practice_events (id, user_id, phrase_id, rating, error_context, practiced_at) VALUES ('bad1', 'alice', 'c-learn-1', 'ok', '', '2026-12-01T00:00:00.000Z')",
  ).run()).rejects.toThrow();
  await expect(db.prepare(
    "INSERT INTO phrase_practice_events (id, user_id, phrase_id, rating, error_context, practiced_at) VALUES ('bad2', 'alice', 'c-learn-1', 'good', 'note', '2026-12-01T00:00:00.000Z')",
  ).run()).rejects.toThrow();
  await expect(db.prepare(
    `INSERT INTO phrase_practice_events (id, user_id, phrase_id, rating, error_context, practiced_at) VALUES ('bad3', 'alice', 'c-learn-1', 'again', '${"x".repeat(201)}', '2026-12-01T00:00:00.000Z')`,
  ).run()).rejects.toThrow();
  await expect(db.prepare(
    `INSERT INTO phrase_practice_state (
      user_id, phrase_id, practice_count, again_count, hard_count, good_count, easy_count,
      last_error_context, last_rating, last_practiced_at, next_review_at,
      fsrs_state, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses,
      fsrs_scheduled_days, fsrs_learning_step, fsrs_schedule_status, updated_at
    ) VALUES ('alice', 'c-to-learn', 1, 1, 0, 0, 0, '', 'again', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', 2, -1, 5, 1, 0, 1, 0, 'review', '2026-12-01T00:00:00.000Z')`,
  ).run()).rejects.toThrow();
  await expect(db.prepare(
    `INSERT INTO phrase_practice_state (
      user_id, phrase_id, practice_count, again_count, hard_count, good_count, easy_count,
      last_error_context, last_rating, last_practiced_at, next_review_at,
      fsrs_state, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses,
      fsrs_scheduled_days, fsrs_learning_step, fsrs_schedule_status, updated_at
    ) VALUES ('alice', 'c-to-learn', 2, 1, 0, 0, 0, '', 'again', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', 2, 1, 5, 1, 0, 1, 0, 'review', '2026-12-01T00:00:00.000Z')`,
  ).run()).rejects.toThrow();
});

it("cascades phrase deletion to both practice events and state", async () => {
  // Both rows must exist before checking their cascades.
  const seeded = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-delete-me", rating: "easy" },
  ], new Date("2026-12-01T12:00:00.000Z"));
  expect(seeded.recorded).toBe(1);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-delete-me'").first("n")).toBe(1);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'alice' AND phrase_id = 'c-delete-me'").first("n")).toBe(1);
  await db.prepare("DELETE FROM phrases WHERE id = 'c-delete-me' AND owner_id = 'alice'").run();
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-delete-me'").first("n")).toBe(0);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'alice' AND phrase_id = 'c-delete-me'").first("n")).toBe(0);
});

it("cascades user deletion to both practice events and state", async () => {
  // User delete cascades.
  await recordPracticeReviews(db, "temp-user", [{ phraseId: "c-temp", rating: "good" }], new Date("2026-12-01T12:00:00.000Z"));
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_state WHERE user_id = 'temp-user'").first("n")).toBe(1);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'temp-user'").first("n")).toBe(1);
  await db.prepare("DELETE FROM users WHERE id = 'temp-user'").run();
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_state WHERE user_id = 'temp-user'").first("n")).toBe(0);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'temp-user'").first("n")).toBe(0);
});

it("keeps catalog practice isolated when one learner forks a phrase", async () => {
  // Catalog fork moves only Alice's practice memory and leaves Bob's intact on a01.
  await recordPracticeReviews(db, "alice", [{ phraseId: "a01", rating: "hard", errorContext: "missed elision" }], new Date("2026-12-03T12:00:00.000Z"));
  await recordPracticeReviews(db, "bob", [{ phraseId: "a01", rating: "easy" }], new Date("2026-12-03T12:00:00.000Z"));
  const entry = await readPracticePhrase(db, "alice", "a01");
  expect(entry).not.toBeNull();
  const forkedId = await editPracticePhrase(db, "alice", entry!, {
    text: "tell him now",
    translation: entry!.translation || "скажи ему сейчас",
    context: entry!.context,
  });
  expect(forkedId).toBeTruthy();
  expect(forkedId).not.toBe("a01");
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'a01'").first("n")).toBe(0);
  expect(await db.prepare("SELECT last_error_context FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = ?").bind(forkedId).first("last_error_context"))
    .toBe("missed elision");
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'alice' AND phrase_id = ?").bind(forkedId).first("n")).toBe(1);
  expect(await db.prepare("SELECT last_rating FROM phrase_practice_state WHERE user_id = 'bob' AND phrase_id = 'a01'").first("last_rating")).toBe("easy");
});
