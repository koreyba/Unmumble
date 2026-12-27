import { appSessionTokenFromRequest, hashAppSessionToken, issueAppSession, resolveAppSession } from "@/lib/app-session";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";

const isToken = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
};

function invalid(status = 400) {
  return Response.json({ error: "Start sign-in again from Unmumble." }, { status, headers });
}

// The system browser keeps its own session. The app receives only a short-lived
// authorization code, bound to the initiating device's S256 verifier.
export async function mobileLogin(request: Request, db: D1Database) {
  const url = new URL(request.url);
  const sessions = d1AppSessionStore(db);
  if (url.pathname === "/api/mobile/exchange") return exchange(request, db);

  const challenge = url.searchParams.get("challenge");
  const state = url.searchParams.get("state");
  if (!isToken(challenge) || !isToken(state)) return invalid();
  const user = await resolveAppSession(request, sessions);
  if (request.method === "GET") {
    if (!user) {
      const login = new URL("/login", url);
      login.searchParams.set("returnTo", url.pathname + "?challenge=" + challenge + "&state=" + state);
      return new Response(null, { status: 303, headers: { ...headers, Location: login.href } });
    }
    const label = (user.email || user.name || "your account").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    // Keep Origin on this same-site form POST. The external redirects still use no-referrer.
    return new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Connect Unmumble</title><style>
      :root{color-scheme:light dark;background:#fbfaf7;color:#232220}
      @media(prefers-color-scheme:dark){:root{background:#1d1c1b;color:#faf8f4}}
      body{font:16px/1.5 system-ui;max-width:25rem;margin:10vh auto;padding:0 1.5rem}
      h1{font-size:1.75rem;line-height:1.2;letter-spacing:-.04em}strong{overflow-wrap:anywhere}
      button{width:100%;border:0;background:#c53923;color:white;font:inherit;font-weight:650;padding:.85rem;border-radius:1rem}
      small{display:block;opacity:.8;margin:1.5rem 0 1rem}
      </style><main><h1>Sign in to Unmumble</h1><p>Connect the mobile app to <strong>${label}</strong> to access your vocabulary and account settings.</p>
      <small>Continue only if you started sign-in in the Unmumble app on this device.</small>
      <form method="post"><button>Open Unmumble</button></form></main></html>`,
    { headers: { ...headers, "Referrer-Policy": "same-origin", "Content-Type": "text/html; charset=utf-8" } });
  }
  if (!user || request.method !== "POST" || request.headers.get("Origin") !== url.origin) return invalid(403);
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
