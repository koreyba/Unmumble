/// <reference types="@cloudflare/vitest-plugin/types" />
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import { env } from "cloudflare:workers";
import { applyD1Migrations, createExecutionContext, type D1Migration } from "cloudflare:test";
import { POST as progress } from "@/app/api/progress/route";
import { POST as studentBadges } from "@/app/api/progress/badges/route";
import { specialBadgeIds, type SpecialCollection, type SpecialGrant } from "@/lib/progress/special-badges";
import type { OwnerGrant } from "@/lib/progress/special-store";
import { GET as vocabulary, POST as addWord } from "@/app/api/phrases/route";
import { POST as translate } from "@/app/api/translate/route";
import { GET as chatDetail } from "@/app/api/ai/chats/[chatId]/route";
import { POST as message } from "@/app/api/ai/chats/[chatId]/messages/route";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import { storeIntegrationSecret } from "@/lib/integration-secrets";
import { admitExample, reserve } from "@/lib/subscriptions/meter";
import { access, summary } from "@/lib/subscriptions/access";
import { syncSubscription } from "@/lib/subscriptions/provider";
import { day, resetAt } from "@/lib/subscriptions/plans";
import { beforeAll, beforeEach, afterEach, expect, it, vi } from "vitest";
import { appSessionCookie, issueAppSession } from "@/lib/app-session";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";
import { ensureUser } from "@/lib/auth";
import worker from "../../worker/index";
import { subscriptionRequest } from "../../worker/subscriptions";
import { createHash } from "node:crypto";

// Route the authenticated learner requests to the actual handlers against the Owner's D1.
vi.mock("vinext/server/app-router-entry", () => ({
  default: {
    fetch(request: Request) {
      const path = new URL(request.url).pathname;
      if (path === "/api/progress") return progress(request);
      if (path === "/api/progress/badges") return studentBadges(request);
      return new Response("app");
    },
  },
}));
const origin = "http://localhost:5173";
const bindings = { ...env, BILLING_UI: "on" as "on" | "off", BILLING_MODE: "enforce", BILLING_ADMIN_ID: "owner", BILLING_MOCK: "local" };
const api = "/api/subscription";
const admin = "/api/admin/subscriptions";
const badges = "/api/admin/badges";
const email = "student@example.org";
const cookies = new Map<string, string>();

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM users").run();
  for (const subject of ["student", "owner"]) {
    const user = { subject, email: subject + "@example.org", name: subject };
    await ensureUser(user);
    const session = await issueAppSession(new Request(origin), user, d1AppSessionStore(env.DB));
    cookies.set(subject, appSessionCookie(session.token).split(";")[0]);
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function send(path: string, body?: unknown, who = "student", config = bindings, from = origin, host = origin) {
  return worker.fetch(new Request(host + path, {
    method: body === undefined ? "GET" : "POST",
    body: JSON.stringify(body),
    headers: { Cookie: cookies.get(who) || "", Origin: from, "Content-Type": "application/json" },
  }), config, createExecutionContext());
}
async function inspect() {
  const response = await send(admin, { action: "lookup", email }, "owner");
  expect(response.status).toBe(200);
  return response.json<{ target: { id: string; createdAt: string }; history: unknown[] }>();
}
async function change(input: object) {
  const { target } = await inspect();
  return send(admin, { ...input, target, reason: "Support request" }, "owner");
}
const resetRequest = (metric: "turns" | "characters" | "youglish") =>
  ({ action: "reset", metric, operationId: crypto.randomUUID(), period: resetAt(metric, Date.now()) });
const play = (clip: string) => send(api + "/youglish", { clip });
const mock = (action: string, revision: number, plan?: string) =>
  change({ action: "simulate", event: { action, revision, plan } });
async function state() {
  const response = await send(api);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return response.json<{ plan: string; usage: Record<string, { used: number; limit: number }> }>();
}

it("includes Pro for all accounts without creating a payment, gift or owner access", async () => {
  const pro = { ...bindings, BILLING_DEFAULT_PLAN: "pro" as const };
  const view = await send(api, undefined, "student", pro);
  expect(await view.json()).toMatchObject({
    plan: "pro", defaultPlan: "pro", paid: [], gift: null,
    usage: { turns: { limit: 300 }, youglish: { limit: 100 }, characters: { limit: 100000 } },
  });
  expect(await (await send("/api/session", undefined, "student", pro)).json())
    .toMatchObject({ user: { chatLocked: false, videosLocked: false } });
  expect((await send(admin, { action: "lookup", email }, "student", pro)).status).toBe(403);
  expect((await send(api, undefined, "guest", pro)).status).toBe(401);
  expect((await send(api + "/plan", { plan: "pro", revision: 1 }, "student", pro)).status).toBe(409);
  expect((await reserve(pro, "student", "turns", 1, "pro")).ok).toBe(true);
  await ensureUser({ subject: "new", name: "New", email: "new@example.org" });
  const result = await send(admin, { action: "list", query: "", page: 0 }, "owner", { ...pro, BILLING_MODE: "off" });
  const { users } = await result.json<{ users: { plan: string; source: string }[] }>();
  expect(users).toHaveLength(3);
  for (const user of users) expect(user).toMatchObject({ plan: "pro", source: "default" });
  const invalid = { ...bindings, BILLING_DEFAULT_PLAN: "unknown" };
  expect(await summary(invalid, "student")).toMatchObject({ plan: "free", paid: [], gift: null });
});

it("keeps Pro through expiry, preserves personal limits and restores underlying plans on rollback", async () => {
  const pro = { ...bindings, BILLING_DEFAULT_PLAN: "pro" as const };
  await change({ action: "grant", plan: "chrome", until: null });
  await change({ action: "limit", metric: "youglish", limit: 4 });
  await mock("start", 1, "core");
  const detail = await send(admin, { action: "lookup", email }, "owner", pro);
  expect(await detail.json()).toMatchObject({
    plan: "pro", paid: [{ plan: "core" }], gift: { plan: "chrome" }, usage: { youglish: { limit: 4 } },
  });
  expect((await send(api + "/plan", { plan: "pro", revision: 2 }, "student", pro)).status).toBe(409);
  expect((await state()).plan).toBe("core");
  await mock("expire", 2);
  expect((await access(pro, "student")).plan).toBe("pro");
  expect((await state()).plan).toBe("chrome");
  await change({ action: "revoke" });
  expect((await access(pro, "student")).plan).toBe("pro");
  expect((await state()).plan).toBe("free");
});

it("protects the owner page and API with the authenticated subject and origin", async () => {
  expect((await send(api, undefined, "guest")).status).toBe(401);
  expect((await send("/admin")).status).toBe(403);
  expect((await send("/admin.rsc")).status).toBe(403);
  const component = await send("/admin.rsc?_rsc", undefined, "owner");
  expect(component.status).toBe(200);
  expect(component.headers.get("Cache-Control")).toContain("no-store");
  expect((await send("/admin", undefined, "owner")).status).toBe(200);
  expect((await send(admin, { action: "lookup", email })).status).toBe(403);
  expect((await send(admin, {}, "owner", bindings, "https://evil.invalid")).status).toBe(403);
  expect((await send(admin, {}, "owner", { ...bindings, BILLING_ADMIN_ID: "" })).status).toBe(403);
  expect((await send(admin, { action: "lookup", email: "unknown@example.org" }, "owner")).status).toBe(404);
});

it("applies the Owner and JSON gates to badge reads and changes even when subscription UI is off", async () => {
  const { target } = await inspect();
  const hidden = { ...bindings, BILLING_UI: "off" as const };
  const grant = { action: "grant", target, badgeId: "betaTester", reason: "Beta", operationId: crypto.randomUUID() };
  const list = { action: "list", badgeId: grant.badgeId, page: 1 };
  for (const body of [list, grant, { action: "detail", target }]) {
    expect((await send(badges, body, "guest", hidden)).status).toBe(401);
    expect((await send(badges, body, "student", hidden)).status).toBe(403);
    expect((await send(badges, body, "owner", hidden, "https://other.invalid")).status).toBe(403);
  }
  expect((await send(badges, undefined, "owner")).status).toBe(405);
  for (const invalid of [{ ...list, page: 0 }, { ...grant, badgeId: "unreleased" }, { ...grant, reason: " " },
    { ...grant, count: 10 }, { ...grant, operationId: "" }, { ...grant, reason: "x".repeat(241) }]) {
    expect((await send(badges, invalid, "owner")).status).toBe(400);
  }
  const stale = { ...target, createdAt: "stale" };
  expect((await send(badges, { ...grant, target: stale }, "owner")).status).toBe(409);
  expect((await send(badges, { action: "detail", target: stale }, "owner")).status).toBe(409);
  const response = await send(badges, list, "owner", hidden);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ holders: [], total: 0, pageSize: 20 });
});

