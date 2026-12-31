import assert from "node:assert/strict";
import test from "node:test";
import { migratedSqlite, SQLiteD1Database } from "./helpers/sqlite-d1.mjs";

import {
  canonicalTraceJson,
  createAiChatToolExecutor,
  createAiChatToolTraceRepository,
  sha256Hex,
} from "../lib/ai-chat/tool-trace.ts";

function createFixture(t) {
  const sqlite = migratedSqlite(t);
  sqlite.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES
      ('user-a', 'a@example.com', 'A', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('user-b', 'b@example.com', 'B', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status,
      created_at, updated_at
    ) VALUES (
      'phrase-run', 'run', '', 'бежать', 'run every day', 'preset', NULL, 'pick',
      '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'
    );
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('user-a', 'phrase-run', 'learning_now',
      '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO ai_chats (id, user_id, title, explanation_language, created_at, updated_at)
    VALUES ('chat-a', 'user-a', '', 'ru', '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO ai_chat_messages (
      id, chat_id, role, sequence, content, status, practice_context_json,
      client_message_id, created_at, updated_at
    ) VALUES
      ('user-message', 'chat-a', 'user', 1,
       'Добавь слово uncanny — странный.', 'complete', '[]', 'client-a',
       '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('assistant-message', 'chat-a', 'assistant', 2, '', 'pending', '[]', 'client-a',
       '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z');
    INSERT INTO ai_chat_assistant_attempts (
      id, user_id, chat_id, user_message_id, assistant_message_id,
      attempt_number, status, lease_expires_at, created_at, updated_at
    ) VALUES (
      'attempt-1', 'user-a', 'chat-a', 'user-message', 'assistant-message',
      1, 'pending', '2026-08-29T10:05:00Z',
      '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'
    );
  `);
  const database = new SQLiteD1Database(sqlite, { faults: true });
  let id = 0;
  const options = {
    createId: (kind) => `${kind}-${++id}`,
    now: () => `2026-08-29T10:00:${String(id).padStart(2, "0")}Z`,
  };
  const trace = createAiChatToolTraceRepository(database, options);
  const context = {
    userId: "user-a",
    chatId: "chat-a",
    userMessageId: "user-message",
    assistantMessageId: "assistant-message",
    attemptId: "attempt-1",
  };
  return {
    context,
    database,
    executor: createAiChatToolExecutor(trace, context),
    sqlite,
    trace,
  };
}

function replaceAttempt(fixture, ordinal) {
  fixture.sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts
    SET status = 'expired', completed_at = '2026-08-29T10:01:00Z'
    WHERE status = 'pending'
  `).run();
  const id = `attempt-${ordinal}`;
  fixture.sqlite.prepare(`
    INSERT INTO ai_chat_assistant_attempts (
      id, user_id, chat_id, user_message_id, assistant_message_id,
      attempt_number, status, lease_expires_at, created_at, updated_at
    ) VALUES (?, 'user-a', 'chat-a', 'user-message', 'assistant-message', ?,
      'pending', '2026-08-29T10:05:00Z',
      '2026-08-29T10:01:00Z', '2026-08-29T10:01:00Z')
  `).run(id, ordinal);
}

test("canonical trace JSON is stable across object insertion order", () => {
  assert.equal(
    canonicalTraceJson({ zebra: 1, alpha: { two: 2, one: 1 } }),
    canonicalTraceJson({ alpha: { one: 1, two: 2 }, zebra: 1 }),
  );
  assert.equal(
    canonicalTraceJson({ zebra: 1, alpha: { two: 2, one: 1 } }),
    '{"alpha":{"one":1,"two":2},"zebra":1}',
  );
});

test("every read and policy rejection leaves a bounded invocation record", async (t) => {
  const fixture = createFixture(t);
  assert.deepEqual(await fixture.executor.execute({
    providerToolCallId: "read-1",
    toolName: "list_phrases",
    args: { limit: 5 },
    run: async () => ({ ok: true, entries: [{ text: "run" }] }),
  }), { ok: true, entries: [{ text: "run" }] });
  assert.deepEqual(await fixture.executor.execute({
    providerToolCallId: "write-denied-1",
    toolName: "add_phrases",
    args: { text: "uncanny" },
    run: async () => ({ ok: false, error: "tool_rejected" }),
  }), { ok: false, error: "tool_rejected" });

  assert.deepEqual(fixture.sqlite.prepare(`
    SELECT provider_tool_call_id, status, error_code
    FROM ai_chat_tool_calls ORDER BY created_at, provider_tool_call_id
  `).all().map((row) => ({ ...row })), [{
    provider_tool_call_id: "read-1",
    status: "succeeded",
    error_code: null,
  }, {
    provider_tool_call_id: "write-denied-1",
    status: "rejected",
    error_code: "tool_rejected",
  }]);
});

test("an ambiguous begin-call commit is recovered and the terminal result replays", async (t) => {
  const fixture = createFixture(t);
  fixture.database.faults.loseNextCommit = "run";
  let runs = 0;
  const invocation = {
    providerToolCallId: "read-ambiguous-begin",
    toolName: "list_phrases",
    args: { limit: 5 },
    run: async () => {
      runs += 1;
      return { ok: true, entries: [{ text: "run" }] };
    },
  };

  const first = await fixture.executor.execute(invocation);
  assert.equal(fixture.database.faults.loseNextCommit, null);
  const replay = await fixture.executor.execute(invocation);

  assert.deepEqual(first, { ok: true, entries: [{ text: "run" }] });
  assert.deepEqual(replay, first);
  assert.equal(runs, 1);
  assert.deepEqual({ ...fixture.sqlite.prepare(`
    SELECT status, error_code
    FROM ai_chat_tool_calls
    WHERE provider_tool_call_id = 'read-ambiguous-begin'
  `).get() }, { status: "succeeded", error_code: null });
});

test("ambiguous begin-call recovery never adopts a generated-id collision", async (t) => {
  const fixture = createFixture(t);
  const args = { limit: 5 };
  const argsJson = canonicalTraceJson(args);
  const argsSha256 = await sha256Hex(argsJson);
  fixture.sqlite.prepare(`
    INSERT INTO ai_chat_tool_calls (
      id, user_id, chat_id, user_message_id, assistant_attempt_id,
      provider_tool_call_id, tool_name, args_json, args_sha256, status, created_at
    ) VALUES (
      'tool-call-1', 'user-a', 'chat-a', 'user-message', 'attempt-1',
      'different-provider-call', 'list_phrases', ?, ?, 'received',
      '2026-08-29T10:00:00Z'
    )
  `).run(argsJson, argsSha256);
  fixture.database.faults.loseNextCommit = "run";
  let runs = 0;

  const result = await fixture.executor.execute({
    providerToolCallId: "intended-provider-call",
    toolName: "list_phrases",
    args,
    run: async () => {
      runs += 1;
      return { ok: true, entries: [] };
    },
  });

  assert.equal(fixture.database.faults.loseNextCommit, null);
  assert.deepEqual(result, { ok: false, error: "tool_call_conflict" });
  assert.equal(runs, 0);
  assert.deepEqual({ ...fixture.sqlite.prepare(`
    SELECT provider_tool_call_id, status
    FROM ai_chat_tool_calls WHERE id = 'tool-call-1'
  `).get() }, {
    provider_tool_call_id: "different-provider-call",
    status: "received",
  });
});

test("a stale or foreign attempt cannot create a call or run a tool", async (t) => {
  const fixture = createFixture(t);
  const invocation = {
    providerToolCallId: "write",
    toolName: "add_phrases",
    args: { phrases: [{ text: "forbidden" }] },
    run: async () => assert.fail("a stale attempt must not run a tool"),
  };
  const foreign = createAiChatToolExecutor(fixture.trace, { ...fixture.context, userId: "user-b" });
  assert.deepEqual(await foreign.execute(invocation), { ok: false, error: "stale_attempt" });

  fixture.sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts SET status = 'expired' WHERE id = 'attempt-1'
  `).run();
  assert.deepEqual(await fixture.executor.execute(invocation), { ok: false, error: "stale_attempt" });
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM ai_chat_tool_calls",
  ).get().count, 0);
});

test("a retry can see every earlier change that ran or may have run", async (t) => {
  const fixture = createFixture(t);
  const call = (providerToolCallId, toolName, run, executor = fixture.executor) => executor.execute({
    providerToolCallId, toolName, args: { id: providerToolCallId }, run,
  });
  await call("read", "list_phrases", async () => ({ ok: true }));
  await call("refused", "delete_phrases", async () => ({ ok: false, error: "tool_rejected", message: "Not found." }));
  await call("deleted", "delete_phrases", async () => ({ ok: true, entries: ["run"] }));
  await call("crashed", "add_phrases", async () => { throw new Error("lost connection"); });
  let expire;
  const late = call("late", "add_phrases", () => new Promise((resolve) => { expire = resolve; }));
  while (!expire) await new Promise((resolve) => { setImmediate(resolve); });
  replaceAttempt(fixture, 2);

  const read = (context = fixture.context) =>
    fixture.trace.readEarlierWrites(context, ["add_phrases", "delete_phrases"]);
  const expected = [
    { tool: "delete_phrases", input: { id: "deleted" }, result: { ok: true, entries: ["run"] } },
    { tool: "add_phrases", input: { id: "crashed" }, result: null },
    { tool: "add_phrases", input: { id: "late" }, result: null },
  ].map((change) => ({ currentMessage: true, ...change }));
  assert.deepEqual(await read(), expected);
  expire({ ok: true });
  assert.deepEqual(await late, { ok: false, error: "stale_attempt" });
  assert.deepEqual(await read(), expected);
  assert.deepEqual(await read({ ...fixture.context, userId: "user-b" }), []);

  // A new message sees them too, until a reply completes. The time decides, not the place in the chat.
  const other = { ...fixture.context, userMessageId: "other-message" };
  const completeAt = (time) => fixture.sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts SET status = 'complete', completed_at = ? WHERE id = 'attempt-2'
  `).run(time);
  const seenByOther = expected.map((change) => ({ ...change, currentMessage: false }));
  assert.deepEqual(await read(other), seenByOther);
  completeAt("2026-08-29T09:59:00Z");
  assert.deepEqual(await read(other), seenByOther);
  completeAt("2026-08-29T10:02:00Z");
  assert.deepEqual(await read(other), []);
  assert.deepEqual(await read(), expected);
});
