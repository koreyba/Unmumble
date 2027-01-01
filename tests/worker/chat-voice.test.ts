/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { ensureUser } from "@/lib/auth";
import * as route from "../../app/api/settings/voice/route";
import { AUTHENTICATED_USER_HEADER, encodeUserContext, type AuthenticatedUser } from "@/lib/user-context";
const origin = "https://unmumble.test";
const alice = { subject: "voice-alice", name: "Chen Lan", givenName: "Lan", email: "alice@example.test" };
const bob = { subject: "voice-bob", name: "Bob Smith", email: "bob@example.test" };

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM users WHERE id IN (?, ?)").bind(alice.subject, bob.subject).run();
  await ensureUser(alice);
  await ensureUser(bob);
});

async function request(user: AuthenticatedUser | null, data?: unknown, from = origin) {
  const headers = new Headers({ origin: from, "content-type": "application/json" });
  if (user) headers.set(AUTHENTICATED_USER_HEADER, encodeUserContext(user));
  const method = data === undefined ? "GET" : "PUT";
  const req = new Request(origin + "/api/settings/voice", { method, headers, body: JSON.stringify(data) });
  const response = await route[method](req);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return response;
}

async function read(user: AuthenticatedUser) {
  const response = await request(user);
  expect(response.status).toBe(200);
  return response.json();
}

it("remembers a validated voice and pace for one account until explicitly reset", async () => {
  const preference = { voice: "bf_emma", speed: 0.9 };
  const change = { accountId: alice.subject, preference };
  expect((await request(alice, change)).status).toBe(200);
  expect(await read(alice)).toEqual(change);
  expect(await read(bob)).toEqual({ accountId: bob.subject, preference: null });
  expect((await request(alice, { ...change, preference: null })).status).toBe(200);
  expect(await read(alice)).toEqual({ accountId: alice.subject, preference: null });
});

it("rejects cross-account, shared, malformed and cross-origin preference changes", async () => {
  const change = { accountId: alice.subject, preference: { voice: "bf_emma", speed: 1 } };
  expect((await request(null, change)).status).toBe(401);
  expect((await request(bob, change)).status).toBe(409);
  expect((await request(alice, change, "https://example.test")).status).toBe(403);
  expect((await request({ ...alice, subject: "demo:shared" }, change)).status).toBe(403);
  for (const preference of [{ voice: "x", speed: 1 }, { voice: "af_heart", speed: 12 }, {}, "reset"]) {
    expect((await request(alice, { ...change, preference })).status).toBe(400);
  }
  expect(await read(alice)).toEqual({ accountId: alice.subject, preference: null });
});
