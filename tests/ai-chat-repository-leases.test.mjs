import assert from "node:assert/strict";
import test from "node:test";
import { createFixture } from "./helpers/learner-repositories.mjs";

test("a different turn expires a stale chat lease before acquiring single-flight", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const first = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "stale-first",
    content: "First prompt.",
    practiceContext: [],
  });
  sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts
    SET lease_expires_at = '2026-08-29T10:00:00.000Z'
    WHERE id = ?
  `).run(first.attempt.id);

  const second = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "after-stale",
    content: "Second prompt.",
    practiceContext: [],
  });

  assert.equal(second.state, "created");
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT status, error_code, terminal_json
    FROM ai_chat_assistant_attempts WHERE id = ?
  `).get(first.attempt.id) }, {
    status: "expired",
    error_code: "generation_interrupted",
    terminal_json: '{"termination":"lease_expired"}',
  });
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT status, error_code FROM ai_chat_messages WHERE id = ?
  `).get(first.assistant.id) }, {
    status: "failed",
    error_code: "generation_interrupted",
  });
  assert.equal(sqlite.prepare(`
    SELECT count(*) AS count FROM ai_chat_assistant_attempts
    WHERE chat_id = ? AND status = 'pending'
  `).get(chat.id).count, 1);
});

test("stale lease recovery is atomic when D1 fails between cleanup statements", async (t) => {
  const { database, repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const first = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "atomic-stale-first",
    content: "First prompt.",
    practiceContext: [],
  });
  sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts
    SET lease_expires_at = '2026-08-29T10:00:00.000Z'
    WHERE id = ?
  `).run(first.attempt.id);
  database.faults.beforeSql = "UPDATE ai_chat_messages";

  await assert.rejects(
    repository.beginTurn("user-a", chat.id, {
      clientMessageId: "atomic-after-stale",
      content: "Second prompt.",
      practiceContext: [],
    }),
    /Simulated D1 statement failure before commit/u,
  );

  assert.deepEqual({ ...sqlite.prepare(`
    SELECT attempts.status AS attempt_status, messages.status AS message_status
    FROM ai_chat_assistant_attempts AS attempts
    JOIN ai_chat_messages AS messages ON messages.id = attempts.assistant_message_id
    WHERE attempts.id = ?
  `).get(first.attempt.id) }, {
    attempt_status: "pending",
    message_status: "pending",
  });
  assert.equal(sqlite.prepare(`
    SELECT count(*) AS count
    FROM ai_chat_messages
    WHERE chat_id = ? AND client_message_id = 'atomic-after-stale'
  `).get(chat.id).count, 0);

  const recovered = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "atomic-after-stale",
    content: "Second prompt.",
    practiceContext: [],
  });
  assert.equal(recovered.state, "created");
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT attempts.status AS attempt_status, messages.status AS message_status
    FROM ai_chat_assistant_attempts AS attempts
    JOIN ai_chat_messages AS messages ON messages.id = attempts.assistant_message_id
    WHERE attempts.id = ?
  `).get(first.attempt.id) }, {
    attempt_status: "expired",
    message_status: "failed",
  });
});

test("expired leases fence late assistant completion and failure callbacks", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "expired-callback",
    content: "Give me a sentence.",
    practiceContext: [],
  });
  sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts
    SET lease_expires_at = '2026-08-29T10:00:00.000Z'
    WHERE id = ?
  `).run(started.attempt.id);

  const completion = await repository.finishTurn(
    "user-a",
    chat.id,
    "expired-callback",
    {
      attemptId: started.attempt.id,
      content: "A late answer.",
      provider: "openrouter",
      model: "late/model",
      usage: null,
    },
  );
  const failure = await repository.failTurn(
    "user-a",
    chat.id,
    "expired-callback",
    "provider_timeout",
    started.attempt.id,
  );

  assert.equal(completion.assistant.status, "pending");
  assert.equal(failure.assistant.status, "pending");
  assert.equal(sqlite.prepare(`
    SELECT status FROM ai_chat_assistant_attempts WHERE id = ?
  `).get(started.attempt.id).status, "pending");
});

test("opening a chat marks an abandoned pending assistant retryable", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "abandoned",
    content: "One example.",
    practiceContext: [],
  });
  sqlite.prepare(`
    UPDATE ai_chat_messages
    SET updated_at = '2026-08-29T10:00:00.000Z'
    WHERE id = ?
  `).run(started.assistant.id);
  sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts
    SET lease_expires_at = '2026-08-29T10:00:00.000Z'
    WHERE id = ?
  `).run(started.attempt.id);

  const reopened = await repository.getChat("user-a", chat.id);
  const assistant = reopened.messages.find((message) => message.role === "assistant");
  assert.equal(assistant.status, "failed");
  assert.equal(assistant.errorCode, "generation_interrupted");
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT status, error_code, terminal_json
    FROM ai_chat_assistant_attempts WHERE id = ?
  `).get(started.attempt.id) }, {
    status: "expired",
    error_code: "generation_interrupted",
    terminal_json: '{"termination":"lease_expired"}',
  });
});