it("grants a secret badge by account, records corrections and lists active holders without audit notes", async () => {
  const { target } = await inspect();
  const request = (body: object) => send(badges, body, "owner");
  const history = async () => (await request({ action: "detail", target })).json<{ grants: { grantId: string }[] }>();
  const grant = { action: "grant", target, badgeId: "explorer", reason: "  Pilot  ", operationId: crypto.randomUUID() };
  const list = () => request({ action: "list", badgeId: grant.badgeId, page: 1 });
  expect((await request(grant)).status).toBe(200);
  expect((await request(grant)).status).toBe(200);
  expect((await request({ ...grant, reason: "Changed" })).status).toBe(409);
  expect((await request({ ...grant, operationId: crypto.randomUUID() })).status).toBe(409);
  const { grants } = await history();
  expect(grants).toMatchObject([{ actor: "owner", reason: "Pilot", source: "owner", revokedAt: null }]);
  const active = await list();
  expect(await active.json()).toEqual({
    holders: [{ ...target, name: "student", email, count: 1, latestAt: expect.any(String) }], total: 1, pageSize: 20,
  });
  const revoke = { action: "revoke", target, reason: "Correction", operationId: crypto.randomUUID(), grantId: grants[0].grantId };
  expect((await request(revoke)).status).toBe(200);
  expect(await (await list()).json()).toMatchObject({ holders: [], total: 0 });
  expect((await request({ ...revoke, action: "reissue", operationId: crypto.randomUUID() })).status).toBe(200);
  expect((await history()).grants).toMatchObject([
    { grantId: expect.not.stringMatching(grants[0].grantId), revokedAt: null },
    { revokedBy: "owner", revokeReason: "Correction", replaced: true },
  ]);
  expect((await inspect()).history).toHaveLength(0);
});

async function visitProgress(accountId: string) {
  const snapshot = await send("/api/progress?timeZone=UTC&milestones=2", { accountId, claim: true });
  expect(snapshot.status).toBe(200);
  const response = await send("/api/progress/badges", { accountId, action: "claim", supported: specialBadgeIds });
  expect(response.status).toBe(200);
  return response.json<SpecialCollection>();
}

it("shows both grants immediately even when the previous celebration is still open", async () => {
  const { target } = await inspect();
  const grant = (badgeId: string) => send(badges, {
    action: "grant", target, badgeId, reason: "Contribution", operationId: crypto.randomUUID(),
  }, "owner");
  expect((await grant("betaTester")).status).toBe(200);
  const first = await visitProgress(target.id);
  expect(first.pending).toMatchObject([{ badgeId: "betaTester" }]);
  expect((await grant("bugHunter")).status).toBe(200);
  const second = await visitProgress(target.id);
  expect(second.grants).toMatchObject([{ badgeId: "bugHunter" }, first.grants[0]]);
  expect(second.pending).toEqual([]);

  const ack = await send("/api/progress/badges", {
    accountId: target.id, action: "ack", leaseId: first.leaseId, grantId: first.pending[0].grantId,
  });
  expect(ack.status).toBe(200);
  const next = await visitProgress(target.id);
  expect(next.grants).toEqual(second.grants);
  expect(next.pending).toEqual([{ ...second.grants[0], count: 1 }]);
});

