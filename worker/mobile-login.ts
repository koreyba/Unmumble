import { studyFromQuery } from "@/lib/learning-language";
import { mobileApproval } from "./mobile-approval";
import { appSessionTokenFromRequest, hashAppSessionToken, issueAppSession, resolveAppSession } from "@/lib/app-session";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";

const isToken = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
};

function invalid(status = 400) {
  return Response.json({ error: "Start sign-in again from Unmumble." }, { status, headers });
}

// The system browser keeps its own session. The app receives only a short-lived
// authorization code, bound to the initiating device's S256 verifier.
export async function mobileLogin(request: Request, db: D1Database, directGoogle = false) {
  const url = new URL(request.url);
  const sessions = d1AppSessionStore(db);
  if (url.pathname === "/api/mobile/exchange") return exchange(request, db);

  const challenge = url.searchParams.get("challenge");
  const state = url.searchParams.get("state");
  if (!isToken(challenge) || !isToken(state)) return invalid();
  const user = await resolveAppSession(request, sessions);

  const signIn = (switched: boolean) => {
    const login = new URL("/sign-in", url);
    const back = new URLSearchParams({ challenge, state });
    const study = studyFromQuery(url.searchParams);
    if (study && study !== "en") {
      login.searchParams.set("study", study);
      // Keep the hint when the learner chooses another account on the approval screen.
      back.set("study", study);
    }
    if (switched) back.set("switched", "1");
    login.searchParams.set("returnTo", "/mobile/connect?" + back);
    return login;
  };
  const redirect = (to: URL) => new Response(null, { status: 303, headers: { ...headers, Location: to.href } });
  if (request.method === "GET") {
    if (!user) return redirect(signIn(false));
    const page = mobileApproval(user, request.headers.get("Accept-Language") || "", url.searchParams.get("switched") === "1", directGoogle);
    return new Response(page, {
      headers: { ...headers, "Referrer-Policy": "same-origin", "Content-Type": "text/html; charset=utf-8" },
    });
  }
  if (!user || request.method !== "POST" || request.headers.get("Origin") !== url.origin) return invalid(403);
  if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")
      || Number(request.headers.get("Content-Length")) > 2048) return invalid();
  const form = await request.formData();
  // Another tab may have changed profiles since this approval screen was drawn.
  if (form.get("account") !== user.subject) return redirect(url);
  if (form.get("intent") === "switch") {
    // The direct flow always offers Google’s account chooser.
    if (directGoogle) return redirect(signIn(true));
    const logout = new URL("/cdn-cgi/access/logout", url);
    logout.searchParams.set("returnTo", signIn(true).href);
    return redirect(logout);
  }
  if (form.get("intent") !== "approve") return invalid();
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const code = btoa(String.fromCodePoint(...bytes)).replaceAll("+", "-").replaceAll("/", "_").slice(0, 43);
  await db.batch([
    db.prepare("DELETE FROM mobile_login_codes WHERE expires_at <= ?").bind(new Date().toISOString()),
    db.prepare("INSERT INTO mobile_login_codes (code_hash, challenge, session_hash, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await hashAppSessionToken(code), challenge, await hashAppSessionToken(appSessionTokenFromRequest(request)),
        new Date(Date.now() + 120_000).toISOString()),
  ]);
  const scheme = callbackScheme(url.hostname);
  return new Response(null, { status: 303, headers: { ...headers, Location: scheme + "://login?code=" + code + "&state=" + state } });
}

function callbackScheme(host: string) {
  if (host === "unmumble.online") return "online.unmumble.app";
  if (host === "localhost" || host === "127.0.0.1") return "online.unmumble.app.local";
  return "online.unmumble.app.stage";
}

async function exchange(request: Request, db: D1Database) {
  const sessions = d1AppSessionStore(db);
  if (request.method !== "POST" || !request.headers.get("Content-Type")?.startsWith("application/json")
    || request.headers.has("Cookie") || request.headers.has("Origin")) return invalid(403);
  const input = await request.json<{ code?: unknown; verifier?: unknown }>().catch(() => null);
  if (!isToken(input?.code) || !isToken(input?.verifier)) return invalid();
  const row = await db.prepare(`DELETE FROM mobile_login_codes
    WHERE code_hash = ? AND challenge = ? AND expires_at > ? RETURNING session_hash`)
    .bind(await hashAppSessionToken(input.code), await hashAppSessionToken(input.verifier), new Date().toISOString())
    .first<{ session_hash: string }>();
  if (!row) return invalid(401);
  const browser = await sessions.find(row.session_hash);
  if (!browser || Date.parse(browser.expiresAt) <= Date.now()) return invalid(401);
  return Response.json(await issueAppSession(request, browser.user, sessions), { headers });
}
