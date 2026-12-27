import { timingSafeEqual } from "node:crypto";
import { appSessionCookie, hashAppSessionToken, issueAppSession, resolveAppSession } from "@/lib/app-session";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";
import { readBoundedJsonObject } from "@/lib/ai-chat/contracts";

const token = /^[a-zA-Z0-9_-]{43}$/;
const encoder = new TextEncoder();
const randomKey = () => btoa(String.fromCodePoint(...crypto.getRandomValues(new Uint8Array(32))))
  .replaceAll("+", "-").replaceAll("/", "_").slice(0, 43);

// A separate synthetic user with normal limits and permissions. No user ID,
// email, role or redirect is ever taken from the sign-in form.
export async function demoAccess(request: Request, db: D1Database, expected?: string) {
  const headers = { "Cache-Control": "no-store" };
  const reject = (status: number) => Response.json({ error: "Demo sign-in unavailable" }, { headers, status });
  if (!expected || !token.test(expected)) return reject(404);
  if (request.method !== "POST" || request.headers.get("Origin") !== new URL(request.url).origin
    || !/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") || "")) return reject(403);
  const body = await readBoundedJsonObject(request, 512);
  if (!body.ok) return reject(body.error.status);
  const input = body.value;
  if (typeof input.access !== "string" || !token.test(input.access)) return reject(401);
  const digest = await hashAppSessionToken(input.access);
  if (!timingSafeEqual(encoder.encode(digest), encoder.encode(expected))) return reject(401);
  const challenge = input.challenge;
  if (challenge !== undefined && (typeof challenge !== "string" || !token.test(challenge))) return reject(400);
  const sessions = d1AppSessionStore(db);
  if (await resolveAppSession(request, sessions)) return reject(409);

  const subject = "demo:play-" + await hashAppSessionToken(expected);
  const user = { subject, email: "play-demo@unmumble.invalid", name: "Unmumble Demo" };
  const now = new Date().toISOString();
  const account = db.prepare(`INSERT INTO users (id, email, display_name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(subject, user.email, user.name, now, now);
  if (challenge === undefined) {
    await account.run();
    const browser = await issueAppSession(request, user, sessions);
    return Response.json({ ok: true }, { headers: { ...headers, "Set-Cookie": appSessionCookie(browser.token) } });
  }

  // Reuse the native one-use exchange. No bearer session passes through JS.
  const ticket = randomKey();
  const temporary = randomKey();
  const expires = new Date(Date.now() + 120_000).toISOString();
  await db.batch([
    account,
    db.prepare("DELETE FROM app_sessions WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO app_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .bind(temporary, subject, now, expires),
    db.prepare("INSERT INTO mobile_login_codes (code_hash, challenge, session_hash, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await hashAppSessionToken(ticket), challenge, temporary, expires),
  ]);
  return Response.json({ code: ticket }, { headers });
}