it("keeps every distinct Owner grant on the same learner through subsequent grants and a targeted revoke", async () => {
  const { target } = await inspect();
  const accountId = target.id;
  const adminAction = async (input: object) => {
    const response = await send(badges, { target, ...input }, "owner");
    expect(response.status).toBe(200);
    return response;
  };
  const history = async () => {
    const response = await adminAction({ action: "detail" });
    return (await response.json<{ grants: OwnerGrant[] }>()).grants;
  };

  const expected: SpecialGrant[] = [];
  for (const badgeId of specialBadgeIds) {
    await adminAction({ action: "grant", badgeId, reason: "Contribution", operationId: crypto.randomUUID() });
    const records = await history();
    const { grantId, awardedAt } = records[0];
    const grant: SpecialGrant = { badgeId, grantId, awardedAt, source: "owner" };
    expected.unshift(grant);
    expect(records).toMatchObject(expected.map(item => ({ ...item, revokedAt: null })));

    const collection = await visitProgress(accountId);
    expect(collection.grants).toEqual(expected);
    expect(collection.pending).toEqual([{ ...grant, count: 1 }]);
    const ack = await send("/api/progress/badges", { accountId, action: "ack", leaseId: collection.leaseId, grantId });
    expect(ack.status).toBe(200);
  }

  const removed = expected.find(g => g.badgeId === "earlyAdopter")!;
  await adminAction({ action: "revoke", grantId: removed.grantId, reason: "Correction", operationId: crypto.randomUUID() });
  const retained = expected.filter(g => g.grantId !== removed.grantId);
  const records = await history();
  expect(records.filter(g => g.revokedAt)).toMatchObject([{ ...removed, revokedBy: "owner" }]);
  expect(records.filter(g => !g.revokedAt)).toMatchObject(retained);
  expect(await visitProgress(accountId)).toEqual({ grants: retained, pending: [] });
});

it("pins admin access to the configured subject, ignoring local overrides outside loopback", async () => {
  const request = new Request("https://unmumble.online/admin");
  const config = {
    ...bindings, BILLING_ADMIN_ID: "student",
    BILLING_ADMIN_ID_SHA256: createHash("sha256").update("owner").digest("hex"),
  };
  expect(await subscriptionRequest(request, config, "owner")).toBeNull();
  expect((await subscriptionRequest(request, config, "student"))?.status).toBe(403);
  const hidden = { ...config, BILLING_MODE: "off", BILLING_UI: "off" };
  expect(await subscriptionRequest(request, hidden, "owner")).toBeNull();
  expect((await subscriptionRequest(request, hidden, "student"))?.status).toBe(403);
  expect((await subscriptionRequest(request, { ...config, BILLING_ADMIN_ID_SHA256: "" }, "owner"))?.status).toBe(403);
  for (const subject of ["legacy:owner", "demo:owner"]) {
    const invalid = { ...config, BILLING_ADMIN_ID_SHA256: createHash("sha256").update(subject).digest("hex") };
    expect((await subscriptionRequest(request, invalid, subject))?.status).toBe(403);
  }
  const apiRequest = () => new Request("https://unmumble.online" + admin, {
    method: "POST", headers: { Origin: "https://unmumble.online", "Content-Type": "application/json" },
    body: JSON.stringify({ action: "list", query: "", page: 0 }),
  });
  expect((await subscriptionRequest(apiRequest(), config, "student"))?.status).toBe(403);
  expect((await subscriptionRequest(apiRequest(), hidden, "owner"))?.status).toBe(200);
  expect((await subscriptionRequest(apiRequest(), hidden, "student"))?.status).toBe(403);
  expect((await subscriptionRequest(apiRequest(), config, "owner"))?.status).toBe(200);
});

it("hides customer controls and plan changes by default while leaving owner support available", async () => {
  const config = { ...bindings, BILLING_UI: "off" as const };
  for (const who of ["student", "owner"]) {
    expect((await send("/plans", undefined, who, config)).status).toBe(404);
    expect((await send("/plans.rsc", undefined, who, config)).status).toBe(404);
    expect((await send(api, undefined, who, config)).status).toBe(404);
    expect((await send(api + "/plan", { plan: "pro", revision: 1 }, who, config)).status).toBe(404);
    expect(await (await send("/api/session", undefined, who, config)).json()).not.toHaveProperty("user.subscriptionsVisible");
  }
  expect((await send("/admin", undefined, "owner", config)).status).toBe(200);
  expect((await send("/admin", undefined, "student", config)).status).toBe(403);
  expect((await state()).plan).toBe("free");
});

it("allows read-only plan comparison in preview without enabling enforcement or simulated charges", async () => {
  const config = { ...bindings, BILLING_MODE: "off", BILLING_MOCK: "" };
  expect(await (await send("/api/session", undefined, "student", config)).json()).toMatchObject({ user: { subscriptionsVisible: true } });
  expect(await (await send(api, undefined, "student", config)).json()).toMatchObject({ mode: "off", plan: "free", mock: false });
  expect(await (await send(api, undefined, "owner")).json()).not.toHaveProperty("owner");
  expect((await send("/plans", undefined, "student", config)).status).toBe(200);
  expect((await send("/plans.rsc", undefined, "student", config)).status).toBe(200);
  expect((await send(api + "/plan", { plan: "pro", revision: 1 }, "student", config)).status).toBe(404);
});

it("grants access without payment, requires reasons and audits changes without exposing them", async () => {
  const { target } = await inspect();
  const gift = { action: "grant", plan: "pro", until: null };
  expect((await send(admin, { ...gift, target }, "owner")).status).toBe(400);
  expect((await change({ ...gift, until: Date.now() - 1 })).status).toBe(400);
  expect((await change(gift)).status).toBe(200);
  expect(await state()).toMatchObject({ plan: "pro", gift: { until: null } });
  expect(await state()).not.toHaveProperty("history");
  expect((await change({ action: "revoke" })).status).toBe(200);
  expect((await state()).plan).toBe("free");
  expect((await inspect()).history).toHaveLength(2);
});

