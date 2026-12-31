/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/progress/badges/route";
import { achievementIds } from "@/lib/progress/milestones";
import { specialBadgeIds, type SpecialCollection } from "@/lib/progress/special-badges";
import { getProgress } from "@/lib/progress/store";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";

const origin = "https://unmumble.test";
const day = new Date("2026-01-03T10:00:00Z");
const claim = { action: "claim", supported: specialBadgeIds };
const alice = "alice";

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM users").run();
  await env.DB.batch([alice, "bob", "demo:visitor"].map(id =>
    env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, '2025-01-01T10:00:00Z', 'x')").bind(id)));
});

function send(subject = alice, body: object = claim, source = origin) {
  const headers = new Headers({ origin: source, "content-type": "application/json" });
  if (subject) headers.set(AUTHENTICATED_USER_HEADER, encodeUserContext({ subject, email: "", name: subject }));
  return POST(new Request(origin + "/api/progress/badges", {
    method: "POST", headers, body: JSON.stringify({ accountId: subject, ...body }),
  }));
}

async function collect(body: object = claim) {
  const response = await send(alice, body);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return response.json<SpecialCollection>();
}

it("only accepts account-bound delivery requests and never trusts client eligibility", async () => {
  expect((await send("")).status).toBe(401);
  expect((await send("demo:visitor")).status).toBe(403);
  expect((await send(alice, claim, "https://example.test")).status).toBe(403);
  expect((await send(alice, { ...claim, accountId: "bob" })).status).toBe(409);
  for (const body of [
    { ...claim, best: 100 }, { ...claim, action: "grant" }, { ...claim, timeZone: "bad-zone" },
    { ...claim, supported: [] }, { ...claim, supported: [null] }, { ...claim, supported: ["constructor"] },
    { action: "ack", leaseId: "", grantId: "x" }, { action: "ack", leaseId: "x", grantId: "x", extra: true },
  ]) expect((await send(alice, body)).status).toBe(400);
  expect(await collect()).toEqual({ grants: [], pending: [] });
});

it("reconciles once on Progress claim, preserving saved medals, score and a past streak", async () => {
  await env.DB.batch([
    ...achievementIds.map(track => env.DB.prepare(
      "INSERT INTO progress_awards(user_id,track,stars,level) VALUES (?, ?, 1, 1)").bind(alice, track)),
    env.DB.prepare(`
      WITH RECURSIVE days(d) AS (SELECT 0 UNION ALL SELECT d+1 FROM days WHERE d < 99)
      INSERT INTO progress_playback_days(user_id,day) SELECT ?,date('2025-02-01','+'||d||' days') FROM days
    `).bind(alice),
  ]);
  const baseline = await getProgress(env.DB, alice, "UTC", day);
  expect(baseline.personal).toMatchObject({ best: 100, streak: 0, stars: 6 });
  expect(await collect()).toEqual({ grants: [], pending: [] });
  for (let visit = 0; visit < 2; visit++) {
    expect(await getProgress(env.DB, alice, "UTC", day, { claim: true })).toEqual(baseline);
  }
  const { pending, grants, leaseId } = await collect();
  expect(pending.map(g => g.badgeId).sort()).toEqual(["centurion", "explorer", "happyAnniversary", "unstoppable"]);
  expect(grants).toHaveLength(4);
  expect(Object.keys(grants[0]).sort()).toEqual(["awardedAt", "badgeId", "grantId", "source"]);
  expect((await collect()).pending).toEqual([]);
  const ack = { action: "ack", leaseId, grantId: pending[0].grantId };
  expect((await send("bob", ack)).status).toBe(409);
  expect((await send(alice, { ...ack, leaseId: "other" })).status).toBe(409);
  expect((await send(alice, ack)).status).toBe(200);
  expect((await send(alice, ack)).status).toBe(200);
  expect(await (await send("bob")).json()).toEqual({ grants: [], pending: [] });
});

it("does not consume undisplayable awards on an older client", async () => {
  await getProgress(env.DB, alice, "UTC", day, { claim: true });
  expect(await collect({ ...claim, supported: ["betaTester", "future"] })).toEqual({ grants: [], pending: [] });
  expect((await collect()).pending).toMatchObject([{ badgeId: "happyAnniversary", count: 1 }]);
});

it("keeps ordinary progress when automatic grants fail, retries once and fences a recreated account", async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO progress_listens (user_id, phrase_id) SELECT ?, id FROM phrases LIMIT 1").bind(alice),
    env.DB.prepare("INSERT INTO progress_settings (user_id, goal, league_alias) VALUES (?, 10, 'PLAYER')").bind(alice),
  ]);
  const baseline = await getProgress(env.DB, alice, "UTC", day);
  expect(baseline.personal).toMatchObject({ goal: 10, stars: 1, xp: 5 });
  const visit = () => getProgress(env.DB, alice, "UTC", day, { claim: true });
  await env.DB.prepare(`
    CREATE TRIGGER reject_anniversary BEFORE INSERT ON special_badge_events
    WHEN NEW.badge_id = 'happyAnniversary' BEGIN SELECT RAISE(ABORT, 'unavailable'); END
  `).run();
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(await visit()).toEqual({ ...baseline, newStars: { listened: 1 } });
    expect(warning).toHaveBeenCalledWith("Special badge reconciliation failed");
    expect(await collect()).toEqual({ grants: [], pending: [] });
  } finally {
    warning.mockRestore();
    await env.DB.prepare("DROP TRIGGER reject_anniversary").run();
  }
  expect(await visit()).toEqual(baseline);
  expect(await visit()).toEqual(baseline);
  const delivered = await collect();
  expect(delivered.pending).toMatchObject([{ badgeId: "happyAnniversary", count: 1 }]);
  expect(delivered.grants).toHaveLength(1);

  await env.DB.batch([
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(alice),
    env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, ?, 'x')").bind(alice, day.toISOString()),
  ]);
  expect(await visit()).toMatchObject({ personal: { stars: 0, xp: 0 }, league: null });
  expect(await collect()).toEqual({ grants: [], pending: [] });
  expect((await send(alice, {
    action: "ack", leaseId: delivered.leaseId, grantId: delivered.pending[0].grantId,
  })).status).toBe(409);
});
