import assert from "node:assert/strict";
import * as repositoryModule from "../../lib/ai-chat/repository.ts";
import * as vocabularyModule from "../../lib/vocabulary/repository.ts";
import { migratedSqlite, SQLiteD1Database } from "./sqlite-d1.mjs";

export function createFixture(t, { replySlotId } = {}) {
  assert.equal(
    typeof repositoryModule.createAiChatRepository,
    "function",
    "lib/ai-chat/repository.ts must export createAiChatRepository",
  );
  const sqlite = migratedSqlite(t);
  sqlite.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES
      ('user-a', 'a@example.com', 'A', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'),
      ('user-b', 'b@example.com', 'B', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z');
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status, created_at, updated_at
    ) VALUES
      ('phrase-shared', 'run', '', 'бежать', 'run every morning', 'preset', NULL, 'pick',
        '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'),
      ('phrase-a', 'figure out', '', 'разобраться', 'figure out a problem', 'custom', 'user-a', 'pick',
        '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'),
      ('phrase-b', 'get away', '', 'сбежать', 'get away safely', 'custom', 'user-b', 'pick',
        '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('user-a', 'phrase-shared', 'learned', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'),
      ('user-b', 'phrase-shared', 'to_learn', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z');
  `);

  let id = 0;
  let milliseconds = Date.parse("2026-08-29T11:00:00.000Z");
  const database = new SQLiteD1Database(sqlite, { faults: true, metrics: true });
  const options = {
    createId: (kind) => `${kind}-${++id}`,
    now: () => new Date(milliseconds++).toISOString(),
  };
  const repository = repositoryModule.createAiChatRepository(database, { ...options, replySlotId });
  const vocabulary = vocabularyModule.createVocabularyRepository(database, options);
  return { database, repository, sqlite, vocabulary };
}

export function hasCode(code) {
  return (error) => error && typeof error === "object" && error.code === code;
}