it("keeps vocabulary and history usable while gating study, video writes and hosted AI", async () => {
  for (const path of ["/api/phrases", "/api/examples", "/api/ai/chats/c/messages/m/cancel"]) {
    expect((await send(path, {})).status).toBe(200);
  }
  expect((await send("/api/ai/chats")).status).toBe(200);
  expect((await send("/api/practice-memory", {})).status).toBe(403);
  expect((await send("/api/videos/", {})).status).toBe(403);
  expect((await send("/api/ai/chats", {})).status).toBe(403);
  await change({ action: "grant", plan: "core", until: Date.now() + 60000 });
  expect((await send("/api/practice-memory", {})).status).toBe(200);
  expect((await send("/api/ai/chats/c/messages", {})).status).toBe(403);
  expect((await send("/api/ai/dictation", {})).status).toBe(403);
  await change({ action: "grant", plan: "pro", until: null });
  expect((await send("/api/ai/chats/c/messages", {})).status).toBe(200);
  expect((await send("/api/ai/dictation", {})).status).toBe(200);
});

it("charges distinct YouGlish examples once across tabs and serializes the last unit", async () => {
  const now = Date.now();
  vi.stubGlobal("Date", class extends Date { static now() { return now; } });
  const repeated = await Promise.all([play("clip-1"), play("clip-1"), play("clip-2")]);
  expect(repeated.map(r => r.status)).toEqual([200, 200, 200]);
  const last = await Promise.all([play("clip-3"), play("clip-4")]);
  expect(last.map(r => r.status).sort()).toEqual([200, 429]);
  expect((await play("clip-1")).status).toBe(200);
  expect((await state()).usage.youglish).toMatchObject({ used: 3, limit: 3 });
});

it("changes a user's quota, resets it and returns to plan defaults", async () => {
  await change({ action: "limit", metric: "youglish", limit: 1 });
  expect((await play("new")).status).toBe(200);
  expect((await play("other")).status).toBe(429);
  await change(resetRequest("youglish"));
  expect((await play("other")).status).toBe(200);
  await change({ action: "limit", metric: "youglish", limit: null });
  expect((await state()).usage.youglish).toMatchObject({ used: 1, limit: 3 });
});

it("preserves access before launch and meters without denial in observe mode", async () => {
  for (const mode of ["off", "observe"]) {
    const config = { ...bindings, BILLING_MODE: mode };
    expect((await send("/api/practice-memory", {}, "student", config)).status).toBe(200);
    for (let i = 0; i < 4; i++) {
      expect((await send(api + "/youglish", { clip: mode + i }, "student", config)).status).toBe(200);
    }
  }
  expect((await state()).usage.youglish.used).toBe(4);
});

it("never exposes the simulator publicly or honors simulated purchases with mock disabled", async () => {
  const config = { ...bindings, BILLING_MOCK: "" };
  expect((await send(api + "/mock", {}, "student", config)).status).toBe(404);
  const remote = "https://unmumble.online";
  expect((await send(api + "/mock", {}, "student", bindings, remote, remote)).status).toBe(404);
  expect((await mock("start", 1, "chrome")).status).toBe(200);
  expect(await (await send(api, undefined, "student", config)).json()).toMatchObject({ plan: "free" });
});

it("applies upgrades now and downgrades on renewal, ignores duplicate and stale revisions", async () => {
  await mock("start", 1, "chrome");
  expect((await state()).plan).toBe("chrome");
  await mock("upgrade", 2, "pro");
  await mock("downgrade", 3, "core");
  expect((await state()).plan).toBe("pro");
  await mock("renew", 4);
  expect((await state()).plan).toBe("core");
  await mock("refund", 5);
  await mock("renew", 4);
  await mock("start", 5, "pro");
  expect((await state()).plan).toBe("free");
});

it("does not stack a gift and a subscription or end either one when the other expires", async () => {
  await mock("start", 1, "core");
  await mock("cancel", 2);
  expect(await state()).toMatchObject({ plan: "core", paid: [{ status: "canceling" }] });
  await change({ action: "grant", plan: "pro", until: null });
  expect((await state()).usage.youglish.limit).toBe(100);
  await change({ action: "revoke" });
  expect((await state()).plan).toBe("core");
  await mock("expire", 3);
  expect((await state()).plan).toBe("free");
});

it("anchors grace to the paid period and recovers when renewed", async () => {
  await mock("start", 1, "core");
  await mock("fail", 2);
  expect(await state()).toMatchObject({ plan: "core", paid: [{ status: "grace" }] });
  await mock("renew", 3);
  expect(await state()).toMatchObject({ plan: "core", paid: [{ status: "active" }] });
});

it("expires both sources on their exact boundaries and ignores stale provider snapshots after deletion", async () => {
  const { target } = await inspect();
  const end = Date.now() + day;
  const snapshot = { provider: "vendor", externalId: "sub-1", user: target.id, accountCreatedAt: target.createdAt,
    revision: 3, plan: "core", status: "grace", periodEnd: end, nextPlan: null } as const;
  expect(await syncSubscription(env.DB, snapshot)).toBe(true);
  expect(await syncSubscription(env.DB, { ...snapshot, revision: 2, status: "revoked" })).toBe(false);
  const accountCreatedAt = await env.DB.prepare("SELECT created_at FROM users WHERE id = 'owner'").first<string>("created_at");
  expect(await syncSubscription(env.DB, { ...snapshot, revision: 4, user: "owner", accountCreatedAt: accountCreatedAt! })).toBe(false);
  await change({ action: "grant", plan: "pro", until: end });
  expect((await access(bindings, "student", end - 1)).plan).toBe("pro");
  expect((await access(bindings, "student", end)).plan).toBe("core");
  expect((await access(bindings, "student", end + 3 * day)).plan).toBe("free");
  await play("video");
  await env.DB.prepare("DELETE FROM users WHERE id = 'student'").run();
  await env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('student','new','new')").run();
  expect(await syncSubscription(env.DB, snapshot)).toBe(false);
  expect(await summary(bindings, "student")).toMatchObject({ plan: "free", usage: { youglish: { used: 0 } } });
});

