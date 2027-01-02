/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { APP_SESSION_COOKIE, hashAppSessionToken, issueAppSession, resolveAppSession, revokeAppSession } from "@/lib/app-session";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";
import { guestLoginRedirect } from "@/lib/guest-access";
import { mobileLogin } from "../../worker/mobile-login";

const origin = "https://unmumble.online";
const verifier = "v".repeat(43);
const store = d1AppSessionStore(env.DB);
const user = { subject: "mobile-test", email: "alice@example.org", name: "Alice" };
const withToken = (token: string) => APP_SESSION_COOKIE + "=" + token;
const login = (req: Request) => mobileLogin(req, env.DB);

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await env.DB.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, ?, ?, '', '')")
    .bind(user.subject, user.email, user.name).run();
});

it("keeps the active course through the browser and account picker for native sign-in", async () => {
  const path = origin + "/mobile/connect?challenge=" + "a".repeat(43) + "&state=" + "b".repeat(43);
  const redirect = await login(new Request(path + "&study=de"));
  const signIn = new URL(redirect.headers.get("Location")!);
  expect(signIn.searchParams.get("study")).toBe("de");
  const approval = guestLoginRedirect(new Request(signIn));
  expect(approval.searchParams.get("study")).toBe("de");
  const browser = await issueAppSession(new Request(origin), user, store);
  const switched = await mobileLogin(new Request(approval, {
    method: "POST", headers: { Origin: origin, Cookie: withToken(browser.token) },
    body: new URLSearchParams({ account: user.subject, intent: "switch" }),
  }), env.DB, true);
  expect(new URL(switched.headers.get("Location")!).searchParams.get("study")).toBe("de");
  for (const suffix of ["", "&study=en", "&study=fr", "&study=de&study=en"]) {
    const fallback = await login(new Request(path + suffix));
    expect(fallback.headers.get("Location")).not.toContain("study");
  }
});

async function authorize() {
  const challenge = await hashAppSessionToken(verifier);
  const state = "s".repeat(43);
  const url = origin + "/mobile/connect?challenge=" + challenge + "&state=" + state;
  const redirect = await login(new Request(url));
  const returned = guestLoginRedirect(new Request(redirect.headers.get("Location")!));
  expect(returned.pathname).toBe("/mobile/connect");
  expect(returned.searchParams.get("challenge")).toBe(challenge);
  const browser = await issueAppSession(new Request(origin), user, store);
  const Cookie = withToken(browser.token);
  const page = await login(new Request(url, { headers: { Cookie } }));
  // Browsers send Origin: null on form submissions under no-referrer.
  expect(page.headers.get("Referrer-Policy")).toBe("same-origin");
  expect(await page.text()).toContain(user.email);
  const post = (Origin: string) => login(new Request(url, {
    method: "POST", headers: { Origin, Cookie },
    body: new URLSearchParams({ account: user.subject, intent: "approve" }),
  }));
  expect((await post("https://elsewhere.test")).status).toBe(403);
  expect((await post("null")).status).toBe(403);
  const response = await post(origin);
  expect(response.status).toBe(303);
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  const callback = new URL(response.headers.get("Location")!);
  expect(callback.protocol).toBe("online.unmumble.app:");
  expect(callback.searchParams.get("state")).toBe(state);
  expect(callback.href).not.toContain(browser.token);
  return { code: callback.searchParams.get("code"), browser };
}

function exchange(code: string | null, proof = verifier) {
  return login(new Request(origin + "/api/mobile/exchange", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, verifier: proof }),
  }));
}

it("binds browser approval to one verifier, consumes once and keeps browser login separate", async () => {
  const { code, browser } = await authorize();
  expect((await exchange(code, "x".repeat(43))).status).toBe(401);
  const responses = await Promise.all([exchange(code), exchange(code)]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 401]);
  const { token } = await responses.find(r => r.ok)!.json<{ token: string }>();
  const device = new Request(origin, { headers: { Cookie: withToken(token) } });
  expect(await resolveAppSession(device, store)).toEqual(user);
  await revokeAppSession(device, store);
  expect(await resolveAppSession(device, store)).toBeNull();
  expect(await resolveAppSession(new Request(origin, { headers: { Cookie: withToken(browser.token) } }), store)).toEqual(user);
});

