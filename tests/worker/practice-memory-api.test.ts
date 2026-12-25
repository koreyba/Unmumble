/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

const authState: { user: { subject: string; email: string; name: string } | null } = {
  user: { subject: "api-alice", email: "alice@example.org", name: "Alice" },
};

vi.mock("@/db", () => ({
  getD1: () => env.DB,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => authState.user,
  unauthorizedResponse: () => Response.json({ error: "Sign in required." }, { status: 401 }),
}));

import { startOfNextLocalDayIso } from "@/lib/vocabulary/page-filters";
import { GET as getMemory, POST as postMemory } from "@/app/api/practice-memory/route";
import {
  DELETE as deleteHistory,
  GET as getHistory,
  PATCH as patchHistory,
} from "@/app/api/practice-memory/history/route";
import { PUT as putSettings } from "@/app/api/practice-memory/settings/route";

const ORIGIN = "https://unmumble.test";

function jsonReq(path: string, method: string, body?: unknown, origin: string | null = ORIGIN) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (origin) headers.Origin = origin;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES ('api-alice', 'api-alice@example.org', 'Alice', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')"),
    env.DB.prepare("INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES ('api-p1', 'hold off', 'hold off', 'отложить', 'custom', 'api-alice', 'ak1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')"),
    env.DB.prepare("INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES ('api-alice', 'api-p1', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')"),
  ]);
});

beforeEach(() => {
  authState.user = { subject: "api-alice", email: "alice@example.org", name: "Alice" };
});

it("enforces auth, same-origin CSRF, validation, and private no-store headers", async () => {
  authState.user = null;
  expect((await getMemory(jsonReq("/api/practice-memory", "GET"))).status).toBe(401);
  expect((await postMemory(jsonReq("/api/practice-memory", "POST", { phraseId: "api-p1", rating: "good" }))).status).toBe(401);
  expect((await getHistory(jsonReq("/api/practice-memory/history?phraseId=api-p1", "GET"))).status).toBe(401);
  expect((await deleteHistory(jsonReq("/api/practice-memory/history", "DELETE", { phraseId: "api-p1", eventId: "e1" }))).status).toBe(401);
  expect((await patchHistory(jsonReq("/api/practice-memory/history", "PATCH", { phraseId: "api-p1", eventId: "e1", rating: "again", expected: { rating: "good" } }))).status).toBe(401);

  authState.user = { subject: "api-alice", email: "alice@example.org", name: "Alice" };
  expect((await postMemory(jsonReq("/api/practice-memory", "POST", { phraseId: "api-p1", rating: "good" }, "https://evil.test"))).status).toBe(403);
  expect((await deleteHistory(jsonReq("/api/practice-memory/history", "DELETE", { phraseId: "api-p1", eventId: "e1" }, "https://evil.test"))).status).toBe(403);
  expect((await patchHistory(jsonReq("/api/practice-memory/history", "PATCH", { phraseId: "api-p1", eventId: "e1", rating: "again", expected: { rating: "good" } }, "https://evil.test"))).status).toBe(403);

  const badPost = await postMemory(jsonReq("/api/practice-memory", "POST", { phraseId: "api-p1", rating: "good", errorContext: "nope" }));
  expect(badPost.status).toBe(400);
  expect(badPost.headers.get("Cache-Control")).toBe("private, no-store");

  const oversized = await postMemory(jsonReq("/api/practice-memory", "POST", { phraseId: "api-p1", rating: "again", errorContext: "x".repeat(1001) }));
  expect(oversized.status).toBe(400);

  const missingPhrase = await postMemory(jsonReq("/api/practice-memory", "POST", { phraseId: "does-not-exist", rating: "good" }));
  expect(missingPhrase.status).toBe(404);

  const badPatch = await patchHistory(jsonReq("/api/practice-memory/history", "PATCH", { phraseId: "api-p1", eventId: "e1", rating: "again" }));
  expect(badPatch.status).toBe(400);

  const boardRes = await getMemory(jsonReq("/api/practice-memory", "GET"));
  expect(boardRes.status).toBe(200);
  expect(boardRes.headers.get("Cache-Control")).toBe("private, no-store");
});

