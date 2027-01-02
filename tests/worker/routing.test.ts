/// <reference types="@cloudflare/vitest-plugin/types" />

import { env } from "cloudflare:workers";
import { applyD1Migrations, createExecutionContext, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { appSessionCookie, issueAppSession } from "@/lib/app-session";
import { ensureUser } from "@/lib/auth";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";
import worker from "../../worker/index";

const origin = "http://localhost";
const bindings = { ...env, BILLING_UI: "on" as const, BILLING_ADMIN_ID: "owner", BILLING_MOCK: "local" };
let upstream: ResponseInit;
let cookie: string;

vi.mock("vinext/server/app-router-entry", () => ({
  default: { fetch: () => new Response("app", upstream) },
}));

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  const owner = { subject: "owner", email: "owner@example.test", name: "Owner" };
  await ensureUser(owner);
  const session = await issueAppSession(new Request(origin), owner, d1AppSessionStore(env.DB));
  cookie = appSessionCookie(session.token).split(";")[0];
});

beforeEach(() => {
  upstream = { headers: { "Cache-Control": "public, max-age=0", ETag: '"v1"' } };
});

function send(path: string, init?: RequestInit, config = bindings) {
  return worker.fetch(new Request(origin + path, init), config, createExecutionContext());
}

it("revalidates public HTML and caches only the designated asset classes", async () => {
  const documents = ["/", "/library", "/chat", "/practice", "/beta", "/beta/", "/trainer.html"];
  const cases: [string[], string][] = [
    [documents, "private, no-cache, must-revalidate"],
    [["/_next/static/chunk.js"], "public, max-age=31536000, immutable"],
    [["/llms.txt", "/sitemap.xml", "/robots.txt"], "public, max-age=300, stale-while-revalidate=86400"],
    [["/favicon.svg", "/youglish-player.js"], "public, max-age=86400, stale-while-revalidate=604800"],
    [["/selection-toolbar.js", "/api/catalog"], "public, max-age=0"],
  ];
  for (const [paths, expected] of cases) {
    for (const path of paths) {
      const response = await send(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("Cache-Control"), path).toBe(expected);
      expect(response.headers.get("ETag"), path).toBe('"v1"');
      expect(await response.text(), path).toBe("app");
    }
  }
});

it("preserves upstream privacy, error and cookie response policies", async () => {
  for (const policy of ["PRIVATE, max-age=300", "max-age=20, No-Store"]) {
    upstream = { headers: { "Cache-Control": policy } };
    expect((await send("/_next/static/bundle.js")).headers.get("Cache-Control")).toBe(policy);
  }
  upstream = { status: 404 };
  const missing = await send("/favicon.svg");
  expect(missing.status).toBe(404);
  expect(missing.headers.has("Cache-Control")).toBe(false);
  upstream = { headers: { "Set-Cookie": "example=1" } };
  const withCookie = await send("/library");
  expect(withCookie.headers.get("Set-Cookie")).toBe("example=1");
  expect(withCookie.headers.has("Cache-Control")).toBe(false);
});

it("routes redirects and optional sessions before public documents", async () => {
  expect((await send("/integrations/")).headers.get("Location")).toBe(origin + "/settings");
  const session = await send("/api/session", { method: "HEAD" });
  expect(session.status).toBe(200);
  expect(session.headers.get("Cache-Control")).toContain("no-store");
  expect(await session.text()).toBe("");
  const instructions = await send("/delete-account/");
  expect(instructions.headers.get("Cache-Control")).toBe("private, no-store");
  expect(instructions.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
});

it("keeps plan and owner pages private including component requests", async () => {
  for (const path of ["/plans", "/plans/", "/plans.rsc", "/admin", "/admin/", "/admin.rsc"]) {
    expect((await send(path)).status, path).toBe(401);
    const response = await send(path, { headers: { cookie } });
    expect(response.status, path).toBe(200);
    expect(response.headers.get("Cache-Control"), path).toBe("private, no-store");
    expect(response.headers.get("X-Frame-Options"), path).toBe("DENY");
    expect(response.headers.get("X-Robots-Tag"), path).toBe("noindex");
  }
});

it("applies the same HTTP validation before dispatching either Owner API", async () => {
  for (const path of ["/api/admin/subscriptions", "/api/admin/badges"]) {
    const headers = { cookie, origin, "Content-Type": "application/json; charset=utf-8" };
    expect((await send(path)).status, path).toBe(401);
    const denied = await send(path, { headers }, { ...bindings, BILLING_ADMIN_ID: "another" });
    expect(denied.status, path).toBe(403);
    expect(await denied.json()).toEqual({ error: "Owner access required." });
    expect((await send(path, { headers })).status, path).toBe(405);
    const post = (body: string, extra: Record<string, string> = {}) => send(path, { method: "POST", headers: { ...headers, ...extra }, body });
    expect((await post("{}", { "Content-Type": "text/plain" })).status, path).toBe(403);
    expect((await post("{}", { origin: "https://other.invalid" })).status, path).toBe(403);
    expect((await post("[]")).status, path).toBe(400);
    const oversized = await post(JSON.stringify({ value: "🙂".repeat(1024) }));
    expect(oversized.status, path).toBe(413);
    expect(oversized.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await oversized.json()).toEqual({ error: "Invalid request." });
  }
});

it("keeps English available but rejects delayed course requests on rollback", async () => {
  const headers = { cookie, origin };
  for (const path of ["/api/catalog?study=de", "/api/phrases?study=de", "/mcp?study=de",
    "/api/videos?study=en&study=de", "/api/progress?study=de"]) {
    const response = await send(path, { headers, method: path.startsWith("/api/catalog") ? "GET" : "POST" });
    expect(response.status, path).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ code: "STUDY_UNAVAILABLE" });
  }
  for (const path of ["/api/phrases", "/api/phrases?study=en"]) {
    expect(await (await send(path, { headers })).text()).toBe("app");
  }
});