it("resets monthly usage at UTC rollover and isolates late releases from owner resets", async () => {
  await change({ action: "grant", plan: "pro", until: null });
  const held = await reserve(bindings, "student", "turns", 1, "pro");
  await change(resetRequest("turns"));
  await reserve(bindings, "student", "turns", 1, "pro");
  if (held.ok) await held.release();
  expect((await state()).usage.turns.used).toBe(1);
  const end = Date.UTC(2050, 0, 1);
  await reserve(bindings, "student", "characters", 100000, "core", end - 1);
  expect((await summary(bindings, "student", end - 1)).usage.characters.used).toBe(100000);
  expect((await summary(bindings, "student", end)).usage.characters.used).toBe(0);
});

function personalRequest(path: string, value: unknown, from = origin) {
  return new Request(origin + path, { method: "POST", headers: {
    [AUTHENTICATED_USER_HEADER]: encodeUserContext({ subject: "student", name: "Test", email }),
    Origin: from, "Content-Type": "application/json",
  }, body: JSON.stringify(value) });
}
it("meters only shared DeepL, counts Unicode characters and releases failed translations", async () => {
  Object.assign(env, { BILLING_MODE: "enforce", DEEPL_DEFAULT_API_KEY: "test",
    INTEGRATIONS_ENCRYPTION_KEY: "A".repeat(43) });
  const upstream = vi.fn(async () => Response.json({ translations: [{ text: "привет" }] }));
  vi.stubGlobal("fetch", upstream);
  const call = (extension = true) => translate(personalRequest("/api/translate", { text: "a😀", context: "ignore" },
    extension ? "chrome-extension://" + "a".repeat(32) : origin));
  expect((await call()).status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
  await change({ action: "grant", plan: "chrome", until: null });
  await change({ action: "limit", metric: "characters", limit: 2 });
  expect((await call(false)).status).toBe(403);
  upstream.mockResolvedValueOnce(new Response("", { status: 500 }));
  expect((await call()).status).toBe(502);
  expect((await call()).status).toBe(200);
  expect((await call()).status).toBe(429);
  await storeIntegrationSecret("student", "deepl", "personal");
  expect((await call()).status).toBe(200);
  expect((await state()).usage.characters.used).toBe(2);
});

it("reserves AI budget before generation and releases on rejected turns", async () => {
  const limiter = { limit: async () => ({ success: true }) };
  Object.assign(env, { BILLING_MODE: "enforce", AI_CHAT_USER_RATE_LIMITER: limiter,
    AI_CHAT_EDGE_AGGREGATE_RATE_LIMITER: limiter });
  const attempt = () => message(personalRequest("/api/ai/chats/x/messages",
    { clientMessageId: "first", content: "Hello" }), { params: Promise.resolve({ chatId: "x" }) });
  await change({ action: "grant", plan: "pro", until: null });
  await change({ action: "limit", metric: "turns", limit: 0 });
  expect((await attempt()).status).toBe(429);
  await change({ action: "limit", metric: "turns", limit: 1 });
  expect((await attempt()).status).toBe(404);
  expect((await state()).usage.turns.used).toBe(0);
});

it("only advertises restrictions after launch, including the player policy", async () => {
  const view = async (config = bindings) => (await send("/api/session", undefined, "student", config)).json();
  expect(await view({ ...bindings, BILLING_MODE: "off" })).not.toHaveProperty("billingMode");
  expect(await view()).toMatchObject({ billingMode: "enforce", user: { chatLocked: true, videosLocked: true } });
  await change({ action: "grant", plan: "pro", until: null });
  expect(await view()).toMatchObject({ user: { chatLocked: false, videosLocked: false } });
});

it("protects the real methods for review settings, edits and AI targets", async () => {
  for (const [path, method] of [["practice-memory/settings", "PUT"], ["practice-memory/history", "PATCH"],
    ["ai/chats/test/targets", "PATCH"]]) {
    const response = await worker.fetch(new Request(origin + "/api/" + path, {
      method, headers: { Cookie: cookies.get("student")! },
    }), bindings, createExecutionContext());
    expect(response.status).toBe(403);
  }
  expect((await send("/api/practice-memory/history")).status).toBe(200);
});

it("keeps the signed-in vocabulary export independent of shared translation or plan", async () => {
  Object.assign(env, { BILLING_MODE: "enforce", DEEPL_DEFAULT_API_KEY: "test" });
  const upstream = vi.fn(async () => new Response(null, { status: 500 }));
  vi.stubGlobal("fetch", upstream);
  const added = await addWord(personalRequest("/api/phrases", { text: "free word", context: "Keep it." }));
  expect(added.status).toBe(201);
  expect(upstream).not.toHaveBeenCalled();
  const response = await vocabulary(new Request(origin + "/api/phrases?export=words", {
    headers: personalRequest("/api/phrases", {}).headers,
  }));
  expect(response.headers.get("content-disposition")).toContain("attachment");
  expect(response.headers.has("x-unmumble-backfill")).toBe(false);
  expect(await response.json()).toMatchObject({ words: [{ text: "free word", context: "Keep it." }] });
});

it("does not keep raw example IDs in usage records", async () => {
  expect((await play("private-example")).status).toBe(200);
  const reference = await env.DB.prepare("SELECT reference FROM daily_examples WHERE user_id = 'student'").first<string>("reference");
  expect(reference).toBeTruthy();
  expect(reference).not.toContain("private-example");
});

it("lists members privately with partial search, stable pages and current access", async () => {
  const request = { action: "list", query: "", page: 0 };
  expect((await send(admin, request)).status).toBe(403);
  const list = async (query = "", page = 0) => {
    const response = await send(admin, { ...request, query, page }, "owner");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    return response.json<{ total: number; users: { id: string; plan: string }[] }>();
  };
  await change({ action: "grant", plan: "core", until: null });
  await env.DB.prepare("UPDATE users SET display_name = 'Elena Jones' WHERE id = 'student'").run();
  expect(await list("  LENa ")).toMatchObject({ total: 1, users: [{ id: "student", plan: "core", name: "Elena Jones" }] });
  expect((await list("dent@EXAM")).total).toBe(1);
  expect((await list("%")).total).toBe(0);
  for (let i = 0; i < 21; i++) await ensureUser({ subject: "id-" + i, email: i + "@example.org", name: "Member" });
  const a = await list();
  const b = await list("", 1);
  expect(a.total).toBe(23);
  expect(a.users).toHaveLength(20);
  expect(new Set([...a.users, ...b.users].map(user => user.id)).size).toBe(23);
  expect(a.users[0]).not.toHaveProperty("history");
});

it("opens the selected account even if its email is shared", async () => {
  await ensureUser({ subject: "duplicate", email, name: "Another person" });
  expect((await send(admin, { action: "lookup", email }, "owner")).status).toBe(409);
  const response = await send(admin, { action: "detail", id: "student" }, "owner");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ target: { id: "student" }, profile: { email, name: "student" } });
  expect((await send(admin, { action: "detail", id: "missing" }, "owner")).status).toBe(404);
});

