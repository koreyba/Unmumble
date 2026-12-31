/// <reference types="@cloudflare/vitest-plugin/types" />
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { practiceMemoryTools } from "../../lib/agent-tools/practice-memory";
import { vocabularyTools } from "../../lib/agent-tools/vocabulary";
import { registerTools } from "../../lib/mcp/server";
import { getProgress } from "../../lib/progress/store";
import { editPracticePhrase, readPracticePhrase } from "../../lib/vocabulary/edit-practice-phrase";
import { advancePracticeState, hasReachedLearned, isFirstLearningState } from "../../lib/vocabulary/fsrs-engine";
import { INVALID_TIME_ZONE_ERROR, startOfNextLocalDayIso } from "../../lib/vocabulary/page-filters";
import {
  cleanErrorContext,
  deletePracticeEvent,
  estimateRetrievability,
  getPracticeSummary,
  getReviewBoard,
  getReviewCandidates,
  getUpcomingReviews,
  isPracticeTimestamp,
  listPracticeHistory,
  presentPracticeSummary,
  previewNextReviewDays,
  recordPracticeReviews,
  replayPracticeEvents,
  restorePracticeEvent,
  setAutoMoveToLearned,
} from "../../lib/vocabulary/spaced-repetition";

const db = env.DB;

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  // MCP tools use the server clock even when the underlying query accepts an explicit date.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T07:00:00.000Z"));
  await db.batch([
    // The user cascade test leaves c-temp with a NULL owner.
    db.prepare("DELETE FROM phrases WHERE owner_id IN ('alice', 'bob', 'temp-user') OR id = 'c-temp'"),
    db.prepare("DELETE FROM users WHERE id IN ('alice', 'bob', 'temp-user')"),
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES ('alice', 'alice@example.org', 'Alice', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'), ('bob', 'bob@example.org', 'Bob', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'), ('temp-user', 'temp@example.org', 'Temp', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')"),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('c-to-learn', 'put off', 'put off', 'откладывать', 'custom', 'alice', 'k1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learn-1', 'run into', 'run into', 'случайно встретить', 'custom', 'alice', 'k2', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learn-2', 'run into', 'run into', 'врезаться', 'custom', 'alice', 'k3', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learn-3', 'figure out', 'figure out', 'разобраться', 'custom', 'alice', 'k4', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learned-1', 'show up', 'show up', 'появиться', 'custom', 'alice', 'k5', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learned-new', 'give up', 'give up', 'сдаваться', 'custom', 'alice', 'k6', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-delete-me', 'drop by', 'drop by', 'заглянуть', 'custom', 'alice', 'k7', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-future', 'call off', 'call off', 'отменить', 'custom', 'alice', 'k8', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-rollback', 'look up', 'look up', 'искать', 'custom', 'alice', 'k9', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-race', 'bring up', 'bring up', 'поднять тему', 'custom', 'alice', 'k10', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-bob', 'hold on', 'hold on', 'подождать', 'custom', 'bob', 'k11', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-temp', 'take off', 'take off', 'взлететь', 'custom', 'temp-user', 'k12', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('alice', 'c-to-learn', 'to_learn', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('alice', 'c-learn-1', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T01:00:00.000Z'),
      ('alice', 'c-learn-2', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T02:00:00.000Z'),
      ('alice', 'c-learn-3', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T03:00:00.000Z'),
      ('alice', 'c-learned-1', 'learnt', '2026-12-01T00:00:00.000Z', '2026-12-01T04:00:00.000Z'),
      ('alice', 'c-learned-new', 'learned', '2026-12-01T00:00:00.000Z', '2026-12-01T05:00:00.000Z'),
      ('alice', 'c-delete-me', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T06:00:00.000Z'),
      ('alice', 'c-future', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T07:00:00.000Z'),
      ('alice', 'c-rollback', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T08:00:00.000Z'),
      ('alice', 'c-race', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T09:00:00.000Z'),
      ('alice', 'a01', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T10:00:00.000Z'),
      ('alice', 'a02', 'pick', '2026-12-01T00:00:00.000Z', '2026-12-01T11:00:00.000Z'),
      ('alice', 'a03', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T12:00:00.000Z'),
      ('bob', 'a01', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('bob', 'c-bob', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('temp-user', 'c-temp', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
  ]);
});

afterEach(() => {
  vi.useRealTimers();
});

async function seedReviewedMeanings() {
  const first = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: "blanked out" },
    { phraseId: "c-learn-2", rating: "good" },
  ], new Date("2026-12-02T10:00:00.000Z"));
  expect(first.recorded).toBe(2);
  const next = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "good" },
  ], new Date("2026-12-02T10:20:00.000Z"));
  expect(next.recorded).toBe(1);
}

async function callMcp(name: string, args: object, subject = "alice") {
  const server = new McpServer({ name: "test", version: "1" });
  const user = { subject, email: `${subject}@example.org`, name: subject };
  registerTools(server, [...vocabularyTools({ db, user }), ...practiceMemoryTools({ db, user })]);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(new Request("https://example.org/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/call", params: { name, arguments: args }, id: 1 }),
    }));
    const { result } = await response.json<{
      result: { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { text: string }[] };
    }>();
    return result;
  } finally {
    await server.close();
  }
}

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
    expect(estimateRetrievability(firstState, new Date(day1))).toBe(0.9);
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

