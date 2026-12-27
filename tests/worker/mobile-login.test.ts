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
  const post = (Origin: string) => login(new Request(url, { method: "POST", headers: { Origin, Cookie } }));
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

it("rejects expired codes and codes whose approving session was revoked", async () => {
  const expired = await authorize();
  await env.DB.prepare("UPDATE mobile_login_codes SET expires_at = ''").run();
  expect((await exchange(expired.code)).status).toBe(401);
  const { code, browser } = await authorize();
  await revokeAppSession(new Request(origin, { headers: { Cookie: withToken(browser.token) } }), store);
  expect((await exchange(code)).status).toBe(401);
});