it("reserves billing events for local owner support with an audit trail", async () => {
  const { target } = await inspect();
  const event = { action: "start", revision: 1, plan: "core" };
  const input = { action: "simulate", event, target, reason: "Test a renewal" };
  expect((await send(api + "/mock", event)).status).toBe(404);
  expect((await send(admin, input)).status).toBe(403);
  const remoteOwner = Object.assign({}, bindings, {
    BILLING_MOCK: "", BILLING_ADMIN_ID_SHA256: createHash("sha256").update("owner").digest("hex"),
  });
  expect((await send(admin, input, "owner", remoteOwner)).status).toBe(404);
  expect((await send(admin, { ...input, target: { ...target, createdAt: "old" } }, "owner")).status).toBe(409);
  expect((await send(admin, input, "owner")).status).toBe(200);
  expect((await send(admin, input, "owner")).status).toBe(409);
  expect((await inspect()).history).toHaveLength(1);
  expect((await state()).plan).toBe("core");
  expect(await (await send(api, undefined, "owner")).json()).toMatchObject({ plan: "free" });
});

it("customers confirm a plan for their own account and cannot trigger provider events", async () => {
  const url = api + "/plan";
  expect((await send("/plans")).status).toBe(200);
  expect((await send("/plans.rsc")).status).toBe(200);
  const remote = "https://unmumble.online";
  expect((await send(url, { plan: "pro", revision: 1 }, "student", bindings, remote, remote)).status).toBe(404);
  expect((await send(url, { action: "refund", revision: 1 })).status).toBe(400);
  expect((await send(url, { plan: "pro", revision: 1, user: "owner" })).status).toBe(400);
  expect((await send(url, { plan: "core", revision: 1 })).status).toBe(200);
  expect((await send(url, { plan: "pro", revision: 1 })).status).toBe(409);
  expect((await state()).plan).toBe("core");
  expect((await send(url, { plan: "pro", revision: 2 })).status).toBe(200);
  expect((await state()).plan).toBe("pro");
  await send(url, { plan: "chrome", revision: 3 });
  expect(await state()).toMatchObject({ plan: "pro", paid: [{ nextPlan: "chrome" }] });
  await send(url, { plan: "free", revision: 4 });
  expect(await state()).toMatchObject({ plan: "pro", paid: [{ status: "canceling", nextPlan: null }] });
  await send(url, { plan: "pro", revision: 5 });
  expect(await state()).toMatchObject({ plan: "pro", paid: [{ status: "active", nextPlan: null }] });
});

it("keeps grace intact when a scheduled downgrade fails to renew", async () => {
  await mock("start", 1, "pro");
  await mock("downgrade", 2, "core");
  await mock("fail", 3);
  expect((await send(api + "/plan", { plan: "pro", revision: 4 })).status).toBe(409);
  expect(await state()).toMatchObject({ plan: "pro", paid: [{ status: "grace", nextPlan: "core" }] });
  await mock("renew", 4);
  expect(await state()).toMatchObject({ plan: "core", paid: [{ status: "active", nextPlan: null }] });
});

it("isolates existing test purchases from requests outside the local preview", async () => {
  await mock("start", 1, "pro");
  const remote = "https://unmumble.online";
  const request = (path: string, body?: unknown) => send(path, body, "student", bindings, remote, remote);
  expect(await (await request(api)).json()).toMatchObject({ plan: "free", paid: [], mock: false });
  expect(await (await request("/api/session")).json()).toMatchObject({ user: { chatLocked: true, videosLocked: true } });
  expect((await request("/api/practice-memory")).status).toBe(403);
  expect((await request("/api/ai/chats", {})).status).toBe(403);
  expect((await state()).plan).toBe("pro");
});

it("retains same-day replay when a personal allowance is reduced to zero", async () => {
  expect((await play("used")).status).toBe(200);
  await change({ action: "limit", metric: "youglish", limit: 0 });
  expect((await play("used")).status).toBe(200);
  expect((await play("new")).status).toBe(429);
  expect((await state()).usage.youglish).toMatchObject({ used: 1, limit: 0 });
});

it("rejects support actions on a recreated account as a conflict without recording or applying the change", async () => {
  const { target } = await inspect();
  await env.DB.prepare("UPDATE users SET created_at='different account' WHERE id='student'").run();
  const response = await send(admin, { target, action: "grant", plan: "pro", until: null, reason: "Support" }, "owner");
  expect(response.status).toBe(409);
  expect((await state()).plan).toBe("free");
  expect((await inspect()).history).toHaveLength(0);
});

