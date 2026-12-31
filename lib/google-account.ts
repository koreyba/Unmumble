import { appSessionTokenFromRequest, hashAppSessionToken } from "./app-session";
import type { AuthenticatedUser } from "./user-context";

export type GoogleProfile = {
  sub: string;
  email: string;
  name: string;
  givenName?: string;
};

type Result = { user: AuthenticatedUser } | { error: "conflict" | "confirm" };
type Account = { id: string; google_sub: string | null };

// A verified email locates candidates only. Bind the independent Google subject
// exactly once, with proof of the old account in the same conditional write.
async function link(db: D1Database, sub: string, email: string, proof: { accessId: string } | { sessionHash: string }) {
  const now = new Date().toISOString();
  const bySession = "sessionHash" in proof;
  const owner = bySession ? "(SELECT user_id FROM app_sessions WHERE token_hash = ? AND expires_at > ?)" : "?";
  const values = bySession ? [proof.sessionHash, now] : [proof.accessId];
  return db.prepare(`
    UPDATE OR IGNORE users SET google_sub = ?, updated_at = ?
    WHERE id = ${owner} AND google_sub IS NULL AND email = ? COLLATE NOCASE
      AND id NOT LIKE 'legacy:%' AND id NOT LIKE 'demo:%'
      AND (SELECT count(*) FROM users WHERE email = ? COLLATE NOCASE) = 1
    RETURNING id AS subject, email, display_name AS name
  `).bind(sub, now, ...values, email, email).first<AuthenticatedUser>();
}

export async function confirmGoogleLink(db: D1Database, sub: string, email: string, access: AuthenticatedUser) {
  if (access.email !== email) return null;
  return link(db, sub, email, { accessId: access.subject });
}

export async function resolveGoogleAccount(
  db: D1Database, request: Request, profile: GoogleProfile, language: string,
): Promise<Result> {
  const { sub, email, name, givenName } = profile;
  const now = new Date().toISOString();
  const candidates = await db.prepare(`
    SELECT id, google_sub FROM users WHERE google_sub = ? OR email = ? COLLATE NOCASE LIMIT 2
  `).bind(sub, email).all<Account>();
  const [account, other] = candidates.results;
  if (other || (account?.google_sub && account.google_sub !== sub)) return { error: "conflict" };

  if (account && !account.google_sub) {
    if (/^(legacy|demo):/.test(account.id)) return { error: "conflict" };
    const token = appSessionTokenFromRequest(request);
    if (!token) return { error: "confirm" };
    const user = await link(db, sub, email, { sessionHash: await hashAppSessionToken(token) });
    return user ? { user } : { error: "confirm" };
  }

  // Recheck the lookup at write time. Two concurrent first logins, a renamed
  // account and a deleted account must never claim another learner's data.
  const user = account
    ? await db.prepare(`
        UPDATE users SET email = ?, display_name = COALESCE(NULLIF(?, ''), display_name),
          given_name = COALESCE(?, given_name), updated_at = ?
        WHERE google_sub = ? AND id = ?
          AND NOT EXISTS (SELECT 1 FROM users WHERE email = ? COLLATE NOCASE AND id <> ?)
        RETURNING id AS subject, email, display_name AS name
      `).bind(email, name, givenName ?? null, now, sub, account.id, email, account.id).first<AuthenticatedUser>()
    : await db.prepare(`
        INSERT INTO users (id, google_sub, email, display_name, given_name, created_at, updated_at, native_language)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM users WHERE google_sub = ? OR email = ? COLLATE NOCASE)
        RETURNING id AS subject, email, display_name AS name
      `).bind("google:" + crypto.randomUUID(), sub, email, name, givenName ?? null, now, now, language, sub, email)
      .first<AuthenticatedUser>();
  return user ? { user } : { error: "conflict" };
}
