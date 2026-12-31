import { migratedSqlite, SQLiteD1Database } from "./sqlite-d1.mjs";

export function createFixture(t) {
  const sqlite = migratedSqlite(t);
  sqlite.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES
      ('user-a', 'a@example.com', 'A', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'),
      ('user-b', 'b@example.com', 'B', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z');
  `);
  const database = new SQLiteD1Database(sqlite, { faults: true });
  globalThis.__phrasesRouteDatabase = database;
  globalThis.__phrasesRouteUser = {
    subject: "user-a",
    email: "a@example.com",
    name: "A",
  };
  globalThis.__phrasesRouteTranslationCalls = 0;
  globalThis.__phrasesRouteTranslations = [];
  t.after(() => {
    delete globalThis.__phrasesRouteDatabase;
    delete globalThis.__phrasesRouteUser;
    delete globalThis.__phrasesRouteTranslationCalls;
    delete globalThis.__phrasesRouteTranslations;
  });
  return { database, sqlite };
}

export function seedPhrase(sqlite, {
  id,
  text,
  translation = "",
  context = "",
  sourceType = "preset",
  ownerId = null,
}) {
  sqlite.prepare(`
    INSERT INTO phrases (
      id, text, pattern, ipa, translation, context, source_type, catalog_order,
      owner_id, status, created_at, updated_at
    ) VALUES (?, ?, ?, '', ?, ?, ?, NULL, ?, 'pick', ?, ?)
  `).run(
    id,
    text,
    text,
    translation,
    context,
    sourceType,
    ownerId,
    "2026-08-29T10:00:00.000Z",
    "2026-08-29T10:00:00.000Z",
  );
}

export function seedProgress(sqlite, userId, phraseId, status) {
  sqlite.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    userId,
    phraseId,
    status,
    "2026-08-29T10:00:00.000Z",
    "2026-08-29T10:00:00.000Z",
  );
}

export function seedMeaning(sqlite, {
  id,
  userId,
  phraseId,
  translation,
  context = "",
  createdAt = "2026-08-29T10:00:00.000Z",
}) {
  sqlite.prepare(`
    INSERT INTO phrase_meanings (
      id, user_id, phrase_id, translation, normalized_translation, context,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    phraseId,
    translation,
    translation.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase(),
    context,
    createdAt,
    createdAt,
  );
}