it("validates errorContext and strict UTC millisecond timestamps", () => {
  expect(cleanErrorContext("again", null)).toEqual({ ok: true, value: "" });
  expect(cleanErrorContext("again", undefined)).toEqual({ ok: true, value: "" });
  expect(cleanErrorContext("again", "  wrong\n\tpreposition  ")).toEqual({ ok: true, value: "wrong preposition" });
  expect(cleanErrorContext("again", "a\u0085b\u200bc\u202ed\ufeffe")).toEqual({ ok: true, value: "a b c d e" });
  expect(cleanErrorContext("hard", "e\u0301".repeat(200))).toEqual({ ok: true, value: "\u00e9".repeat(200) });
  expect(cleanErrorContext("hard", "😀".repeat(200)).ok).toBe(true);
  expect(cleanErrorContext("hard", "😀".repeat(201)).ok).toBe(false);
  expect(cleanErrorContext("again", "x".repeat(201)).ok).toBe(false);
  expect(cleanErrorContext("good", "should fail").ok).toBe(false);
  expect(cleanErrorContext("easy", "should fail").ok).toBe(false);
  expect(cleanErrorContext("good", "   ")).toEqual({ ok: true, value: "" });
  expect(cleanErrorContext("easy", "\u200b")).toEqual({ ok: true, value: "" });

  expect(isPracticeTimestamp("2026-12-02T10:00:00.000Z")).toBe(true);
  expect(isPracticeTimestamp("2026-12-02 10:00:00")).toBe(false);
  expect(isPracticeTimestamp("2026-12-02T10:00:00Z")).toBe(false);
  expect(isPracticeTimestamp("2026-02-30T10:00:00.000Z")).toBe(false);
});

it("records batches, handles debounce/note-preservation/clock-skew, and keeps incremental state identical to replay", async () => {
  const t0 = new Date("2026-12-02T10:00:00.000Z");
  const batch = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: 'confused with "run\\across" 😀' },
    { phraseId: "c-learn-1", rating: "hard" }, // omitted errorContext preserves prior note during debounce
    { phraseId: "c-learn-2", rating: "good", errorContext: null },
    { phraseId: "c-learn-3", rating: "good", errorContext: "invalid note" },
    { phraseId: "a02", rating: "good" },
    { phraseId: "c-bob", rating: "good" },
    { phraseId: "missing-id", rating: "good" },
  ], t0);
  expect(batch.recorded).toBe(2);
  expect(batch.updated).toBe(1);
  expect(batch.failed).toBe(4);
  expect(batch.results[0]).toMatchObject({ ok: true, debounced: false });
  expect(batch.results[1]).toMatchObject({
    ok: true,
    debounced: true,
    eventId: batch.results[0].eventId,
    practice: {
      practiceCount: 1,
      successCount: 1,
      failureCount: 0,
      lastRating: "hard",
      lastErrorContext: 'confused with "run\\across" 😀',
    },
  });
  expect(batch.results[3].ok).toBe(false);
  expect(batch.results[4].ok).toBe(false);
  expect(batch.results[5].ok).toBe(false);
  expect(batch.results[6].ok).toBe(false);

  // Backward clock skew (earlier than latest.practiced_at) must debounce safely without throwing.
  const skew = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: "blanked out" },
  ], new Date(t0.getTime() - 2 * 86_400_000));
  expect(skew.updated).toBe(1);
  expect(skew.results[0].practice).toMatchObject({
    practiceCount: 1,
    failureCount: 1,
    lastPracticedAt: t0.toISOString(),
    lastErrorContext: "blanked out",
  });

  // 20m - 1ms still debounces; explicit "" clears errorContext on again/hard.
  const clearedNote = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: "" },
  ], new Date(t0.getTime() + 20 * 60_000 - 1));
  expect(clearedNote.updated).toBe(1);
  expect(clearedNote.results[0].practice?.lastErrorContext).toBe("");

  // Restore the note before advancing past exact 20m boundary.
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: "blanked out" },
  ], new Date(t0.getTime() + 20 * 60_000 - 1));

  // Exact 20m boundary creates a new event via incremental advancePracticeState.
  const t20m = new Date(t0.getTime() + 20 * 60_000);
  const second = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "good" },
  ], t20m);
  expect(second.recorded).toBe(1);
  expect(second.results[0].practice).toMatchObject({
    practiceCount: 2,
    successCount: 1,
    failureCount: 1,
    lastRating: "good",
    lastErrorContext: "blanked out",
  });

  // Verify incremental state matches full event replay exactly.
  const { results: storedEvents } = await db.prepare(
    "SELECT id, rating, error_context, practiced_at FROM phrase_practice_events WHERE user_id = 'alice' AND phrase_id = 'c-learn-1' ORDER BY practiced_at ASC, id ASC",
  ).all<{ id: string; rating: "again" | "hard" | "good" | "easy"; error_context: string; practiced_at: string }>();
  const replayed = replayPracticeEvents(storedEvents, "c-learn-1", t20m.toISOString());
  const storedState = await db.prepare(
    "SELECT fsrs_state, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, fsrs_scheduled_days, fsrs_learning_step, fsrs_schedule_status, last_rating, last_error_context, next_review_at FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-learn-1'",
  ).first();
  expect(storedState).toEqual({
    fsrs_state: replayed.fsrs_state,
    fsrs_stability: replayed.fsrs_stability,
    fsrs_difficulty: replayed.fsrs_difficulty,
    fsrs_reps: replayed.fsrs_reps,
    fsrs_lapses: replayed.fsrs_lapses,
    fsrs_scheduled_days: replayed.fsrs_scheduled_days,
    fsrs_learning_step: replayed.fsrs_learning_step,
    fsrs_schedule_status: replayed.fsrs_schedule_status,
    last_rating: replayed.last_rating,
    last_error_context: replayed.last_error_context,
    next_review_at: replayed.next_review_at,
  });

  // Categories and phrase_progress.updated_at must never change automatically.
  const statuses = await db.prepare(
    "SELECT phrase_id, status, updated_at FROM phrase_progress WHERE user_id = 'alice' AND phrase_id IN ('c-learn-1', 'c-learn-2', 'c-to-learn') ORDER BY phrase_id",
  ).all();
  expect(statuses.results).toEqual([
    { phrase_id: "c-learn-1", status: "learning_now", updated_at: "2026-12-01T01:00:00.000Z" },
    { phrase_id: "c-learn-2", status: "learning_now", updated_at: "2026-12-01T02:00:00.000Z" },
    { phrase_id: "c-to-learn", status: "to_learn", updated_at: "2026-12-01T00:00:00.000Z" },
  ]);

  // Different translations of the same spelling stay independent.
  expect(batch.results[2].practice?.practiceCount).toBe(1);
  expect(second.results[0].practice?.practiceCount).toBe(2);
});

