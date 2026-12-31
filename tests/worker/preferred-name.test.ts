/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { ensureUser } from "@/lib/auth";
import * as route from "../../app/api/settings/name/route";
import { AUTHENTICATED_USER_HEADER, encodeUserContext, type AuthenticatedUser } from "@/lib/user-context";

const origin = "https://unmumble.test";
const alice = { subject: "name-alice", name: "Chen Lan", givenName: "Lan", email: "alice@example.test" };
const bob = { subject: "name-bob", name: "Bob Smith", email: "bob@example.test" };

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
  const req = new Request(origin + "/api/settings/name", { method, headers, body: JSON.stringify(data) });
  const response = await route[method](req);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return response;
}

async function read(user: AuthenticatedUser) {
  const response = await request(user);
  expect(response.status).toBe(200);
  return response.json();
}

it("prefers the Google given name, then the first display word, never an email", async () => {
  expect(await read(alice)).toEqual({ accountId: alice.subject, name: "Lan" });
  expect(await read(bob)).toEqual({ accountId: bob.subject, name: "Bob" });
  await ensureUser({ ...bob, name: bob.email });
  expect(await read(bob)).toEqual({ accountId: bob.subject, name: "" });
});

it("retains a custom name and an explicit opt-out across sign-ins for this account only", async () => {
  const save = (name: string) => request(alice, { accountId: alice.subject, name });
  expect(await (await save("  Анна-Марія   Роуз  ")).json()).toEqual({ name: "Анна-Марія Роуз" });
  await ensureUser({ ...alice, givenName: "Jane" });
  expect(await read(alice)).toMatchObject({ name: "Анна-Марія Роуз" });
  expect(await read(bob)).toMatchObject({ name: "Bob" });
  expect((await save("")).status).toBe(200);
  await ensureUser(alice);
  expect(await read(alice)).toMatchObject({ name: "" });
});

it("rejects guest, shared demo, wrong-account, cross-origin and invalid writes", async () => {
  const data = { accountId: alice.subject, name: "Mia" };
  expect((await request(null)).status).toBe(401);
  expect((await request(null, data)).status).toBe(401);
  expect((await request(bob, data)).status).toBe(409);
  expect((await request(alice, data, "https://elsewhere.test")).status).toBe(403);
  const demo = { ...alice, subject: "demo:play-test" };
  expect((await request(demo, { ...data, accountId: demo.subject })).status).toBe(403);
  for (const name of [null, 3, "a".repeat(61), "x\ny", "<tag>", alice.email, "123"]) {
    expect((await request(alice, { ...data, name })).status).toBe(400);
  }
  expect((await request(alice, { ...data, name: "x".repeat(4096) })).status).toBe(413);
  expect(await read(alice)).toMatchObject({ name: "Lan" });
});

it("keeps the Google given name separately from both display name and personal overrides", async () => {
  const profile = () => env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(alice.subject).first();
  expect(await profile()).toMatchObject({ given_name: "Lan", display_name: "Chen Lan", preferred_name: null });
  await ensureUser({ ...alice, givenName: "Lana" });
  expect(await profile()).toMatchObject({ given_name: "Lana" });
  await ensureUser({ ...alice, givenName: undefined, name: "" });
  expect(await profile()).toMatchObject({ given_name: "Lana", display_name: "Chen Lan" });
});
