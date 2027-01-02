/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, createExecutionContext, type D1Migration } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { APP_SESSION_COOKIE, appSessionCookie, hashAppSessionToken, issueAppSession } from "@/lib/app-session";
import { ensureUser } from "@/lib/auth";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";
import { resolveGoogleAccount } from "@/lib/google-account";
import worker from "../../worker/index";

vi.mock("vinext/server/app-router-entry", () => ({ default: { fetch: () => new Response("app") } }));

const origin = "https://unmumble.online";
const accessDomain = "test-team.cloudflareaccess.com";
const primary = {
  ...env, ACCESS_TEAM_DOMAIN: accessDomain, ACCESS_AUD: "old-app",
  GOOGLE_AUTH_ORIGIN: origin, GOOGLE_AUTH_MODE: "primary",
  GOOGLE_CLIENT_ID: "test.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "test-client-secret",
} as unknown as Env & { GOOGLE_CLIENT_ID: string; GOOGLE_AUTH_MODE?: string; GOOGLE_AUTH_ORIGIN: string; GOOGLE_CLIENT_SECRET: string };
const pilot = { ...primary, GOOGLE_AUTH_MODE: undefined };
const email = "learner@example.test";
const account = { subject: "existing", name: "Original", email };
const other = { subject: "other", name: "Other", email: "other@example.test" };
const profile = { sub: "123", email, name: "Learner" };
const { DB: db } = env;
const callback = "/auth/google/callback";
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let params: URLSearchParams;
let claims: Record<string, unknown>;
let accessProfile: { user_uuid: string; email: string; idp: { type: string } };
let exchange: ReturnType<typeof vi.fn<(request: Request) => Promise<Response>>>;
const exchanges = new Set<string>();

function send(path: string, init?: RequestInit, bindings: Env = primary) {
  return worker.fetch(new Request(new URL(path, origin), init), bindings, createExecutionContext());
}

function cookie(response: Response, prefix = "__Host-unmumble_google") {
  return response.headers.getSetCookie().find(c => c.startsWith(prefix + "="))!.split(";")[0];
}

async function start(path = "/sign-in", bindings: Env = primary) {
  const response = await send(path, undefined, bindings);
  expect(response.status).toBe(303);
  const target = new URL(response.headers.get("Location")!);
  expect(target.origin + target.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  params = target.searchParams;
  return response;
}

function finish(flow: Response, browser = "", code = "one", language = "ru") {
  const headers = { Cookie: [browser, cookie(flow)].filter(Boolean).join("; "), "Accept-Language": language };
  return send(callback + "?state=" + params.get("state") + "&code=" + code, { headers });
}

async function session(requestCookie: string) {
  const response = await send("/api/session", { headers: { Cookie: requestCookie } });
  return (await response.json<{ user: { id: string; email: string } | null }>()).user;
}

async function previous(user = account) {
  await ensureUser(user);
  const issued = await issueAppSession(new Request(origin), user, d1AppSessionStore(db));
  return appSessionCookie(issued.token).split(";")[0];
}

async function assertion(user = account, audience = "old-app") {
  return new SignJWT({ email: user.email, given_name: user.name }).setSubject(user.subject)
    .setProtectedHeader({ alg: "RS256", kid: "access" }).setAudience(audience)
    .setIssuer("https://" + accessDomain).setExpirationTime("5m").sign(keys.privateKey);
}

beforeAll(async () => {
  keys = await generateKeyPair("RS256");
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await db.prepare("DELETE FROM users").run();
  const key = await exportJWK(keys.publicKey);
  exchanges.clear();
  claims = {};
  accessProfile = { user_uuid: account.subject, email, idp: { type: "google" } };
  exchange = vi.fn(async (request: Request) => {
    const body = await request.clone().formData();
    const code = String(body.get("code"));
    if (exchanges.has(code)) return Response.json({}, { status: 400 });
    exchanges.add(code);
    const token = await new SignJWT({
      ...profile, email_verified: true, given_name: "Learn", nonce: params.get("nonce"),
      aud: primary.GOOGLE_CLIENT_ID, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 3600, ...claims,
    }).setProtectedHeader({ alg: "RS256", kid: "google" }).setIssuedAt().sign(keys.privateKey);
    return Response.json({ id_token: token });
  });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [{ ...key, kid: "google" }] });
    if (request.url === "https://" + accessDomain + "/cdn-cgi/access/certs") return Response.json({ keys: [{ ...key, kid: "access" }] });
    if (request.url === "https://" + accessDomain + "/cdn-cgi/access/get-identity") return Response.json(accessProfile);
    if (request.url === "https://oauth2.googleapis.com/token") return exchange(request);
    throw new Error("Unexpected request");
  });
});
afterEach(() => vi.unstubAllGlobals());

