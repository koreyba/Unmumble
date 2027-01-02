import { getD1 } from "@/db";
import {
  AUTHENTICATED_USER_HEADER,
  decodeUserContext,
  type AuthenticatedUser,
} from "@/lib/user-context";

export const LEGACY_OWNER_EMAIL = "koreybadenis@gmail.com";
export const LEGACY_OWNER_ID = "legacy:" + LEGACY_OWNER_EMAIL;

export function getAuthenticatedUser(request: Request) {
  return decodeUserContext(request.headers.get(AUTHENTICATED_USER_HEADER));
}

export function unauthorizedResponse() {
  return Response.json(
    { error: "Sign in with Google to use the app." },
    {
      status: 401,
      headers: {
        "Cache-Control": "no-store",
        "WWW-Authenticate": "Bearer",
      },
    },
  );
}

export function getCurrentUser(request: Request) {
  // The worker looked up the session by joining users. Only explicit sign-in
  // creates an account. A request still in flight must not recreate a deleted user.
  return Promise.resolve(getAuthenticatedUser(request));
}

export async function ensureUser(user: AuthenticatedUser & { givenName?: string }, initialLanguage = "ru") {
  const db = getD1();
  const now = new Date().toISOString();
  // A legacy Access login must never fork a profile created by Google. Keep
  // this check in the upsert so a concurrent callback cannot race it.
  return db.prepare(`
    INSERT INTO users (id, email, display_name, created_at, updated_at, native_language, given_name)
    SELECT ?, ?, ?, ?, ?, ?, ?
    WHERE NOT EXISTS (
      SELECT 1 FROM users WHERE email = ? COLLATE NOCASE AND google_sub IS NOT NULL
    )
    ON CONFLICT(id) DO UPDATE SET
      email = excluded.email,
      display_name = COALESCE(NULLIF(excluded.display_name, ''), users.display_name),
      given_name = COALESCE(excluded.given_name, users.given_name),
      updated_at = excluded.updated_at
    WHERE users.google_sub IS NULL
    RETURNING id
  `).bind(user.subject, user.email, user.name, now, now, initialLanguage, user.givenName || null,
    user.email).first<string>("id");
}

export async function migrateLegacyOwnerData(user: AuthenticatedUser) {
  if (user.email !== LEGACY_OWNER_EMAIL || user.subject === LEGACY_OWNER_ID) return false;

  const db = getD1();
  const legacyOwner = await db.prepare("SELECT id FROM users WHERE id = ?")
    .bind(LEGACY_OWNER_ID)
    .first<{ id: string }>();
  if (!legacyOwner) return false;

  await db.batch([
    db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      SELECT ?, phrase_id, status, created_at, updated_at
      FROM phrase_progress
      WHERE user_id = ?
      ON CONFLICT(user_id, phrase_id) DO NOTHING
    `).bind(user.subject, LEGACY_OWNER_ID),
    db.prepare(`
      INSERT OR IGNORE INTO phrase_examples
        (id, user_id, phrase_id, provider, external_id, query, caption, accent, metadata, created_at)
      SELECT 'migrated-' || id, ?, phrase_id, provider, external_id, query, caption, accent, metadata, created_at
      FROM phrase_examples AS legacy
      WHERE legacy.user_id = ?
        AND NOT EXISTS (
          SELECT 1
          FROM phrase_examples AS current
          WHERE current.user_id = ?
            AND current.phrase_id = legacy.phrase_id
            AND current.provider = legacy.provider
            AND current.external_id = legacy.external_id
        )
    `).bind(user.subject, LEGACY_OWNER_ID, user.subject),
    db.prepare(`
      INSERT OR IGNORE INTO saved_videos
        (id, user_id, youtube_video_id, origin_phrase_id, origin_query, restore_query, restore_anchor_seconds,
          origin_caption, language, accent, created_at, updated_at)
      SELECT 'migrated-' || id, ?, youtube_video_id, origin_phrase_id, origin_query, restore_query,
        restore_anchor_seconds, origin_caption, language, accent, created_at, updated_at
      FROM saved_videos AS legacy
      WHERE legacy.user_id = ?
        AND NOT EXISTS (
          SELECT 1
          FROM saved_videos AS current
          WHERE current.user_id = ?
            AND current.youtube_video_id = legacy.youtube_video_id
            AND current.language = legacy.language
        )
    `).bind(user.subject, LEGACY_OWNER_ID, user.subject),
    db.prepare(`
      INSERT OR IGNORE INTO integration_secrets
        (id, user_id, provider, ciphertext, iv, encryption_version, created_at, updated_at)
      SELECT 'migrated-' || id, ?, provider, ciphertext, iv, encryption_version, created_at, updated_at
      FROM integration_secrets AS legacy
      WHERE legacy.user_id = ?
        AND NOT EXISTS (
          SELECT 1
          FROM integration_secrets AS current
          WHERE current.user_id = ? AND current.provider = legacy.provider
        )
    `).bind(user.subject, LEGACY_OWNER_ID, user.subject),
    db.prepare("UPDATE phrases SET owner_id = ? WHERE owner_id = ?")
      .bind(user.subject, LEGACY_OWNER_ID),
    db.prepare("DELETE FROM phrase_progress WHERE user_id = ?").bind(LEGACY_OWNER_ID),
    db.prepare("DELETE FROM phrase_examples WHERE user_id = ?").bind(LEGACY_OWNER_ID),
    db.prepare("DELETE FROM saved_videos WHERE user_id = ?").bind(LEGACY_OWNER_ID),
    db.prepare("DELETE FROM integration_secrets WHERE user_id = ?").bind(LEGACY_OWNER_ID),
    db.prepare("DELETE FROM users WHERE id = ?").bind(LEGACY_OWNER_ID),
  ]);
  return true;
}
