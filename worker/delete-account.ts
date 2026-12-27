import { appSessionTokenFromRequest, clearAppSessionCookies, hashAppSessionToken } from "@/lib/app-session";
import { hasSameOrigin, readBoundedJsonObject } from "@/lib/ai-chat/contracts";
import { revokeMcpAccess } from "@/lib/mcp/oauth";
import type { AuthenticatedUser } from "@/lib/user-context";

function failure(status: number) {
  return Response.json({ deleted: false }, { status, headers: { "Cache-Control": "no-store" } });
}

// Scoped by the session, never by an ID selected by the client. Check the
// session again inside every statement of the atomic batch, since sign-out
// or a second deletion can race the calls to the external OAuth provider.
async function eraseAccount(db: D1Database, subject: string, tokenHash: string) {
  const now = new Date().toISOString();
  const owner = `(SELECT user_id FROM app_sessions
    WHERE token_hash = ? AND user_id = ? AND expires_at > ?)`;
  const statement = (sql: string) => db.prepare(sql).bind(tokenHash, subject, now);
  const batch = await db.batch([
    statement(`DELETE FROM feedback_submissions WHERE id IN (
      SELECT 'ai-report:' || m.id FROM ai_chat_messages m
      JOIN ai_chats c ON c.id = m.chat_id WHERE c.user_id = ${owner}
    )`),
    // A committed proposal must reference its receipt, even during cascades.
    statement(`DELETE FROM ai_chat_vocabulary_write_proposals WHERE user_id = ${owner}`),
    // Unlinking the user alone would leave private cards with a NULL owner.
    statement(`DELETE FROM phrases WHERE source_type = 'custom' AND owner_id = ${owner}`),
    // Cascades include sessions, mobile login codes, settings, integration
    // credentials, practice, examples, video progress, chats and tool records.
    statement(`DELETE FROM users WHERE id = ${owner} RETURNING id`),
  ]);
  return batch.at(-1)?.results.length === 1;
}

// Called only after the Worker's cookie authentication. A previous confirmation
// screen cannot authorize erasing a different account after switching profiles.
export async function deleteAccount(request: Request, user: AuthenticatedUser, env: Env) {
  if (request.method !== "POST") return failure(405);
  const { origin } = new URL(request.url);
  if (!hasSameOrigin(request)) return failure(403);
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return failure(415);
  }
  const body = await readBoundedJsonObject(request, 2048);
  if (!body.ok) return failure(body.error.status);
  const input = body.value;
  if (input.confirmation !== "DELETE" || Object.keys(input).length !== 2) return failure(400);
  if (input.accountId !== user.subject) return failure(409);
  try {
    const hash = await hashAppSessionToken(appSessionTokenFromRequest(request));
    // KV and D1 do not share a transaction. Fail closed while the user can
    // still sign in and retry if KV revocation fails or takes too long.
    await revokeMcpAccess(env, origin, user.subject);
    if (!await eraseAccount(env.DB, user.subject, hash)) return failure(401);
  } catch {
    // Never log the body, identity, authorization grants or database errors.
    console.warn("Account deletion could not be completed.");
    return failure(503);
  }
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const cookie of clearAppSessionCookies()) headers.append("Set-Cookie", cookie);
  return Response.json({ deleted: true }, { headers });
}