it("searches mixed case non-Latin names and treats pattern characters literally", async () => {
  await env.DB.prepare("UPDATE users SET display_name = 'Марія [Анна]* Σίσυφος' WHERE id = 'student'").run();
  for (const [query, total] of [["МАРІЯ", 1], ["ΣΊΣΥΦΟΣ", 1], ["Σίσυφος", 1], ["нНа]", 1], ["*", 1], ["?", 0], ["[а]", 0]] as const) {
    const response = await send(admin, { action: "list", query, page: 0 }, "owner");
    expect(await response.json()).toMatchObject({ total });
  }
});

it("forgets previous-day example references on next admission and isolates accounts", async () => {
  const midnight = Date.UTC(2050, 0, 1);
  await admitExample(bindings, "student", "old", midnight - 1);
  await admitExample(bindings, "owner", "old", midnight - 1);
  expect((await summary(bindings, "student", midnight)).usage.youglish.used).toBe(0);
  await admitExample(bindings, "student", "today", midnight);
  const old = await env.DB.prepare("SELECT user_id FROM daily_examples WHERE period = ?").bind(midnight).all();
  expect(old.results).toEqual([{ user_id: "owner" }]);
  expect((await summary(bindings, "student", midnight)).usage.youglish.used).toBe(1);
  expect((await summary(bindings, "owner", midnight)).usage.youglish.used).toBe(0);
});

async function addAiAttempt(id: string, user: string, when: string, cost: unknown, status = "complete") {
  const usage = JSON.stringify({ cost, upstreamInferenceCost: 123 });
  const sql = (query: string, ...args: string[]) => env.DB.prepare(query).bind(...args);
  await env.DB.batch([
    sql("INSERT INTO ai_chats (id, user_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)", id, user, when),
    sql(`INSERT INTO ai_chat_messages (id,chat_id,role,sequence,status,client_message_id,created_at,updated_at,usage_json)
      VALUES ('u:'||?1,?1,'user',0,'complete',?1,?2,?2,NULL),
        ('a:'||?1,?1,'assistant',1,'complete',?1,?2,?2,?3)`, id, when, usage),
    sql(`INSERT INTO ai_chat_assistant_attempts (id,user_id,chat_id,user_message_id,assistant_message_id,
      attempt_number,status,lease_expires_at,created_at,updated_at,completed_at,provider,usage_json)
      VALUES (?1,?2,?1,'u:'||?1,'a:'||?1,1,?3,?4,?4,?4,?4,'openrouter',?5)`, id, user, status, when, usage),
  ]);
}

it("shows only the owner's per-account reported AI costs and separates this UTC month from saved history", async () => {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const now = start.toISOString();
  await addAiAttempt("previous", "student", new Date(+start - 1).toISOString(), 0.125);
  await addAiAttempt("first", "student", now, 0.00001234);
  await addAiAttempt("second", "student", now, 0.00002);
  await addAiAttempt("cached", "student", now, 0);
  await addAiAttempt("missing", "student", now, null, "failed");
  await addAiAttempt("invalid", "student", now, "7.00");
  await addAiAttempt("pending", "student", now, 4, "pending");
  await addAiAttempt("other", "owner", now, 9);
  const month = { usd: expect.closeTo(0.00003234, 10), reported: 3, attempts: 5 };
  const expected = { month, history: { usd: expect.closeTo(0.12503234, 10), reported: 4, attempts: 6 } };
  expect(await inspect()).toMatchObject({ aiCosts: expected });
  const list = await send(admin, { action: "list", query: "student", page: 0 }, "owner");
  expect(await list.json()).toMatchObject({ users: [{ id: "student", aiMonth: month }] });
  expect(await state()).not.toHaveProperty("aiCosts");
  expect((await send(admin, { action: "detail", id: "owner" })).status).toBe(403);
  const reset = await change(resetRequest("turns"));
  expect(await reset.json()).toMatchObject({ aiCosts: expected });
});

it("isolates voice totals, prices clips at their original rate and counts sends in their own UTC month", async () => {
  const now = new Date();
  const month = now.toISOString().slice(0, 7);
  const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 1).toISOString().slice(0, 7);
  const empty = { clips: 0, seconds: 0, estimatedUsd: 0, messages: 0, characters: 0 };
  expect(await inspect()).toMatchObject({ voiceUsage: { month: empty, history: empty } });
  await env.DB.prepare(`INSERT INTO dictation_usage
    (id, user_id, audio_month, samples, micro_usd_per_minute, sent_month, sent_characters) VALUES
    ('a', 'student', ?1, 480000, 500, ?1, 100),
    ('b', 'student', ?1, 480000, 500, ?2, 20),
    ('c', 'student', ?2, 480000, 453, ?2, 10),
    ('d', 'student', ?2, 480000, 453, NULL, NULL),
    ('e', 'owner', ?2, 480000, 453, ?2, 4000)`).bind(previous, month).run();
  const expected = {
    month: { clips: 2, seconds: 60, estimatedUsd: 0.000453, messages: 2, characters: 30 },
    history: { clips: 4, seconds: 120, estimatedUsd: 0.000953, messages: 3, characters: 130 },
  };
  const detail = await send(admin, { action: "detail", id: "student" }, "owner");
  expect(detail.headers.get("cache-control")).toContain("no-store");
  expect(await detail.json()).toMatchObject({ voiceUsage: expected, aiCosts: { history: { usd: null } } });
  expect(await (await change(resetRequest("turns"))).json()).toMatchObject({ voiceUsage: expected });
  expect(await state()).not.toHaveProperty("voiceUsage");
  expect((await send(admin, { action: "detail", id: "student" }, "student")).status).toBe(403);
});