it("keeps concurrent log_practice and deletePracticeEvent consistent and uses the due index", async () => {
  // Concurrent appends on the same card must not lose an event from practice_count.
  const t0 = new Date("2026-12-05T10:00:00.000Z");
  await Promise.all([
    recordPracticeReviews(db, "alice", [{ phraseId: "c-race", rating: "good" }], t0),
    recordPracticeReviews(db, "alice", [{ phraseId: "c-race", rating: "hard", errorContext: "slow" }], new Date(t0.getTime() + 1000)),
  ]);
  const eventCount = await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'alice' AND phrase_id = 'c-race'").first("n");
  const stateCount = await db.prepare("SELECT practice_count FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-race'").first("practice_count");
  expect(eventCount).toBe(1); // second call debounces onto the first via snapshot guard + retry
  expect(stateCount).toBe(eventCount);

  // Confirm SQLite uses idx_phrase_practice_state_user_due for the due lookup (including last_practiced_at guard).
  const plan = await db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT p.id FROM phrase_practice_state AS state
    JOIN phrase_progress AS progress ON progress.user_id = state.user_id AND progress.phrase_id = state.phrase_id
    JOIN phrases AS p ON p.id = progress.phrase_id
    WHERE state.user_id = 'alice' AND state.next_review_at < '2026-12-10T00:00:00.000Z'
      AND state.last_practiced_at < '2026-12-09T00:00:00.000Z'
      AND progress.status IN ('learning_now', 'learnt', 'learned')
  `).all<{ detail: string }>();
  expect(plan.results.map(r => r.detail).join(" ")).toContain("idx_phrase_practice_state_user_due");
});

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

it("paginates history, reverts errors accurately across middle/first/last deletes, and enforces MCP validation", async () => {
  await seedReviewedMeanings();
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-3", rating: "again", errorContext: "total miss" },
  ], new Date("2026-12-02T12:00:00.000Z"));
  const history1 = await callMcp("get_practice_history", { phraseId: "c-learn-1", limit: 1 });
  expect(history1.isError).not.toBe(true);
  const page1 = history1.structuredContent as {
    entries: Array<{ eventId: string; rating: string; errorContext: string; practicedAt: string }>;
    nextCursor: { phraseId: string; practicedAt: string; eventId: string };
    hasMore: boolean;
  };
  expect(page1.hasMore).toBe(true);
  expect(page1.entries[0].rating).toBe("good");

  const history2 = await callMcp("get_practice_history", { phraseId: "c-learn-1", limit: 1, cursor: page1.nextCursor });
  expect(history2.isError).not.toBe(true);
  expect(history2.structuredContent).toMatchObject({ hasMore: false, nextCursor: null });
  expect((history2.structuredContent?.entries as Array<{ rating: string; errorContext: string }>)[0])
    .toMatchObject({ rating: "again", errorContext: "blanked out" });

  // Strict cursor validation, mismatched phraseId, and cross-user isolation.
  expect((await callMcp("get_practice_history", { phraseId: "c-learn-2", cursor: page1.nextCursor })).isError).toBe(true);
  expect((await callMcp("get_practice_history", {
    phraseId: "c-learn-1",
    cursor: { ...page1.nextCursor, practicedAt: "2026-12-02 10:00:00" },
  })).isError).toBe(true);
  expect((await callMcp("get_practice_history", { phraseId: "c-learn-1" }, "bob")).isError).toBe(true);
  expect((await callMcp("delete_practice_event", { phraseId: "c-learn-1", eventId: page1.entries[0].eventId }, "bob")).isError).toBe(true);
  // Valid eventId with wrong phraseId must fail.
  expect((await callMcp("delete_practice_event", { phraseId: "c-learn-2", eventId: page1.entries[0].eventId })).isError).toBe(true);

  // get_phrase exposes compact practice summary and hides raw FSRS internals.
  const phrase = await callMcp("get_phrase", { phraseId: "c-learn-1" });
  expect(phrase.structuredContent?.practice).toMatchObject({
    practiceCount: 2,
    successCount: 1,
    failureCount: 1,
    lastErrorContext: "blanked out",
  });
  expect(phrase.structuredContent?.practice).not.toHaveProperty("fsrs_stability");
  expect((await callMcp("get_phrase", { phraseId: "c-to-learn" })).structuredContent?.practice).toBeNull();

  // Multi-event rollback reverting lastErrorContext after deleting the event owning it.
  await recordPracticeReviews(db, "alice", [{ phraseId: "c-rollback", rating: "again", errorContext: "err 1" }], new Date("2026-12-01T10:00:00.000Z"));
  await recordPracticeReviews(db, "alice", [{ phraseId: "c-rollback", rating: "hard", errorContext: "err 2" }], new Date("2026-12-02T10:00:00.000Z"));
  await recordPracticeReviews(db, "alice", [{ phraseId: "c-rollback", rating: "good" }], new Date("2026-12-04T10:00:00.000Z"));
  const rbHist = await listPracticeHistory(db, "alice", "c-rollback", { limit: 10 });
  expect(rbHist.ok).toBe(true);
  if (rbHist.ok) {
    const middleId = rbHist.entries[1].eventId; // "err 2"
    const afterMiddle = await deletePracticeEvent(db, "alice", "c-rollback", middleId);
    expect(afterMiddle?.practice).toMatchObject({
      practiceCount: 2,
      lastRating: "good",
      lastErrorContext: "err 1",
    });
    const oldestId = rbHist.entries[2].eventId; // "err 1"
    const afterOldest = await deletePracticeEvent(db, "alice", "c-rollback", oldestId);
    expect(afterOldest?.practice).toMatchObject({
      practiceCount: 1,
      lastRating: "good",
      lastErrorContext: "",
      nextReviewAt: "2026-12-05T10:00:00.000Z",
      retrievability: 0.9,
    });
    const rollbackRow = await db.prepare(
      "SELECT fsrs_state, fsrs_reps, fsrs_stability, fsrs_schedule_status FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-rollback'",
    ).first();
    expect(rollbackRow).toEqual({
      fsrs_state: 0,
      fsrs_reps: 0,
      fsrs_stability: 0,
      fsrs_schedule_status: "learning",
    });
  }

  // Deleting event #2 reverts a 2-event card back to its 1st-learning state (+1d, learning, retrievability 0.9).
  await recordPracticeReviews(db, "alice", [{ phraseId: "c-learn-3", rating: "easy" }], new Date("2026-12-04T12:00:00.000Z"));
  const learn3Hist = await listPracticeHistory(db, "alice", "c-learn-3", { limit: 10 });
  expect(learn3Hist.ok).toBe(true);
  if (learn3Hist.ok) {
    const reverted = await deletePracticeEvent(db, "alice", "c-learn-3", learn3Hist.entries[0].eventId);
    expect(reverted?.practice).toMatchObject({
      practiceCount: 1,
      lastRating: "again",
      lastErrorContext: "total miss",
      nextReviewAt: "2026-12-03T12:00:00.000Z",
      retrievability: 0.9,
    });
    const row = await db.prepare(
      "SELECT fsrs_state, fsrs_reps, fsrs_stability, fsrs_schedule_status FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'c-learn-3'",
    ).first();
    expect(row).toEqual({
      fsrs_state: 0,
      fsrs_reps: 0,
      fsrs_stability: 0,
      fsrs_schedule_status: "learning",
    });
  }

  // Delete final event on c-learn-2 via MCP -> resets practice to null.
  const learn2Hist = await callMcp("get_practice_history", { phraseId: "c-learn-2" });
  const learn2EventId = (learn2Hist.structuredContent?.entries as Array<{ eventId: string }>)[0].eventId;
  const cleared = await callMcp("delete_practice_event", { phraseId: "c-learn-2", eventId: learn2EventId });
  expect(cleared.isError).not.toBe(true);
  expect(cleared.structuredContent?.practice).toBeNull();
  expect((await callMcp("delete_practice_event", { phraseId: "c-learn-2", eventId: learn2EventId })).isError).toBe(true);

  // Removed catalog phrase hides getPracticeSummary.
  await recordPracticeReviews(db, "alice", [{ phraseId: "a03", rating: "again", errorContext: "hidden after remove" }], new Date("2026-12-01T12:00:00.000Z"));
  await db.prepare("UPDATE phrase_progress SET status = 'pick' WHERE user_id = 'alice' AND phrase_id = 'a03'").run();
  expect(await getPracticeSummary(db, "alice", "a03")).toBeNull();
  expect((await recordPracticeReviews(db, "alice", [{ phraseId: "a03", rating: "hard", errorContext: "must not stick" }], new Date("2026-12-01T12:05:00.000Z"))).failed).toBe(1);
  // Original stored event/state must remain untouched when debounced update rejects.
  expect(await db.prepare("SELECT last_rating, last_error_context FROM phrase_practice_state WHERE user_id = 'alice' AND phrase_id = 'a03'").first())
    .toEqual({ last_rating: "again", last_error_context: "hidden after remove" });

  // Schema/input rejections over MCP.
  expect((await callMcp("get_review_candidates", { category: "to_learn" })).isError).toBe(true);
  expect((await callMcp("log_practice", { entries: [] })).isError).toBe(true);
  expect((await callMcp("log_practice", { entries: [{ phraseId: "c-delete-me", rating: "bad" }] })).isError).toBe(true);
  expect((await callMcp("log_practice", { entries: [{ phraseId: "c-delete-me", rating: "easy", extra: 1 }] })).isError).toBe(true);
  const logViaMcp = await callMcp("log_practice", { entries: [{ phraseId: "c-delete-me", rating: "easy" }] });
  expect(logViaMcp.isError).not.toBe(true);
  expect(logViaMcp.structuredContent).toMatchObject({ recorded: 1, updated: 0, failed: 0 });
});

it("enforces SQLite CHECK constraints, cascades user/phrase deletes, and isolates catalog forks", async () => {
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

  // User delete cascades.
  await recordPracticeReviews(db, "temp-user", [{ phraseId: "c-temp", rating: "good" }], new Date("2026-12-01T12:00:00.000Z"));
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_state WHERE user_id = 'temp-user'").first("n")).toBe(1);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'temp-user'").first("n")).toBe(1);
  await db.prepare("DELETE FROM users WHERE id = 'temp-user'").run();
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_state WHERE user_id = 'temp-user'").first("n")).toBe(0);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'temp-user'").first("n")).toBe(0);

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

it("builds non-overlapping getReviewBoard sections over learning cards only", async () => {
  const userId = "board-user";
  await db.batch([
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'board@example.org', 'Board', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')").bind(userId),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('b-to-learn', 'skip me', 'skip me', 'пропустить', 'custom', 'board-user', 'bk1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-due', 'due word', 'due word', 'просроченное', 'custom', 'board-user', 'bk2', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-problem', 'stubborn word', 'stubborn word', 'трудное', 'custom', 'board-user', 'bk3', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-upcoming', 'future word', 'future word', 'будущее', 'custom', 'board-user', 'bk4', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-unpracticed', 'fresh word', 'fresh word', 'новое', 'custom', 'board-user', 'bk5', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-learned', 'known word', 'known word', 'знакомое', 'custom', 'board-user', 'bk6', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('board-user', 'b-to-learn', 'to_learn', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-due', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-problem', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-upcoming', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-learned', 'learnt', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-unpracticed', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
  ]);

  // to_learn practiced & overdue must NEVER appear on the board.
  await recordPracticeReviews(db, userId, [{ phraseId: "b-to-learn", rating: "again", errorContext: "hidden" }], new Date("2026-12-01T10:00:00.000Z"));
  // A Learned card is out of review even when it is practiced and overdue.
  await recordPracticeReviews(db, userId, [{ phraseId: "b-learned", rating: "again", errorContext: "hidden" }], new Date("2026-12-01T10:00:00.000Z"));
  // b-due: missed on Dec 1 -> due on Dec 2, problematic=true.
  await recordPracticeReviews(db, userId, [{ phraseId: "b-due", rating: "again", errorContext: "missed prep" }], new Date("2026-12-01T10:00:00.000Z"));
  // b-problem: missed on Dec 1, hard on Dec 10 -> next review > Dec 10, still in problematic!
  await recordPracticeReviews(db, userId, [{ phraseId: "b-problem", rating: "again", errorContext: "confused" }], new Date("2026-12-01T10:00:00.000Z"));
  await recordPracticeReviews(db, userId, [{ phraseId: "b-problem", rating: "hard", errorContext: "still shaky" }], new Date("2026-12-10T10:00:00.000Z"));
  // b-upcoming: first exposure on Dec 8, second review 'easy' on Dec 9 -> due Dec 17 > Dec 10.
  await recordPracticeReviews(db, userId, [{ phraseId: "b-upcoming", rating: "good" }], new Date("2026-12-08T10:00:00.000Z"));
  await recordPracticeReviews(db, userId, [{ phraseId: "b-upcoming", rating: "easy" }], new Date("2026-12-09T10:00:00.000Z"));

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

it("includes cards due later the same local day using strict midnight cutoffs and DST-safe timeZone handling", async () => {
  const userId = "tz-user";
  await db.batch([
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'tz@example.org', 'TZ', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')").bind(userId),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('tz-later-today', 'later today', 'later today', 'позже сегодня', 'custom', 'tz-user', 'tzk1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-problem-today', 'problem today', 'problem today', 'проблемное сегодня', 'custom', 'tz-user', 'tzk2', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-midnight', 'next midnight', 'next midnight', 'ровно полночь', 'custom', 'tz-user', 'tzk3', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-early', 'early morning', 'early morning', 'рано утром', 'custom', 'tz-user', 'tzk4', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('tz-user', 'tz-later-today', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-user', 'tz-problem-today', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-user', 'tz-midnight', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-user', 'tz-early', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
  ]);

  // tz-later-today: 1st exposure Dec 19, 2nd review 'good' Dec 20 22:30Z -> due Dec 23 22:30Z (23:30 CET, later today).
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-later-today", rating: "good" }], new Date("2026-12-19T22:30:00.000Z"));
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-later-today", rating: "good" }], new Date("2026-12-20T22:30:00.000Z"));
  // tz-problem-today: again on Dec 22 22:00Z -> due Dec 23 22:00Z (23:00 CET), problematic=true.
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-problem-today", rating: "again", errorContext: "missed" }], new Date("2026-12-22T22:00:00.000Z"));
  // tz-midnight: again on Dec 22 23:00Z -> due Dec 23 23:00Z (exact 00:00 Dec 24 CET).
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-midnight", rating: "again" }], new Date("2026-12-22T23:00:00.000Z"));
  // tz-early: good on Dec 22 23:30Z -> due Dec 23 23:30Z (00:30 Dec 24 CET, still Dec 23 in UTC).
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-early", rating: "good" }], new Date("2026-12-22T23:30:00.000Z"));

  const morning = new Date("2026-12-23T07:00:00.000Z"); // 08:00 CET in Europe/Zagreb
  expect(startOfNextLocalDayIso("Europe/Zagreb", morning)).toBe("2026-12-23T23:00:00.000Z");
  expect(startOfNextLocalDayIso("UTC", morning)).toBe("2026-12-24T00:00:00.000Z");
  // America/Havana springs forward at midnight on 2026-03-08 (00:00 -> 01:00 CDT = 05:00Z).
  expect(startOfNextLocalDayIso("America/Havana", new Date("2026-03-07T15:00:00.000Z"))).toBe("2026-03-08T05:00:00.000Z");

  // In Europe/Zagreb, tz-later-today and tz-problem-today are due today; exact midnight (again -> problematic) & 00:30 tomorrow (good -> upcoming) stay out.
  const zagrebBoard = await getReviewBoard(db, userId, morning, "Europe/Zagreb");
  expect(zagrebBoard.dueToday.map(i => i.phraseId).sort()).toEqual(["tz-later-today", "tz-problem-today"]);
  expect(zagrebBoard.problematic.map(i => i.phraseId)).toEqual(["tz-midnight"]);
  expect(zagrebBoard.upcoming.map(i => i.phraseId)).toEqual(["tz-early"]);

  // In UTC, tz-midnight (23:00Z) and tz-early (23:30Z) are still Dec 23 so all four are due today.
  const utcBoard = await getReviewBoard(db, userId, morning, "UTC");
  expect(utcBoard.dueToday.map(i => i.phraseId).sort()).toEqual([
    "tz-early", "tz-later-today", "tz-midnight", "tz-problem-today",
  ]);

  // Early morning review after late-night 'again' preserves monotonic positive intervals and moves to tomorrow.
  const earlyItem = zagrebBoard.dueToday.find(i => i.phraseId === "tz-problem-today")!;
  expect(earlyItem.problematic).toBe(true);
  expect(earlyItem.nextDays).toBeDefined();
  expect(earlyItem.nextDays!.again).toBeGreaterThanOrEqual(1);
  expect(earlyItem.nextDays!.again).toBeLessThanOrEqual(earlyItem.nextDays!.hard);
  expect(earlyItem.nextDays!.hard).toBeLessThanOrEqual(earlyItem.nextDays!.good);
  expect(earlyItem.nextDays!.good).toBeLessThanOrEqual(earlyItem.nextDays!.easy);
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-problem-today", rating: "again" }], morning);
  const afterMorning = await getReviewBoard(db, userId, morning, "Europe/Zagreb");
  expect(afterMorning.dueToday.map(i => i.phraseId)).toEqual(["tz-later-today"]);
  expect(afterMorning.problematic.map(i => i.phraseId).sort()).toEqual(["tz-midnight", "tz-problem-today"]);

  // Extreme offsets: Pacific/Kiritimati (UTC+14) and Etc/GMT+12 (UTC-12).
  expect(startOfNextLocalDayIso("Pacific/Kiritimati", new Date("2026-12-23T12:00:00.000Z"))).toBe("2026-12-24T10:00:00.000Z");
  expect(startOfNextLocalDayIso("Etc/GMT+12", new Date("2026-12-23T12:00:00.000Z"))).toBe("2026-12-24T12:00:00.000Z");

  // getReviewCandidates matches getReviewBoard for the same timeZone, including exact -1ms cutoff.
  const zagrebCandidates = await getReviewCandidates(db, userId, { includeNew: false, now: morning, timeZone: "Europe/Zagreb" });
  expect(zagrebCandidates.candidates.map(c => c.phraseId)).toEqual(["tz-later-today"]);
  const oneMsBeforeMidnight = new Date("2026-12-23T22:59:59.999Z");
  const rightBeforeCutoff = await getReviewCandidates(db, userId, { includeNew: false, now: oneMsBeforeMidnight, timeZone: "Europe/Zagreb" });
  expect(rightBeforeCutoff.candidates.map(c => c.phraseId)).toEqual(["tz-later-today"]);
  const utcCandidates = await getReviewCandidates(db, userId, { includeNew: false, now: morning, timeZone: "UTC" });
  expect(utcCandidates.candidates.map(c => c.phraseId).sort()).toEqual(["tz-early", "tz-later-today", "tz-midnight"]);

  // Fall-back 25h DST day (America/New_York 2026-11-01): rating 'again' at 00:30 EDT (+24h = 23:30 EST same day)
  // leaves Review today immediately because last_practiced_at is already in the current local day,
  // while a card practiced Oct 31 and due at 23:30 EST Nov 1 remains due today.
  await db.batch([
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('tz-dst-rated', 'dst rated', 'dst rated', 'оценено сегодня', 'custom', 'tz-user', 'tzk5', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'),
      ('tz-dst-due', 'dst due', 'dst due', 'пора вечером', 'custom', 'tz-user', 'tzk6', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('tz-user', 'tz-dst-rated', 'learning_now', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'),
      ('tz-user', 'tz-dst-due', 'learning_now', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`),
  ]);
  const fallBackNow = new Date("2026-11-01T04:30:00.000Z"); // 00:30 EDT Nov 1
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-dst-rated", rating: "again" }], fallBackNow);
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-dst-due", rating: "again" }], new Date("2026-11-01T03:30:00.000Z")); // 23:30 EST/EDT Oct 31 (still Oct 31 local!)
  const fallBackBoard = await getReviewBoard(db, userId, fallBackNow, "America/New_York");
  expect(fallBackBoard.dueToday.map(i => i.phraseId)).toEqual(["tz-dst-due"]);
  expect(fallBackBoard.problematic.map(i => i.phraseId)).toContain("tz-dst-rated");
  const fallBackCandidates = await getReviewCandidates(db, userId, { includeNew: false, now: fallBackNow, timeZone: "America/New_York" });
  expect(fallBackCandidates.candidates.map(c => c.phraseId)).toEqual(["tz-dst-due"]);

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
  expect(rankBoard.dueToday[0].practice.retrievability).toBe(0.9);
  expect(rankBoard.dueToday[0]).not.toHaveProperty("firstLearning");
  expect(rankBoard.dueToday[1].practice.retrievability).toBeLessThan(0.9);
  const rankCandidates = await getReviewCandidates(db, rankUser, { includeNew: false, now: rankNow, timeZone: "UTC" });
  expect(rankCandidates.candidates.map(c => c.phraseId)).toEqual(["r-new-day1", "r-old"]);
  expect(rankCandidates.candidates[0]).not.toHaveProperty("firstLearning");

  // MCP get_review_candidates validates timeZone strictly and accepts valid IANA zones.
  const validMcp = await callMcp("get_review_candidates", { timeZone: "Europe/Zagreb", includeNew: false });
  expect(validMcp.isError).not.toBe(true);
  const badMcp = await callMcp("get_review_candidates", { timeZone: "Mars/Olympus" });
  expect(badMcp.isError).toBe(true);
  expect(badMcp.content?.[0]?.text).toBe(INVALID_TIME_ZONE_ERROR);
  expect((await callMcp("get_review_candidates", { timeZone: "+02:00" })).isError).toBe(true);
  expect((await callMcp("get_review_candidates", { timeZone: null })).isError).toBe(true);
  expect((await callMcp("get_review_candidates", { timeZone: "" })).isError).toBe(true);
  expect((await callMcp("get_review_candidates", { timeZone: `${" ".repeat(62)}UTC` })).isError).toBe(true);
});