it("offers an explicit Google account switch and rechecks the approved profile after sign-in", async () => {
  const challenge = await hashAppSessionToken(verifier);
  const state = "a".repeat(43);
  const path = "/mobile/connect?challenge=" + challenge + "&state=" + state;
  const url = origin + path + "&returnTo=https://wrong.example&switched=1";
  const session = await issueAppSession(new Request(origin), user, store);
  const Cookie = withToken(session.token);
  const screen = await login(new Request(url, { headers: { Cookie, "Accept-Language": "ru-RU,ru" } }));
  const body = await screen.text();
  expect(body).toContain("Выбрать другой аккаунт Google");
  expect(body).toContain("unmumble-logo-dark.svg");
  expect(body).not.toContain(session.token);
  const submit = (intent: string, account: string, Origin = origin) => login(new Request(url, {
    method: "POST", headers: { Origin, Cookie }, body: new URLSearchParams({ intent, account }),
  }));
  expect((await submit("switch", user.subject, "https://wrong.example")).status).toBe(403);
  expect((await submit("approve", "someone-else")).headers.get("Location")).toBe(url);
  expect((await submit("unknown", user.subject)).status).toBe(400);
  const logout = new URL((await submit("switch", user.subject)).headers.get("Location")!);
  expect(logout.origin + logout.pathname).toBe(origin + "/cdn-cgi/access/logout");
  const signIn = new URL(logout.searchParams.get("returnTo")!);
  expect(signIn.origin + signIn.pathname).toBe(origin + "/sign-in");
  expect(guestLoginRedirect(new Request(signIn)).href).toBe(origin + path + "&switched=1&signedIn=1");
  expect(logout.href).not.toContain("wrong.example");
  expect(logout.href).not.toContain(session.token);
  expect(await env.DB.prepare("SELECT * FROM mobile_login_codes").first()).toBeNull();

  // Simulate /sign-in after Access has verified a second Google identity.
  const second = { subject: "second-test", email: "second@example.org", name: "Second" };
  await env.DB.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, ?, ?, '', '')")
    .bind(second.subject, second.email, second.name).run();
  const rotated = await issueAppSession(new Request(signIn, { headers: { Cookie } }), second, store);
  const next = guestLoginRedirect(new Request(signIn));
  const current = withToken(rotated.token);
  const approval = await login(new Request(next, { headers: { Cookie: current } }));
  const text = await approval.text();
  expect(text).toContain(second.email);
  expect(text).not.toContain(user.email);
  const confirm = (account: string) => login(new Request(next, {
    method: "POST", headers: { Cookie: current, Origin: origin },
    body: new URLSearchParams({ intent: "approve", account }),
  }));
  expect((await confirm(user.subject)).headers.get("Location")).toBe(next.href);
  const approved = new URL((await confirm(second.subject)).headers.get("Location")!);
  expect(approved.searchParams.get("state")).toBe(state);
  const native = await exchange(approved.searchParams.get("code")!);
  const { token } = await native.json<{ token: string }>();
  const phone = new Request(origin, { headers: { Cookie: withToken(token) } });
  expect(await resolveAppSession(phone, store)).toEqual(second);
});

it("rejects expired codes and codes whose approving session was revoked", async () => {
  const expired = await authorize();
  await env.DB.prepare("UPDATE mobile_login_codes SET expires_at = ''").run();
  expect((await exchange(expired.code)).status).toBe(401);
  const { code, browser } = await authorize();
  await revokeAppSession(new Request(origin, { headers: { Cookie: withToken(browser.token) } }), store);
  expect((await exchange(code)).status).toBe(401);
});