it("gates the pilot on exact HTTPS origin while keeping Access login available", async () => {
  expect((await send("/login", undefined, pilot)).status).toBe(401);
  expect((await send("/auth/google/start", undefined, env)).status).toBe(404);
  expect((await send("https://other.example/auth/google/start")).status).toBe(404);
  expect((await send("http://unmumble.online/auth/google/start")).status).toBe(404);
  expect((await send("/auth/google/start", { method: "POST" })).status).toBe(405);
  const stage = "https://version-abc.example.workers.dev";
  const config = { ...pilot, GOOGLE_AUTH_ORIGIN: stage };
  await start(stage + "/auth/google/start", config);
  expect(params.get("redirect_uri")).toBe(stage + callback);
  expect((await send("/auth/google/start", undefined, config)).status).toBe(404);
  const old = await send("/login", { headers: { "Cf-Access-Jwt-Assertion": await assertion() } }, pilot);
  expect((await session(cookie(old, APP_SESSION_COOKIE)))?.id).toBe(account.subject);
});

it("uses OAuth code + S256, validates the Google identity, keeps credentials server-side and rotates sessions", async () => {
  const flow = await start("/sign-in?returnTo=" + encodeURIComponent("/oauth/authorize?state=mcp-test"));
  expect(params.get("response_type")).toBe("code");
  expect(params.get("scope")).toBe("openid email profile");
  expect(params.get("redirect_uri")).toBe(origin + callback);
  expect(params.get("prompt")).toBe("select_account");
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(params.get("nonce")).not.toBe(params.get("state"));
  expect(params.toString()).not.toContain("mcp-test");
  expect(params.toString()).not.toContain(primary.GOOGLE_CLIENT_SECRET);
  expect(flow.headers.get("Set-Cookie")).toContain("Path=/; HttpOnly; Secure; SameSite=Lax");
  const result = await finish(flow);
  expect(result.status).toBe(303);
  expect(result.headers.get("Location")).toBe(origin + "/oauth/authorize?state=mcp-test&signedIn=1");
  expect(result.headers.get("Cache-Control")).toContain("no-store");
  expect(result.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(cookie(result)).toBe("__Host-unmumble_google=");
  const request = exchange.mock.calls[0][0] as Request;
  expect(request.method).toBe("POST");
  expect(request.redirect).toBe("manual");
  const body = await request.clone().formData();
  expect(body.get("client_secret")).toBe(primary.GOOGLE_CLIENT_SECRET);
  expect(body.get("redirect_uri")).toBe(origin + callback);
  expect(await hashAppSessionToken(String(body.get("code_verifier")))).toBe(params.get("code_challenge"));
  const browser = cookie(result, APP_SESSION_COOKIE);
  const user = await session(browser);
  expect(user?.id).toMatch(/^google:/);
  expect(user).not.toHaveProperty("google_sub");
  expect((await finish(flow)).status).toBe(401);
  claims = { email: "renamed@example.test" };
  const again = await finish(await start("/login?returnTo=//invalid.example"), browser, "two");
  expect(again.headers.get("Location")).toBe(origin + "/library?signedIn=1");
  expect(await session(browser)).toBeNull();
  expect(await session(cookie(again, APP_SESSION_COOKIE))).toMatchObject({ id: user!.id, email: claims.email });
});

it("uses the course only when suggesting a new user's native language and preserves the mobile return path", async () => {
  const next = "/mobile/connect?challenge=" + "a".repeat(43) + "&state=" + "b".repeat(43) + "&study=de";
  const flow = await start("/sign-in?study=de&returnTo=" + encodeURIComponent(next));
  expect(params.toString()).not.toContain("study");
  const result = await finish(flow, "", "one", "en-US,en;q=0.9,de;q=0.8");
  expect(result.headers.get("Location")).toBe(origin + next + "&signedIn=1");
  const native = () => db.prepare("SELECT native_language FROM users WHERE email = ?").bind(email).first("native_language");
  expect(await native()).toBe("en-US");
  const again = await finish(await start("/sign-in"), cookie(result, APP_SESSION_COOKIE), "two", "uk");
  expect(again.status).toBe(303);
  expect(await native()).toBe("en-US");
});

it("keeps a valid course hint on the legacy login redirect without changing the destination", async () => {
  const redirect = await send("/sign-in?study=de&returnTo=%2Flibrary", undefined, pilot);
  const login = new URL(redirect.headers.get("Location")!);
  expect(login.pathname).toBe("/login");
  expect(login.searchParams.get("study")).toBe("de");
  const result = await send(login.href, { headers: {
    "Cf-Access-Jwt-Assertion": await assertion(), "Accept-Language": "de-DE,en;q=0.9",
  } }, pilot);
  expect(result.headers.get("Location")).toBe(origin + "/library?signedIn=1");
  expect(await db.prepare("SELECT native_language FROM users WHERE id = ?").bind(account.subject)
    .first("native_language")).toBe("en-US");
});

it("returns to the same Library draft after Google sign-in without forwarding the reference to Google", async () => {
  const id = crypto.randomUUID();
  const next = "/practice?save=" + id;
  const flow = await start("/sign-in?returnTo=" + encodeURIComponent(next));
  expect(params.toString()).not.toContain(id);
  expect((await finish(flow)).headers.get("Location")).toBe(origin + next + "&signedIn=1");
});

it("rejects mismatched, missing or tampered flow state and cancellation before contacting Google", async () => {
  const flow = await start();
  const valid = cookie(flow);
  const headers = { Cookie: valid };
  const state = params.get("state");
  for (const search of ["?code=one", "?state=stale&code=one", "?state=" + state + "&error=access_denied",
    "?state=" + state + "&state=two&code=one", "?state=" + state + "&code=one&code=two"]) {
    expect((await send(callback + search, { headers })).status).toBe(400);
  }
  for (const value of ["", valid + "invalid"]) {
    expect((await send(callback + "?state=" + state + "&code=one", { headers: { Cookie: value } })).status).toBe(400);
  }
  expect(exchange).not.toHaveBeenCalled();
});

it("refuses untrusted ID claims and never stores a user for a failed sign-in", async () => {
  for (const change of [{ nonce: "different" }, { aud: "other" }, { azp: "other" }, { iss: "https://other.example" },
    { exp: 1 }, { email_verified: false }, { email_verified: "true" }, { email: "" }, { sub: "" }]) {
    claims = change;
    const result = await finish(await start(), "", crypto.randomUUID());
    expect(result.status).toBe(401);
    expect(result.headers.get("Set-Cookie")).not.toContain(APP_SESSION_COOKIE);
  }
  expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(0);
});

it("keeps the existing id, progress and other active devices when linking a signed-in learner", async () => {
  const original = await previous();
  const device = await previous();
  await db.prepare("UPDATE users SET preferred_name = 'Sunny' WHERE id = ?").bind(account.subject).run();
  claims = { email: email.toUpperCase() };
  const result = await finish(await start("/auth/google/start", pilot), original);
  expect((await session(cookie(result, APP_SESSION_COOKIE)))?.id).toBe(account.subject);
  expect(await session(original)).toBeNull();
  expect((await session(device))?.id).toBe(account.subject);
  const row = await db.prepare("SELECT google_sub,preferred_name FROM users WHERE id = ?").bind(account.subject).first();
  expect(row).toEqual({ google_sub: profile.sub, preferred_name: "Sunny" });
  const unrelated = await send("/login", { headers: { "Cf-Access-Jwt-Assertion": await assertion(other) } }, pilot);
  expect(unrelated.status).toBe(303);
  const linked = await send("/login", { headers: { "Cf-Access-Jwt-Assertion": await assertion() } }, pilot);
  expect(linked.headers.get("Location")).toBe(origin + "/auth/google/start");
  expect(linked.headers.has("Set-Cookie")).toBe(false);
  claims = { sub: "other" };
  expect((await finish(await start(), device, "two")).status).toBe(409);
  expect((await session(device))?.id).toBe(account.subject);
});

it("requires proof of the old profile even when Google verifies the email, and consumes that proof once", async () => {
  await ensureUser(account);
  const different = await previous(other);
  const result = await finish(await start(), different);
  expect(result.status).toBe(200);
  const html = await result.text();
  expect(html).toContain("Подтвердить профиль");
  expect(html).toContain('href="/login?google_legacy=1"');
  const confirm = (token: string) => send("/login?google_legacy=1", {
    headers: { "Cf-Access-Jwt-Assertion": token, Cookie: cookie(result) },
  });
  const legacyHeaders = { Cookie: cookie(result), "Cf-Access-Jwt-Assertion": await assertion() };
  expect((await send("/login?google_legacy=0", { headers: legacyHeaders })).status).toBe(400);
  expect((await send("/login?google_legacy=1&google_legacy=1", { headers: legacyHeaders })).status).toBe(400);
  expect((await send("/login?google_legacy=1", { headers: {
    ...legacyHeaders, Cookie: cookie(await start()),
  } })).status).toBe(400);
  expect((await confirm("")).status).toBe(401);
  expect((await confirm(await assertion(other))).status).toBe(409);
  expect((await confirm(await assertion({ ...other, email }))).status).toBe(409);
  expect(await db.prepare("SELECT google_sub FROM users WHERE id=?").bind(account.subject).first("google_sub")).toBeNull();
  const done = await confirm(await assertion());
  expect(done.status).toBe(303);
  expect((await session(cookie(done, APP_SESSION_COOKIE)))?.id).toBe(account.subject);
  expect((await confirm(await assertion())).status).toBe(409);
  expect((await send("/login?google_legacy=1")).status).toBe(400);
});

it("prevents email merges, ambiguous matches and concurrent duplicate registrations", async () => {
  const request = new Request(origin);
  const attempts = await Promise.all([profile, { ...profile, sub: "other" }].map(p => resolveGoogleAccount(db, request, p, "en")));
  expect(attempts.filter(result => "user" in result)).toHaveLength(1);
  expect(await ensureUser(account)).toBeNull();
  expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(1);
  await db.prepare("DELETE FROM users").run();
  const old = await previous();
  await ensureUser({ ...other, email });
  expect((await finish(await start(), old)).status).toBe(409);
  expect(await db.prepare("SELECT count(*) AS n FROM users WHERE google_sub IS NOT NULL").first("n")).toBe(0);
});

it("switches the mobile browser through Google directly without a team-wide Access logout", async () => {
  const browser = await previous();
  const path = "/mobile/connect?challenge=" + "a".repeat(43) + "&state=" + "b".repeat(43);
  const page = await send(path, { headers: { Cookie: browser } });
  expect(await page.text()).not.toContain("Cloudflare Access");
  const change = await send(path, { method: "POST", headers: { Cookie: browser, Origin: origin },
    body: new URLSearchParams({ account: account.subject, intent: "switch" }) });
  const location = new URL(change.headers.get("Location")!);
  expect(location.pathname).toBe("/sign-in");
  const result = await finish(await start(location.href), browser);
  expect(result.headers.get("Location")).toBe(origin + path + "&switched=1&signedIn=1");
});

it("limits read-only Access compatibility to linked original profiles on protected branch previews", async () => {
  const audience = "85d7b3fcc999788239cf6f922a2bcf6b63be99dd2e05df2af5e66e7645bea1a4";
  const config = { ...pilot, GOOGLE_AUTH_ORIGIN: undefined, ACCESS_AUD: audience } as Env;
  const branch = "https://feature-another-unmumble-preview.koreybadenis.workers.dev";
  const stage = "https://unmumble-preview.koreybadenis.workers.dev";
  const signIn = async (target: string, user = account, aud = audience, bindings = config) =>
    send(target + "/login", { headers: { "Cf-Access-Jwt-Assertion": await assertion(user, aud) } }, bindings);

  const prior = await previous();
  const linked = await finish(await start(), prior);
  expect(linked.status).toBe(303);
  const rows = () => db.prepare("SELECT * FROM users ORDER BY id").all();
  const before = (await rows()).results;
  expect(before[0].google_sub).toBe(profile.sub);
  const response = await signIn(branch, { ...account, name: "Changed in Access" });
  expect(response.status).toBe(303);
  const current = await send(branch + "/api/session", { headers: { Cookie: cookie(response, APP_SESSION_COOKIE) } }, config);
  expect(await current.json()).toMatchObject({ user: { id: account.subject, name: account.name } });

  for (const target of [origin, stage, "http://" + branch.slice(8), branch + ".other.test", "https://unknown.workers.dev"]) {
    expect((await signIn(target)).status, target).toBe(401);
  }
  expect((await signIn(branch, account, "wrong-app")).status).toBe(401);
  expect((await signIn(branch, account, "old-app", pilot)).status).toBe(401);
  for (const user of [{ ...other, email }, { ...account, email: other.email }]) {
    accessProfile = { user_uuid: user.subject, email: user.email, idp: { type: "google" } };
    expect((await signIn(branch, user)).status).toBe(401);
  }
  for (const change of [{ idp: { type: "onetimepin" } }, { user_uuid: "different" }, { email: "wrong@example.test" }]) {
    accessProfile = { user_uuid: account.subject, email, idp: { type: "google" }, ...change };
    expect((await signIn(branch)).status).toBe(401);
  }
  expect((await rows()).results).toEqual(before);

  const unlinked = await signIn(branch, other);
  expect(unlinked.status).toBe(303);
  expect((await session(cookie(unlinked, APP_SESSION_COOKIE)))?.id).toBe(other.subject);
  claims = { sub: "new", email: "fresh@example.test" };
  const created = await finish(await start(), "", "new");
  const user = (await session(cookie(created, APP_SESSION_COOKIE)))!;
  accessProfile = { user_uuid: user.id, email: user.email, idp: { type: "google" } };
  expect((await signIn(branch, { ...account, subject: user.id, email: user.email })).status).toBe(401);
});

it("routes public sign-in through the existing protected endpoint until primary, preserving mobile and MCP state", async () => {
  const target = "/mobile/connect?challenge=alpha&state=beta";
  for (const bindings of [env, pilot]) {
    const response = await send("/sign-in?google_legacy=1&returnTo=" + encodeURIComponent(target), undefined, bindings);
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(origin + "/login?returnTo=" + encodeURIComponent(target));
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.has("Set-Cookie")).toBe(false);
  }
  expect((await send("/sign-in", { method: "POST" }, pilot)).status).toBe(405);
  const old = await start("/login?returnTo=%2Fprogress");
  expect((await finish(old)).headers.get("Location")).toBe(origin + "/progress?signedIn=1");
  const authorize = "/oauth/authorize?state=mcp";
  const current = await start("/sign-in?returnTo=" + encodeURIComponent(authorize));
  expect((await finish(current, "", "second")).headers.get("Location")).toBe(origin + authorize + "&signedIn=1");
});

it("allows only a confirmed Google flow to use the protected Access proof during the pilot", async () => {
  await ensureUser(account);
  const flow = await start("/auth/google/start?returnTo=%2Fsettings", pilot);
  const pending = await finish(flow);
  const headers = { Cookie: cookie(pending), "Cf-Access-Jwt-Assertion": await assertion() };
  const confirmation = await send("/login?google_legacy=1&returnTo=%2Flibrary", { headers }, pilot);
  expect(confirmation.headers.get("Location")).toBe(origin + "/settings?signedIn=1");
  expect((await session(cookie(confirmation, APP_SESSION_COOKIE)))?.id).toBe(account.subject);
});

it("rechecks the guest course hint at Google callback after a rollout change", async () => {
  const flow = await start("/sign-in?study=de");
  const result = await send(callback + "?state=" + params.get("state") + "&code=one", {
    headers: { Cookie: cookie(flow), "Accept-Language": "en-US,de;q=0.8" },
  }, { ...primary, STUDY_DE: "off" } as Env);
  expect(result.status).toBe(303);
  expect(await db.prepare("SELECT native_language FROM users WHERE email = ?").bind(email)
    .first("native_language")).toBe("de");
});
