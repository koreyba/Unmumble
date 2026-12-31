import * as toolTraceModule from "../../lib/ai-chat/tool-trace.ts";
import { migratedSqlite, SQLiteD1Database } from "./sqlite-d1.mjs";

export function createTraceFixture(t) {
  const database = migratedSqlite(t);
  database.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at)
    VALUES ('user-1', '', '', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO ai_chats (id, user_id, title, explanation_language, created_at, updated_at)
    VALUES ('chat-1', 'user-1', '', 'ru', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO ai_chat_messages (
      id, chat_id, role, sequence, content, status, practice_context_json,
      client_message_id, created_at, updated_at
    ) VALUES
      ('user-message-1', 'chat-1', 'user', 1, 'Добавь слово run.', 'complete', '[]',
       'client-1', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('assistant-message-1', 'chat-1', 'assistant', 2, '', 'pending', '[]',
       'client-1', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
  `);
  return database;
}

export function createTraceRepositoryFixture(t) {
  const sqlite = createTraceFixture(t);
  insertAttempt(sqlite);
  const database = new SQLiteD1Database(sqlite);
  let currentTime = "2026-08-29T10:00:30Z";
  let id = 0;
  const trace = toolTraceModule.createAiChatToolTraceRepository(database, {
    createId: (kind) => `${kind}-runtime-${++id}`,
    now: () => currentTime,
  });
  const context = {
    userId: "user-1",
    chatId: "chat-1",
    userMessageId: "user-message-1",
    assistantMessageId: "assistant-message-1",
    attemptId: "attempt-1",
  };
  return {
    context,
    database,
    setNow(value) { currentTime = value; },
    sqlite,
    trace,
  };
}

export function insertAttempt(database, {
  id = "attempt-1",
  attemptNumber = 1,
  status = "pending",
  usageJson = null,
} = {}) {
  database.prepare(`
    INSERT INTO ai_chat_assistant_attempts (
      id, user_id, chat_id, user_message_id, assistant_message_id, attempt_number,
      status, lease_expires_at, provider, model, usage_json, error_code,
      created_at, updated_at, completed_at
    ) VALUES (?, 'user-1', 'chat-1', 'user-message-1', 'assistant-message-1', ?, ?,
      '2026-08-29T10:01:00Z', NULL, NULL, ?, NULL,
      '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z', NULL)
  `).run(id, attemptNumber, status, usageJson);
}

export function insertReceipt(database, {
  id = "receipt-1",
  attemptId = "attempt-1",
  targetKey = "run",
  argsJson = '{"text":"run"}',
  argsSha256 = "a".repeat(64),
  resultJson = '{"ok":true,"phraseId":"phrase-1"}',
} = {}) {
  database.prepare(`
    INSERT INTO ai_chat_tool_mutation_receipts (
      id, user_id, chat_id, user_message_id, committed_by_attempt_id,
      provider_tool_call_id, tool_name, operation, target_key,
      args_json, args_sha256, status, result_json, error_code,
      entity_type, entity_id, created_at, completed_at
    ) VALUES (?, 'user-1', 'chat-1', 'user-message-1', ?,
      'provider-call-1', 'add_vocabulary_entry', 'vocabulary.entry.add.v1', ?,
      ?, ?, 'committed', ?, NULL, 'phrase', 'phrase-1',
      '2026-08-29T10:00:00Z', '2026-08-29T10:00:01Z')
  `).run(id, attemptId, targetKey, argsJson, argsSha256, resultJson);
}

export function insertToolCall(database, {
  id = "tool-call-1",
  attemptId = "attempt-1",
  providerToolCallId = "provider-call-1",
  receiptId = "receipt-1",
  argsJson = '{"text":"run"}',
  argsSha256 = "a".repeat(64),
  status = "committed",
  resultJson = '{"ok":true,"phraseId":"phrase-1"}',
} = {}) {
  database.prepare(`
    INSERT INTO ai_chat_tool_calls (
      id, user_id, chat_id, user_message_id, assistant_attempt_id,
      provider_tool_call_id, tool_name, args_json, args_sha256, status,
      result_json, error_code, receipt_id, created_at, completed_at
    ) VALUES (?, 'user-1', 'chat-1', 'user-message-1', ?, ?,
      'add_vocabulary_entry', ?, ?, ?, ?, NULL, ?,
      '2026-08-29T10:00:00Z', '2026-08-29T10:00:01Z')
  `).run(
    id,
    attemptId,
    providerToolCallId,
    argsJson,
    argsSha256,
    status,
    resultJson,
    receiptId,
  );
}
