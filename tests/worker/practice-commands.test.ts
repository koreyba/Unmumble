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

function send(method: "GET" | "POST" | "DELETE" | "PATCH", body?: object, subject = alice, headers: Record<string, string> = {}) {
  const path = method === "GET" || method === "POST" ? "/api/practice-memory" : "/api/practice-memory/history";
  return { GET, POST, DELETE, PATCH }[method](new Request(origin + path, {
    method,
    headers: {
      origin, "Content-Type": "application/json", ...headers,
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

it("echoes an opted-in request ID and leaves recovery to a GET without replaying the write", async () => {
  const account = { "X-Practice-Account": alice };
  const headers = () => ({ ...account, "X-Practice-Request": crypto.randomUUID() });
  const record = vi.spyOn(practice, "recordPracticeReviews");
  const restore = vi.spyOn(practice, "restorePracticeEvent");
  const remove = vi.spyOn(practice, "deletePracticeEvent");
  const read = vi.spyOn(practice, "getReviewBoard");
  const first = headers();
  const success = await send("POST", { rating: "good" }, alice, first);
  const [{ id: eventId }] = await events();
  expect(await success.json()).toMatchObject({
    receipt: { requestId: first["X-Practice-Request"] }, result: { ok: true, eventId },
    board: { upcoming: [{ phraseId }] }, progress: { credited: true },
  });
  expect(read).toHaveBeenCalledTimes(1);
  read.mockRejectedValue(new Error("Board unavailable"));
  for (const [method, body, result] of [
    ["POST", { rating: "hard" }, { result: { debounced: true, eventId }, progress: { credited: false } }],
    ["PATCH", { eventId, rating: "good", expected: { rating: "hard" } }, { restored: true, eventId }],
    ["DELETE", { eventId }, { deleted: true, eventId }],
  ] as const) {
    const current = headers();
    const response = await send(method, body, alice, current);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      receipt: { requestId: current["X-Practice-Request"] }, ...result, refreshBoard: true,
    });
  }
  expect(record).toHaveBeenCalledTimes(2);
  expect(restore).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(4);
  expect(await events()).toEqual([]);
  read.mockRestore();
  expect(await (await send("GET", undefined, alice, account)).json()).toMatchObject({ unpracticed: [{ phraseId }] });
});

it("returns only the account's due count and evaluation time to other Practice tabs", async () => {
  const headers = { "X-Practice-Account": alice, "X-Practice-Board": "count-v1" };
  const now = new Date("2026-10-25T10:00:00Z");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  const badge = async () => (await send("GET", undefined, alice, headers)).json();
  expect(await badge()).toEqual({ format: "count-v1", evaluatedAt: now.toISOString(), dueCount: 0 });
  await practice.recordPracticeReviews(db, alice, [{ phraseId, rating: "good" }], new Date("2026-10-24T11:00:00Z"));
  expect(await badge()).toMatchObject({ dueCount: 1 });
  expect((await send("GET", undefined, bob, headers)).status).toBe(409);
  expect(await (await send("POST", { rating: "good" }, alice, headers)).json()).toHaveProperty("board.dueToday");
  expect(await badge()).toMatchObject({ dueCount: 0 });
});

it("only sends the new queue format on request, including edits and Undo", async () => {
  const account = { "X-Practice-Account": alice };
  const headers = { ...account, "X-Practice-Board": "queue-v1" };
  const load = await send("GET", undefined, alice, headers);
  expect(await load.json()).toMatchObject({ format: "queue-v1", practiced: [], unpracticed: [[phraseId, phraseId, "preset", "", ""]] });
  const old = await send("GET", undefined, alice, { ...account, "X-Practice-Board": "unknown" });
  expect(await old.json()).toMatchObject({ unpracticed: [{ phraseId }] });
  expect((await send("GET", undefined, bob, headers)).status).toBe(409);

  async function write(method: "POST" | "PATCH" | "DELETE", body: object) {
    const requestId = crypto.randomUUID();
    const response = await send(method, body, alice, { ...headers, "X-Practice-Request": requestId });
    const data = await response.json<{ board: { practiced: unknown[] } }>();
    expect(data).toMatchObject({ receipt: { requestId }, board: { format: "queue-v1" } });
    expect(data.board.practiced).toHaveLength(method === "DELETE" ? 0 : 1);
    return data;
  }
  expect(await write("POST", { rating: "good" })).toMatchObject({ progress: { credited: true } });
  const [{ id: eventId }] = await events();
  expect(await write("POST", { rating: "hard" })).toMatchObject({ result: { debounced: true }, progress: { credited: false } });
  expect(await write("PATCH", { eventId, rating: "good", expected: { rating: "hard" } })).toMatchObject({ restored: true });
  expect(await write("DELETE", { eventId })).toMatchObject({ deleted: true });
  expect(await events()).toEqual([]);
});

it("rejects a stale account on both mutations and the follow-up read", async () => {
  const stale = { "X-Practice-Account": alice, "X-Practice-Request": crypto.randomUUID() };
  const read = vi.spyOn(practice, "getReviewBoard");
  for (const method of ["POST", "GET", "DELETE", "PATCH"] as const) {
    const body = method === "GET" ? undefined : { rating: "good", expected: { rating: "hard" }, eventId: "other" };
    expect((await send(method, body, bob, stale)).status).toBe(409);
  }
  expect(await events(bob)).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});

it("carries Review receipts and account checks through the mobile path/body bridge without exposing account IDs", async () => {
  const { nativeFetch } = await import("../../mobile/src/transport.js");
  const { reviewBoardHeaders } = await import("../../lib/vocabulary/review-request");
  const seen: string[] = [];
  let subject = alice;
  const mobile = nativeFetch({
    async request({ path, method, body }: { path: string; method: "GET" | "POST"; body: string | null }) {
      seen.push(path);
      const response = await { GET, POST }[method](new Request(origin + path, {
        method, body, headers: { origin, [AUTHENTICATED_USER_HEADER]: encodeUserContext({ subject, email: "", name: subject }) },
      }));
      return { status: response.status, body: await response.text() };
    },
  }, new URL("https://localhost/"), () => { throw new Error("unexpected browser request"); });
  const url = "/api/practice-memory";
  const requestId = crypto.randomUUID();
  const headers = reviewBoardHeaders(alice);
  const rating = {
    method: "POST", headers: { ...headers, "X-Practice-Request": requestId }, body: JSON.stringify({ phraseId, rating: "good" }),
  };
  expect(await (await mobile(url, rating)).json()).toMatchObject({ receipt: { requestId }, board: { format: "queue-v1" } });
  expect((await mobile(url + "?timeZone=UTC", { headers })).status).toBe(200);
  const badge = await mobile(url, { headers: { ...headers, "X-Practice-Board": "count-v1" } });
  expect(await badge.json()).toMatchObject({ format: "count-v1", dueCount: 0 });
  subject = bob;
  expect((await mobile(url + "?timeZone=UTC", { headers })).status).toBe(409);
  expect((await mobile(url, rating)).status).toBe(409);
  expect(await events(bob)).toEqual([]);
  expect(seen).toHaveLength(5);
  expect(seen.every(path => !path.includes(alice) && !path.includes("..") && path.startsWith(url))).toBe(true);
  expect(seen[1]).not.toBe(seen[3]);
});
