/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { GET, PUT } from "../../app/api/settings/practice-tour/route";
import { GET as getTrainer, PUT as putTrainer } from "../../app/api/settings/trainer-tour/route";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "../../lib/user-context";
import { ensureUser } from "../../lib/auth";

const origin = "https://unmumble.test";
const alice = { subject: "tour-alice", name: "Alice", email: "alice@example.test" };
const bob = { subject: "tour-bob", name: "Bob", email: "bob@example.test" };

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await ensureUser(alice);
  await ensureUser(bob);
});

function request(user: typeof alice | null, status?: string, accountId = user?.subject, source = origin) {
  const headers = new Headers({ origin: source, "content-type": "application/json" });
  if (user) headers.set(AUTHENTICATED_USER_HEADER, encodeUserContext(user));
  return new Request(origin + "/api/settings/practice-tour", {
    method: status ? "PUT" : "GET", headers,
    body: status ? JSON.stringify({ accountId, status }) : undefined,
  });
}

async function current(user: typeof alice, get = GET) {
  const response = await get(request(user));
  expect(response.headers.get("cache-control")).toContain("no-store");
  return (await response.json<{ status: string }>()).status;
}

it("records the account result across sessions, preserving completion on concurrent skips and replays", async () => {
  expect(await current(alice)).toBe("pending");
  expect((await PUT(request(alice, "skipped"))).status).toBe(204);
  await ensureUser(alice);
  expect(await current(alice)).toBe("skipped");
  expect((await PUT(request(alice, "completed"))).status).toBe(204);
  await PUT(request(alice, "skipped"));
  await PUT(request(alice, "completed"));
  expect(await current(alice)).toBe("completed");
  expect(await current(bob)).toBe("pending");
});

it("rejects guest requests, cross-origin updates, a changed account and invalid states", async () => {
  expect((await GET(request(null))).status).toBe(401);
  expect((await PUT(request(null, "completed"))).status).toBe(401);
  expect((await PUT(request(bob, "skipped", bob.subject, "https://other.example"))).status).toBe(403);
  expect((await PUT(request(bob, "completed", alice.subject))).status).toBe(409);
  expect((await PUT(request(bob, "pending"))).status).toBe(400);
  expect(await current(bob)).toBe("pending");
});

it("keeps trainer results independent from Practice and preserves completion on replay", async () => {
  const practice = await current(bob);
  expect(await current(bob, getTrainer)).toBe("pending");
  expect((await getTrainer(request(null))).status).toBe(401);
  expect((await putTrainer(request(bob, "skipped", alice.subject))).status).toBe(409);
  expect((await putTrainer(request(bob, "skipped"))).status).toBe(204);
  await ensureUser(bob);
  expect(await current(bob, getTrainer)).toBe("skipped");
  expect(await current(alice, getTrainer)).toBe("pending");
  await putTrainer(request(bob, "completed"));
  await putTrainer(request(bob, "skipped"));
  expect(await current(bob, getTrainer)).toBe("completed");
  expect(await current(bob)).toBe(practice);
});