it("returns undo metadata on debounced POST, guards PATCH with expected (409), and deletes cleanly", async () => {
  const first = await postMemory(jsonReq("/api/practice-memory", "POST", {
    phraseId: "api-p1",
    rating: "again",
    errorContext: "mixed up",
  }));
  expect(first.status).toBe(200);
  expect(first.headers.get("Cache-Control")).toBe("private, no-store");
  const firstJson = await first.json<{ result: { eventId: string; debounced: boolean } }>();
  expect(firstJson.result.debounced).toBe(false);

  const second = await postMemory(jsonReq("/api/practice-memory", "POST", {
    phraseId: "api-p1",
    rating: "good",
  }));
  const secondJson = await second.json<{
    result: {
      eventId: string;
      debounced: boolean;
      previousEvent: { rating: string; errorContext: string };
      nextEvent: { rating: string; errorContext: string };
      practice: { nextReviewAt: string; lastPracticedAt: string; retrievability: number };
    };
  }>();
  expect(secondJson.result.debounced).toBe(true);
  expect(secondJson.result.eventId).toBe(firstJson.result.eventId);
  expect(secondJson.result.previousEvent).toEqual({ rating: "again", errorContext: "mixed up" });
  expect(secondJson.result.nextEvent).toEqual({ rating: "good", errorContext: "" });
  expect(secondJson.result.practice.retrievability).toBe(0.9);
  expect(Date.parse(secondJson.result.practice.nextReviewAt) - Date.parse(secondJson.result.practice.lastPracticedAt))
    .toBe(86_400_000);

  const conflict = await patchHistory(jsonReq("/api/practice-memory/history", "PATCH", {
    phraseId: "api-p1",
    eventId: secondJson.result.eventId,
    rating: "again",
    errorContext: "mixed up",
    expected: { rating: "hard", errorContext: "" },
  }));
  expect(conflict.status).toBe(409);

  const restored = await patchHistory(jsonReq("/api/practice-memory/history", "PATCH", {
    phraseId: "api-p1",
    eventId: secondJson.result.eventId,
    rating: "again",
    errorContext: "mixed up",
    expected: secondJson.result.nextEvent,
  }));
  expect(restored.status).toBe(200);
  const restoredJson = await restored.json<{ practice: { lastRating: string; lastErrorContext: string } }>();
  expect(restoredJson.practice.lastRating).toBe("again");
  expect(restoredJson.practice.lastErrorContext).toBe("mixed up");

  const missingHistory = await getHistory(jsonReq("/api/practice-memory/history?phraseId=missing", "GET"));
  expect(missingHistory.status).toBe(404);

  const deleted = await deleteHistory(jsonReq("/api/practice-memory/history", "DELETE", {
    phraseId: "api-p1",
    eventId: secondJson.result.eventId,
  }));
  expect(deleted.status).toBe(200);
  expect((await deleteHistory(jsonReq("/api/practice-memory/history", "DELETE", {
    phraseId: "api-p1",
    eventId: secondJson.result.eventId,
  }))).status).toBe(404);
});

it("saves the automatic move setting for the signed-in user only", async () => {
  const path = "/api/practice-memory/settings";
  authState.user = null;
  expect((await putSettings(jsonReq(path, "PUT", { autoMoveToLearned: true }))).status).toBe(401);
  authState.user = { subject: "api-alice", email: "alice@example.org", name: "Alice" };
  expect((await putSettings(jsonReq(path, "PUT", { autoMoveToLearned: true }, "https://evil.test"))).status).toBe(403);
  for (const bad of [undefined, {}, { autoMoveToLearned: 1 }, { autoMoveToLearned: "true" }]) {
    expect((await putSettings(jsonReq(path, "PUT", bad))).status).toBe(400);
  }
  const readSetting = async () => (await (await getMemory(jsonReq("/api/practice-memory", "GET"))).json<{ autoMoveToLearned: boolean }>()).autoMoveToLearned;
  expect(await readSetting()).toBe(false);
  for (const autoMoveToLearned of [true, false]) {
    const saved = await putSettings(jsonReq(path, "PUT", { autoMoveToLearned }));
    expect(saved.status).toBe(200);
    expect(saved.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await saved.json()).toEqual({ autoMoveToLearned });
    expect(await readSetting()).toBe(autoMoveToLearned);
  }
});

