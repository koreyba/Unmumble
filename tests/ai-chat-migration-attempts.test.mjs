import assert from "node:assert/strict";
import test from "node:test";
import { singleMigration, indexColumns } from "./helpers/migration-checks.mjs";
import { migratedSqlite } from "./helpers/sqlite-d1.mjs";

test("0019 repairs duplicate pending chat attempts before enforcing single-flight", (t) => {
  const { sql } = singleMigration("0019");
  const db = migratedSqlite(t, { through: 18 });
  db.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at)
    VALUES ('user-1', '', '', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO ai_chats (id, user_id, title, explanation_language, created_at, updated_at)
    VALUES ('chat-1', 'user-1', '', 'ru', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO ai_chat_messages (
      id, chat_id, role, sequence, content, status, practice_context_json,
      client_message_id, created_at, updated_at
    ) VALUES
      ('user-old', 'chat-1', 'user', 1, 'Old', 'complete', '[]', 'old', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('assistant-old', 'chat-1', 'assistant', 2, '', 'pending', '[]', 'old', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('user-new', 'chat-1', 'user', 3, 'New', 'complete', '[]', 'new', '2026-08-29T10:01:00Z', '2026-08-29T10:01:00Z'),
      ('assistant-new', 'chat-1', 'assistant', 4, '', 'pending', '[]', 'new', '2026-08-29T10:01:00Z', '2026-08-29T10:01:00Z');
    INSERT INTO ai_chat_assistant_attempts (
      id, user_id, chat_id, user_message_id, assistant_message_id,
      attempt_number, status, lease_expires_at, created_at, updated_at
    ) VALUES
      ('attempt-old', 'user-1', 'chat-1', 'user-old', 'assistant-old', 1, 'pending',
       '2026-08-29T10:02:00Z', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('attempt-new', 'user-1', 'chat-1', 'user-new', 'assistant-new', 1, 'pending',
       '2026-08-29T10:03:00Z', '2026-08-29T10:01:00Z', '2026-08-29T10:01:00Z');
  `);

  db.exec(sql);

  assert.deepEqual(db.prepare(`
    SELECT id, status FROM ai_chat_assistant_attempts ORDER BY id
  `).all().map((row) => ({ ...row })), [
    { id: "attempt-new", status: "pending" },
    { id: "attempt-old", status: "expired" },
  ]);
  assert.deepEqual(db.prepare(`
    SELECT id, status, error_code FROM ai_chat_messages
    WHERE role = 'assistant' ORDER BY id
  `).all().map((row) => ({ ...row })), [
    { id: "assistant-new", status: "pending", error_code: null },
    { id: "assistant-old", status: "failed", error_code: "provider_timeout" },
  ]);
  assert.deepEqual(indexColumns(db, "ai_chat_assistant_attempts")
    .get("idx_ai_chat_assistant_attempts_one_pending_chat"), {
    columns: ["chat_id"],
    unique: true,
  });
});

test("0020 backfills configured attempt provenance without inventing routed models", (t) => {
  const { sql } = singleMigration("0020");
  const db = migratedSqlite(t, { through: 19 });
  db.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at)
    VALUES ('user-1', '', '', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO ai_chats (id, user_id, title, explanation_language, created_at, updated_at)
    VALUES ('chat-1', 'user-1', '', 'ru', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO ai_chat_messages (
      id, chat_id, role, sequence, content, status, practice_context_json,
      client_message_id, created_at, updated_at
    ) VALUES
      ('user-1-message', 'chat-1', 'user', 1, 'Prompt', 'complete', '[]', 'turn-1',
       '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('assistant-1', 'chat-1', 'assistant', 2, 'Answer', 'complete', '[]', 'turn-1',
       '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('user-2-message', 'chat-1', 'user', 3, 'Prompt 2', 'complete', '[]', 'turn-2',
       '2026-08-29T10:01:00Z', '2026-08-29T10:01:00Z'),
      ('assistant-2', 'chat-1', 'assistant', 4, '', 'failed', '[]', 'turn-2',
       '2026-08-29T10:01:00Z', '2026-08-29T10:01:00Z');
    INSERT INTO ai_chat_assistant_attempts (
      id, user_id, chat_id, user_message_id, assistant_message_id,
      attempt_number, status, lease_expires_at, provider, model, usage_json,
      error_code, created_at, updated_at, completed_at
    ) VALUES
      ('attempt-complete', 'user-1', 'chat-1', 'user-1-message', 'assistant-1', 1,
       'complete', '2026-08-29T10:00:30Z', 'openrouter', 'actual/model',
       '{"configuredModel":"@preset/configured"}', NULL,
       '2026-08-29T10:00:00Z', '2026-08-29T10:00:10Z', '2026-08-29T10:00:10Z'),
      ('attempt-failed', 'user-1', 'chat-1', 'user-2-message', 'assistant-2', 1,
       'failed', '2026-08-29T10:01:30Z', NULL, NULL, NULL, 'provider_failed',
       '2026-08-29T10:01:00Z', '2026-08-29T10:01:10Z', '2026-08-29T10:01:10Z');
  `);

  db.exec(sql);

  assert.deepEqual(db.prepare(`
    SELECT id, configured_provider, configured_model
    FROM ai_chat_assistant_attempts ORDER BY id
  `).all().map((row) => ({ ...row })), [{
    id: "attempt-complete",
    configured_provider: "openrouter",
    configured_model: "@preset/configured",
  }, {
    id: "attempt-failed",
    configured_provider: "unknown",
    configured_model: "unknown",
  }]);
});