it("forecasts upcoming reviews by local day with counts, paging and strict MCP input", async () => {
  const userId = "up-user";
  const created = "2026-10-01T00:00:00.000Z";
  const cards: Array<[id: string, status: string]> = [
    ["up-due", "learning_now"], ["up-early", "learning_now"], ["up-tomorrow", "learning_now"],
    ["up-day2", "learning_now"], ["up-day7", "learnt"], ["up-day8", "learning_now"],
    ["up-to-learn", "to_learn"], ["up-removed", "pick"], ["up-unpracticed", "learning_now"], ["up-dst", "learning_now"],
  ];
  await db.batch([
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'up@example.org', 'Up', ?, ?)").bind(userId, created, created),
    ...cards.flatMap(([id, status]) => [
      db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'custom', ?, ?, ?, ?)`).bind(id, id, id, `${id} перевод`, userId, `${id}-key`, created, created),
      db.prepare("INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .bind(userId, id, status === "pick" ? "learning_now" : status, created, created),
    ]),
  ]);
  const log = (phraseId: string, rating: "again" | "good" | "easy", at: string) =>
    recordPracticeReviews(db, userId, [{ phraseId, rating }], new Date(at));

  await log("up-due", "good", "2026-12-22T10:00:00.000Z"); // due later today
  await log("up-early", "good", "2026-12-22T23:30:00.000Z"); // due 00:30 Dec 24 CET, still Dec 23 in UTC
  await log("up-tomorrow", "again", "2026-12-23T06:00:00.000Z"); // practiced today, due tomorrow
  for (const id of ["up-day2", "up-day7", "up-day8"]) await log(id, "good", "2026-12-21T06:00:00.000Z");
  await log("up-day2", "good", "2026-12-22T12:00:00.000Z"); // +3d
  await log("up-day7", "easy", "2026-12-22T12:00:00.000Z"); // +8d
  await log("up-day8", "easy", "2026-12-23T06:30:00.000Z"); // +8d
  await log("up-to-learn", "good", "2026-12-23T06:00:00.000Z");
  await log("up-removed", "good", "2026-12-23T06:00:00.000Z");
  await db.prepare("UPDATE phrase_progress SET status = 'pick' WHERE user_id = ? AND phrase_id = 'up-removed'").bind(userId).run();

  const now = new Date("2026-12-23T07:00:00.000Z"); // 08:00 CET
  const zagreb = { now, timeZone: "Europe/Zagreb" };
  const week = await getUpcomingReviews(db, userId, zagreb);
  expect(week).toMatchObject({ evaluatedAt: now.toISOString(), timeZone: "Europe/Zagreb", dueToday: 1, nextCursor: null, hasMore: false });
  expect(week.days).toEqual([
    { day: 1, date: "2026-12-24", total: 2, learning: 2, learned: 0 },
    { day: 2, date: "2026-12-25", total: 1, learning: 1, learned: 0 },
  ]);
  expect(week.cards.map(card => card.phraseId)).toEqual(["up-early", "up-tomorrow", "up-day2"]);
  expect(week.cards[1]).toEqual({
    phraseId: "up-tomorrow", text: "up-tomorrow", category: "learning", translation: "up-tomorrow перевод",
    date: "2026-12-24", nextReviewAt: "2026-12-24T06:00:00.000Z", lastRating: "again",
  });

  // Day boundaries follow timeZone: in UTC, up-early is still due today.
  const utcTomorrow = await getUpcomingReviews(db, userId, { now, fromDay: 1, toDay: 1 });
  expect(utcTomorrow.dueToday).toBe(2);
  expect(utcTomorrow.cards.map(card => card.phraseId)).toEqual(["up-tomorrow"]);

  // A later start skips nearer days and still covers a week by default.
  const later = await getUpcomingReviews(db, userId, { ...zagreb, fromDay: 2 });
  expect(later.days.map(day => day.day)).toEqual([2, 8]);
  // Learned cards are out of review, so they appear only on request.
  const learned = await getUpcomingReviews(db, userId, { ...zagreb, category: "learned" });
  expect(learned.dueToday).toBe(0);
  expect(learned.cards.map(card => card.phraseId)).toEqual(["up-day7"]);

  // Counts cover the whole range on every page.
  const first = await getUpcomingReviews(db, userId, { ...zagreb, toDay: 8, limit: 3 });
  expect(first.hasMore).toBe(true);
  expect(first.nextCursor).toEqual({ nextReviewAt: "2026-12-25T12:00:00.000Z", phraseId: "up-day2" });
  const second = await getUpcomingReviews(db, userId, { ...zagreb, toDay: 8, limit: 3, cursor: first.nextCursor! });
  expect(second.days).toEqual(first.days);
  expect(second.cards.map(card => card.phraseId)).toEqual(["up-day8"]);
  expect(second.nextCursor).toBeNull();

  // On a 25h day, a card practiced at 00:30 falls due at 23:30 the same day. It counts for tomorrow, not today.
  const fallBack = new Date("2026-11-01T04:30:00.000Z");
  await recordPracticeReviews(db, userId, [{ phraseId: "up-dst", rating: "again" }], fallBack);
  const dst = await getUpcomingReviews(db, userId, { now: fallBack, timeZone: "America/New_York", toDay: 1 });
  expect(dst.dueToday).toBe(0);
  expect(dst.cards).toEqual([expect.objectContaining({ phraseId: "up-dst", date: "2026-11-02", nextReviewAt: "2026-11-02T04:30:00.000Z" })]);

  // Another learner sees nothing, and MCP rejects invalid ranges, zones and cursors.
  const stranger = await callMcp("get_upcoming_reviews", { fromDay: 276, toDay: 365 }, "temp-user");
  expect(stranger.structuredContent).toMatchObject({ dueToday: expect.any(Number), hasMore: false });
  expect(JSON.stringify(stranger.structuredContent)).not.toContain("up-");
  const reversed = await callMcp("get_upcoming_reviews", { fromDay: 3, toDay: 2 });
  expect(reversed.isError).toBe(true);
  expect(reversed.content?.[0]?.text).toBe("toDay cannot be earlier than fromDay.");
  const tooLong = await callMcp("get_upcoming_reviews", { toDay: 91 });
  expect(tooLong.isError).toBe(true);
  expect(tooLong.content?.[0]?.text).toBe("Ask for at most 90 days in one call.");
  const badZone = await callMcp("get_upcoming_reviews", { timeZone: "Mars/Olympus" });
  expect(badZone.content?.[0]?.text).toBe(INVALID_TIME_ZONE_ERROR);
  for (const args of [
    { fromDay: 0 }, { toDay: 366 }, { fromDay: 1.5 }, { category: "to_learn" }, { limit: 21 },
    { cursor: { nextReviewAt: "2026-12-25", phraseId: "up-day2" } },
  ]) {
    expect((await callMcp("get_upcoming_reviews", args)).isError).toBe(true);
  }
});

it("moves a card to Learned at the threshold unless automatic moves are disabled", async () => {
  const userId = "auto-user";
  const at = "2026-01-01T00:00:00.000Z";
  await db.batch([
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'auto@example.org', 'Auto', ?, ?)").bind(userId, at, at),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('m-off', 'off word', 'off word', 'один', 'custom', 'auto-user', 'mk1', ?1, ?1),
      ('m-on', 'on word', 'on word', 'два', 'custom', 'auto-user', 'mk2', ?1, ?1),
      ('m-to-learn', 'later word', 'later word', 'три', 'custom', 'auto-user', 'mk3', ?1, ?1)`).bind(at),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('auto-user', 'm-off', 'learning_now', ?1, ?1),
      ('auto-user', 'm-on', 'learning_now', ?1, ?1),
      ('auto-user', 'm-to-learn', 'to_learn', ?1, ?1)`).bind(at),
  ]);
  const progress = (phraseId: string) => db.prepare("SELECT status, updated_at FROM phrase_progress WHERE user_id = ? AND phrase_id = ?")
    .bind(userId, phraseId).first<{ status: string; updated_at: string }>();
  const log = async (phraseId: string, rating: "again" | "hard" | "good" | "easy", when: Date) =>
    (await recordPracticeReviews(db, userId, [{ phraseId, rating }], when, { includeUndoMeta: true })).results[0];
  /** Answers Good on each due date and returns the last result with its time. */
  const answerGood = async (phraseId: string, times: number) => {
    let when = new Date("2026-01-01T10:00:00.000Z");
    let last = await log(phraseId, "good", when);
    for (let i = 1; i < times; i += 1) {
      expect(last.movedToLearned).toBeUndefined();
      when = new Date(last.practice!.nextReviewAt);
      last = await log(phraseId, "good", when);
    }
    return { last, when };
  };

  await setAutoMoveToLearned(db, userId, false);
  expect((await getReviewBoard(db, userId)).autoMoveToLearned).toBe(false);
  expect((await answerGood("m-off", 5)).last.movedToLearned).toBeUndefined();
  expect((await progress("m-off"))?.status).toBe("learning_now");

  await setAutoMoveToLearned(db, userId, true);
  expect((await getReviewBoard(db, userId)).autoMoveToLearned).toBe(true);
  // Turning it on moves nothing by itself, and To Learn cards never jump to Learned.
  expect((await progress("m-off"))?.status).toBe("learning_now");
  expect((await answerGood("m-to-learn", 5)).last.movedToLearned).toBeUndefined();
  expect((await progress("m-to-learn"))?.status).toBe("to_learn");

  // A word that was already past the threshold moves on its next answer, and undoing that answer returns it.
  const matureAt = new Date((await getPracticeSummary(db, userId, "m-off"))!.nextReviewAt);
  const minutesLater = (minutes: number) => new Date(matureAt.getTime() + minutes * 60_000);
  const moved = await log("m-off", "good", matureAt);
  expect(moved.movedToLearned).toBe(true);
  await deletePracticeEvent(db, userId, "m-off", moved.eventId!, minutesLater(1));
  expect((await progress("m-off"))?.status).toBe("learning_now");

  // The same holds when only the corrected grade made the move.
  await setAutoMoveToLearned(db, userId, false);
  expect((await log("m-off", "good", minutesLater(2))).movedToLearned).toBeUndefined();
  await setAutoMoveToLearned(db, userId, true);
  const corrected = await log("m-off", "easy", minutesLater(3));
  expect(corrected).toMatchObject({ debounced: true, movedToLearned: true });
  await restorePracticeEvent(
    db, userId, "m-off", corrected.eventId!, "good", "", { rating: "easy", errorContext: "" }, minutesLater(4), true,
  );
  expect((await progress("m-off"))?.status).toBe("learning_now");

  // The first practice plus four Good answers, as the hint in Review says.
  const { last, when } = await answerGood("m-on", 5);
  expect(last.movedToLearned).toBe(true);
  expect(await progress("m-on")).toEqual({ status: "learnt", updated_at: when.toISOString() });
  const later = (minutes: number) => new Date(when.getTime() + minutes * 60_000);
  const boardIds = async () => {
    const board = await getReviewBoard(db, userId, later(10));
    return [...board.dueToday, ...board.problematic, ...board.upcoming, ...board.unpracticed].map(i => i.phraseId);
  };
  expect(await boardIds()).not.toContain("m-on");

  // Correcting the grade in the same session returns the card, and correcting it back moves it again.
  expect((await log("m-on", "again", later(1))).movedToLearned).toBeUndefined();
  expect((await progress("m-on"))?.status).toBe("learning_now");
  const regraded = await log("m-on", "easy", later(2));
  expect(regraded).toMatchObject({ debounced: true, movedToLearned: true });

  // Undo of that correction restores the grade and the category together.
  const restored = await restorePracticeEvent(
    db, userId, "m-on", regraded.eventId!, "again", "", { rating: "easy", errorContext: "" }, later(3),
  );
  expect(restored.ok).toBe(true);
  expect((await progress("m-on"))?.status).toBe("learning_now");
  expect((await log("m-on", "good", later(4))).movedToLearned).toBe(true);
  await deletePracticeEvent(db, userId, "m-on", regraded.eventId!, later(5));
  expect((await progress("m-on"))?.status).toBe("learning_now");
  expect(await boardIds()).toContain("m-on");

  // A manual move is the user's choice, so deleting practice never reverts it.
  const manual = await log("m-on", "hard", later(60));
  await db.prepare("UPDATE phrase_progress SET status = 'learnt', updated_at = ? WHERE user_id = ? AND phrase_id = 'm-on'")
    .bind(later(61).toISOString(), userId).run();
  await deletePracticeEvent(db, userId, "m-on", manual.eventId!, later(62));
  expect((await progress("m-on"))?.status).toBe("learnt");
});

it("never counts a missed card as learned", () => {
  expect(hasReachedLearned({ fsrs_scheduled_days: 89, last_rating: "good" })).toBe(false);
  expect(hasReachedLearned({ fsrs_scheduled_days: 90, last_rating: "good" })).toBe(true);
  expect(hasReachedLearned({ fsrs_scheduled_days: 90, last_rating: "again" })).toBe(false);
});