it("validates timeZone before mutations and applies it to returned review boards", async () => {
  const invalidCases: Array<unknown> = [
    "",
    "   ",
    "Invalid/Zone",
    "+02:00",
    "\u221205:00",
    null,
    123,
    [],
    {},
    `${" ".repeat(62)}UTC`,
  ];

  for (const raw of ["", "%20%20", "Mars/Olympus", "+02:00", encodeURIComponent("\u221205:00"), encodeURIComponent(`${" ".repeat(62)}UTC`)]) {
    const res = await getMemory(jsonReq(`/api/practice-memory?timeZone=${raw}`, "GET"));
    expect(res.status, `GET ?timeZone=${raw}`).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  }
  const dupGet = await getMemory(jsonReq("/api/practice-memory?timeZone=Europe/Zagreb&timeZone=UTC", "GET"));
  expect(dupGet.status).toBe(400);
  expect(dupGet.headers.get("Cache-Control")).toBe("private, no-store");

  for (const badTz of invalidCases) {
    const badPost = await postMemory(jsonReq("/api/practice-memory", "POST", {
      phraseId: "api-p1",
      rating: "good",
      timeZone: badTz,
    }));
    expect(badPost.status, `POST timeZone=${JSON.stringify(badTz)}`).toBe(400);
    expect(badPost.headers.get("Cache-Control")).toBe("private, no-store");
  }
  // Invalid timeZone must reject before recording any practice event.
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'api-alice' AND phrase_id = 'api-p1'").first("n")).toBe(0);

  const created = await postMemory(jsonReq("/api/practice-memory", "POST", {
    phraseId: "api-p1",
    rating: "again",
    timeZone: "Europe/Zagreb",
  }));
  expect(created.status).toBe(200);
  expect(created.headers.get("Cache-Control")).toBe("private, no-store");
  const createdJson = await created.json<{
    result: { eventId: string };
    board: { dueToday: { phraseId: string }[]; problematic: { phraseId: string }[] };
  }>();
  expect(createdJson.board.dueToday.map(i => i.phraseId)).not.toContain("api-p1");
  expect(createdJson.board.problematic.map(i => i.phraseId)).toContain("api-p1");

  const badPatch = await patchHistory(jsonReq("/api/practice-memory/history", "PATCH", {
    phraseId: "api-p1",
    eventId: createdJson.result.eventId,
    rating: "good",
    expected: { rating: "again", errorContext: "" },
    timeZone: "Bad/Zone",
  }));
  expect(badPatch.status).toBe(400);
  expect(badPatch.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await env.DB.prepare("SELECT last_rating FROM phrase_practice_state WHERE user_id = 'api-alice' AND phrase_id = 'api-p1'").first("last_rating")).toBe("again");

  const patched = await patchHistory(jsonReq("/api/practice-memory/history", "PATCH", {
    phraseId: "api-p1",
    eventId: createdJson.result.eventId,
    rating: "good",
    expected: { rating: "again", errorContext: "" },
    timeZone: "Europe/Zagreb",
  }));
  expect(patched.status).toBe(200);
  expect(patched.headers.get("Cache-Control")).toBe("private, no-store");
  const patchedJson = await patched.json<{ board: { upcoming: { phraseId: string }[] } }>();
  expect(patchedJson.board.upcoming.map(i => i.phraseId)).toContain("api-p1");

  const badDelete = await deleteHistory(jsonReq("/api/practice-memory/history", "DELETE", {
    phraseId: "api-p1",
    eventId: createdJson.result.eventId,
    timeZone: "Bad/Zone",
  }));
  expect(badDelete.status).toBe(400);
  expect(badDelete.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = 'api-alice' AND phrase_id = 'api-p1'").first("n")).toBe(1);

  // Backdate last_practiced_at so only next_review_at drives the Zagreb midnight cutoff.
  const zagrebMidnightIso = startOfNextLocalDayIso("Europe/Zagreb", new Date());
  const beforeZagrebMidnightIso = new Date(Date.parse(zagrebMidnightIso) - 1).toISOString();
  await env.DB.prepare("UPDATE phrase_practice_state SET last_practiced_at = '2026-12-01T00:00:00.000Z', next_review_at = ? WHERE user_id = 'api-alice' AND phrase_id = 'api-p1'")
    .bind(zagrebMidnightIso)
    .run();
  const atMidnight = await (await getMemory(jsonReq("/api/practice-memory?timeZone=Europe/Zagreb", "GET"))).json<{ dueToday: { phraseId: string }[]; upcoming: { phraseId: string }[] }>();
  expect(atMidnight.dueToday.map(i => i.phraseId)).not.toContain("api-p1");
  expect(atMidnight.upcoming.map(i => i.phraseId)).toContain("api-p1");

  await env.DB.prepare("UPDATE phrase_practice_state SET next_review_at = ? WHERE user_id = 'api-alice' AND phrase_id = 'api-p1'")
    .bind(beforeZagrebMidnightIso)
    .run();
  const beforeMidnight = await (await getMemory(jsonReq("/api/practice-memory?timeZone=Europe/Zagreb", "GET"))).json<{ dueToday: { phraseId: string }[] }>();
  expect(beforeMidnight.dueToday.map(i => i.phraseId)).toContain("api-p1");

  const cleaned = await deleteHistory(jsonReq("/api/practice-memory/history", "DELETE", {
    phraseId: "api-p1",
    eventId: createdJson.result.eventId,
    timeZone: "Europe/Zagreb",
  }));
  expect(cleaned.status).toBe(200);
  const cleanedJson = await cleaned.json<{ board: { dueToday: { phraseId: string }[]; upcoming: { phraseId: string }[] } }>();
  expect(cleanedJson.board.dueToday.map(i => i.phraseId)).not.toContain("api-p1");
  expect(cleanedJson.board.upcoming.map(i => i.phraseId)).not.toContain("api-p1");
});