it("keeps cost data out of normal chat, settings, export and session responses, even for the owner", async () => {
  for (const who of ["student", "owner"]) {
    await addAiAttempt(who, who, new Date().toISOString(), 0.12345678);
    const headers = { [AUTHENTICATED_USER_HEADER]: encodeUserContext({ subject: who, email: who + "@example.org", name: who }) };
    const detail = await chatDetail(new Request(origin + "/api/ai/chats/" + who, { headers }),
      { params: Promise.resolve({ chatId: who }) });
    const words = await vocabulary(new Request(origin + "/api/phrases?export=words", { headers }));
    for (const response of [detail, words, await send(api, undefined, who), await send("/api/session", undefined, who)]) {
      expect(response.status).toBe(200);
      expect(await response.text()).not.toMatch(/0\.12345678|"(?:voiceUsage|estimatedUsd|aiCosts|aiMonth|cost|upstreamInferenceCost|usd)"/);
    }
    const result = await send(admin, { action: "detail", id: who }, "owner");
    expect(await result.json()).toMatchObject({ aiCosts: { history: { usd: 0.12345678 } } });
  }
  for (const who of ["student", "guest"]) {
    const response = await send(admin, { action: "detail", id: "student" }, who);
    expect(response.status).toBe(who === "student" ? 403 : 401);
    expect(await response.text()).not.toContain("0.12345678");
  }
});

it("distinguishes unreported AI cost, no attempts and a reported zero", async () => {
  expect(await inspect()).toMatchObject({ aiCosts: { history: { usd: null, attempts: 0, reported: 0 } } });
  const now = new Date().toISOString();
  await addAiAttempt("interrupted", "student", now, null, "expired");
  await addAiAttempt("negative", "student", now, -1);
  expect(await inspect()).toMatchObject({ aiCosts: { history: { usd: null, attempts: 2, reported: 0 } } });
  await addAiAttempt("zero", "student", now, 0);
  expect(await inspect()).toMatchObject({ aiCosts: { history: { usd: 0, attempts: 3, reported: 1 } } });
});

it("replays a lost reset response once, rejecting expired periods and reused IDs for a different metric", async () => {
  const reset = resetRequest("youglish");
  await play("before");
  const results = await Promise.all([change(reset), change(reset)]);
  expect(results.map(response => response.status)).toEqual([200, 200]);
  expect((await state()).usage.youglish.used).toBe(0);
  await play("after");
  expect((await change(reset)).status).toBe(200);
  expect((await change({ ...reset, period: reset.period - day })).status).toBe(409);
  expect((await change({ ...resetRequest("turns"), operationId: reset.operationId })).status).toBe(409);
  expect((await change({ action: "reset", metric: "youglish" })).status).toBe(400);
  expect((await state()).usage.youglish.used).toBe(1);
  expect((await inspect()).history).toHaveLength(1);
});

it("counts only live or completed AI slots, even if cleanup never runs after failure or cancellation", async () => {
  const pro = { ...bindings, BILLING_DEFAULT_PLAN: "pro" };
  await change({ action: "limit", metric: "turns", limit: 1 });
  const claim = () => reserve(pro, "student", "turns", 1, "pro");
  const attempts = await Promise.all([claim(), claim()]);
  expect(attempts.filter(result => result.ok)).toHaveLength(1);
  const initial = attempts.find(result => result.ok)!;
  await initial.release();
  const chat = await createAiChatRepository(env.DB).createChat("student");
  for (const outcome of ["cancel", "failure", "reset", "success"]) {
    const held = await claim();
    if (!held.ok || !held.slot) throw new Error("Missing slot");
    const repo = createAiChatRepository(env.DB, { replySlotId: held.slot.id });
    const turn = await repo.beginTurn("student", chat.id, {
      clientMessageId: outcome, content: "Try again", practiceContext: [],
    });
    const attempt = turn.attempt!;
    await held.slot.bind(attempt.id, attempt.leaseExpiresAt);
    expect((await state()).usage.turns.used).toBe(1);
    expect((await claim()).ok).toBe(false);
    const finish = () => repo.finishTurn("student", chat.id, outcome, {
      attemptId: attempt.id, content: "Answer", provider: "test", model: "test",
      terminal: { termination: "provider_finish", finishReason: "stop" },
    });
    if (outcome === "cancel") {
      await repo.cancelTurn("student", chat.id, outcome);
      expect((await finish()).attempt?.status).toBe("failed");
    } else if (outcome === "failure") {
      await repo.failTurn("student", chat.id, outcome, "internal_error", attempt.id);
    } else if (outcome === "reset") {
      const reset = resetRequest("turns");
      expect((await change(reset)).status).toBe(200);
      const newSlot = await claim();
      if (!newSlot.ok) throw new Error("Reset did not free the pending reply.");
      await finish();
      expect((await change(reset)).status).toBe(200);
      expect((await state()).usage.turns.used).toBe(1);
      await newSlot.release();
    } else {
      await finish();
      await finish();
      await held.release();
      await env.DB.prepare("DELETE FROM ai_chats WHERE id = ?").bind(chat.id).run();
    }
    expect((await state()).usage.turns.used).toBe(outcome === "success" ? 1 : 0);
  }
  expect((await claim()).ok).toBe(false);
  await change(resetRequest("turns"));
  const next = await claim();
  expect(next.ok).toBe(true);
  await initial.release();
  expect((await state()).usage.turns.used).toBe(1);
  expect((await summary(pro, "student", Date.now() + 61_000)).usage.turns.used).toBe(0);
});

it("falls back to metered shared translation on unreadable credentials only in observe mode or off", async () => {
  Object.assign(env, { BILLING_MODE: "observe", DEEPL_DEFAULT_API_KEY: "shared",
    INTEGRATIONS_ENCRYPTION_KEY: "A".repeat(43) });
  await storeIntegrationSecret("student", "deepl", "personal");
  Object.assign(env, { INTEGRATIONS_ENCRYPTION_KEY: "B".repeat(43) });
  const upstream = vi.fn(async () => Response.json({ translations: [{ text: "привет" }] }));
  vi.stubGlobal("fetch", upstream);
  const call = () => translate(personalRequest("/api/translate", { text: "hello" }));
  expect((await call()).status).toBe(200);
  expect((await state()).usage.characters.used).toBe(5);
  Object.assign(env, { BILLING_MODE: "enforce" });
  expect((await call()).status).toBe(503);
  expect(upstream).toHaveBeenCalledTimes(1);
});
