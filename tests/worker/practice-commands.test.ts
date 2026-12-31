/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/practice-memory/route";
import { DELETE, PATCH } from "@/app/api/practice-memory/history/route";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import * as practice from "@/lib/vocabulary/spaced-repetition";

const db = env.DB;
const phraseId = "review-card";
const alice = "alice";
const bob = "bob";
const origin = "https://unmumble.test";

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.prepare(`
    INSERT INTO phrases (id, text, pattern, source_type, created_at, updated_at)
    VALUES (?1, ?1, 'x', 'preset', 'x', 'x')
  `).bind(phraseId).run();
});

beforeEach(async () => {
  await db.batch([alice, bob].flatMap(id => [
    db.prepare("DELETE FROM users WHERE id = ?").bind(id),
    db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, 'x', 'x')").bind(id),
    db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES (?, ?, 'learning_now', 'x', 'x')
    `).bind(id, phraseId),
  ]));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function send(method: "GET" | "POST" | "DELETE" | "PATCH", body?: object, subject = alice) {
  const path = method === "GET" || method === "POST" ? "/api/practice-memory" : "/api/practice-memory/history";
  return { GET, POST, DELETE, PATCH }[method](new Request(origin + path, {
    method,
    headers: {
      origin, "Content-Type": "application/json",
      [AUTHENTICATED_USER_HEADER]: encodeUserContext({ subject, email: "", name: subject }),
    },
    body: body && JSON.stringify({ phraseId, ...body }),
  }));
}

async function events(user = alice) {
  return (await db.prepare(`
    SELECT id, rating, error_context, practiced_at FROM phrase_practice_events WHERE user_id = ?
  `).bind(user).all()).results;
}

it("retries only the missing read and keeps the original full board contract", async () => {
  const read = vi.spyOn(practice, "getReviewBoard").mockRejectedValueOnce(new Error("Unavailable"));
  const response = await send("POST", { rating: "good" });
  expect(await events()).toHaveLength(1);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    result: { ok: true, debounced: false }, board: { upcoming: [{ phraseId }] }, progress: { credited: true },
  });
  expect(read).toHaveBeenCalledTimes(2);
});

it("acknowledges committed reviews, restores and deletes even during a board outage", async () => {
  vi.spyOn(practice, "getReviewBoard").mockRejectedValue(new Error("Unavailable"));
  const first = await send("POST", { rating: "good" });
  const [{ id: eventId }] = await events();
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({ result: { ok: true, eventId }, refreshBoard: true });
  const next = await send("POST", { rating: "hard" });
  expect(await next.json()).toMatchObject({
    result: { debounced: true, previousEvent: { rating: "good" }, nextEvent: { rating: "hard" } },
    refreshBoard: true,
  });
  const undo = await send("PATCH", { eventId, rating: "good", expected: { rating: "hard" } });
  expect(await undo.json()).toMatchObject({ restored: true, eventId, refreshBoard: true });
  expect(await events()).toMatchObject([{ id: eventId, rating: "good" }]);
  const deleted = await send("DELETE", { eventId });
  expect(await deleted.json()).toMatchObject({ deleted: true, eventId, refreshBoard: true });
  expect(await events()).toEqual([]);
  vi.restoreAllMocks();
  expect(await (await send("GET")).json()).toMatchObject({ unpracticed: [{ phraseId }] });
});

it("does not confirm a write rejected before commit", async () => {
  const read = vi.spyOn(practice, "getReviewBoard");
  const response = await send("POST", { phraseId: "absent", rating: "good" });
  expect(response.status).toBe(404);
  expect(await response.json()).not.toHaveProperty("refreshBoard");
  expect(await events()).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});
