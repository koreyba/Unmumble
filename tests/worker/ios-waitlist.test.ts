/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../../app/api/ios-waitlist/route";

const origin = "https://unmumble.test";
const limit = vi.fn();
const count = () => env.DB.prepare("SELECT COUNT(*) FROM ios_waitlist").first<number>("COUNT(*)");

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM ios_waitlist").run();
  limit.mockReset().mockResolvedValue({ success: true });
  Object.assign(env, {
    FEEDBACK_CLIENT_RATE_LIMITER: { limit },
    FEEDBACK_EDGE_AGGREGATE_RATE_LIMITER: { limit },
  });
});

async function submit(body: unknown, headers: Record<string, string> = {}) {
  const response = await POST(new Request(origin + "/api/ios-waitlist", {
    method: "POST", body: JSON.stringify(body),
    headers: { origin, "content-type": "application/json", "cf-connecting-ip": "203.0.113.1", ...headers },
  }));
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.text()).toBe("");
  return response.status;
}

it("stores one signup per email and keeps the original language and time on repeat submissions", async () => {
  const first = { email: " Learner+ios@Example.org " };
  expect(await submit(first, { cookie: "unmumble_ui=uk" })).toBe(204);
  expect(limit.mock.calls[0][0].key).toMatch(/^ios-waitlist:client:[a-f0-9]{64}$/);
  expect(limit.mock.calls[1][0].key).toBe("ios-waitlist:edge-aggregate");
  const row = await env.DB.prepare("SELECT * FROM ios_waitlist").first();
  expect(row).toEqual({ email: "learner+ios@example.org", locale: "uk", created_at: expect.any(String) });
  expect(await submit({ email: "learner+ios@example.org" })).toBe(204);
  expect(await count()).toBe(1);
  expect(await env.DB.prepare("SELECT * FROM ios_waitlist").first()).toEqual(row);
  expect(await submit({ email: "other@example.org" }, { "accept-language": "de-DE" })).toBe(204);
  expect(await count()).toBe(2);
  expect(await env.DB.prepare("SELECT locale FROM ios_waitlist WHERE email = 'other@example.org'").first("locale")).toBe("de");
});

it("rejects malformed, oversized, foreign and throttled submissions without saving them", async () => {
  const input = { email: "test@example.org" };
  expect(await submit(input, { origin: "https://other.example" })).toBe(403);
  expect(await submit(input, { "content-type": "text/plain" })).toBe(415);
  expect(await submit({ email: "a".repeat(1500) })).toBe(413);
  for (const email of ["", "not-an-email", "bad@host", null, "a".repeat(250) + "@example.org"]) {
    expect(await submit({ email })).toBe(400);
  }
  limit.mockResolvedValueOnce({ success: false });
  expect(await submit(input)).toBe(429);
  expect(await count()).toBe(0);
});
