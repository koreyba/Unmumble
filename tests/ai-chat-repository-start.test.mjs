import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("beginTurn atomically creates one ordered pair and reuses a client id", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const input = {
    clientMessageId: "client-1",
    content: "Practice run.",
    practiceContext: [{ text: "run", meanings: ["бежать"] }],
  };

  const created = await repository.beginTurn("user-a", chat.id, input);
  assert.equal(created.state, "created");
  assert.deepEqual([created.user.sequence, created.assistant.sequence], [1, 2]);
  assert.equal(created.assistant.status, "pending");
  assert.equal(created.attempt.status, "pending");
  assert.equal(created.attempt.attemptNumber, 1);
  const duplicate = await repository.beginTurn("user-a", chat.id, input);
  assert.equal(duplicate.state, "existing");
  assert.equal(duplicate.user.id, created.user.id);
  assert.equal(duplicate.assistant.id, created.assistant.id);
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM ai_chat_messages WHERE chat_id = ?").get(chat.id).count,
    2,
  );
  await assert.rejects(
    repository.beginTurn("user-a", chat.id, { ...input, content: "Different content." }),
    hasCode("conflict"),
  );

  const secondInput = {
    clientMessageId: "client-2",
    content: "One more.",
    practiceContext: [],
  };
  await assert.rejects(
    repository.beginTurn("user-a", chat.id, secondInput),
    hasCode("turn_in_progress"),
  );
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM ai_chat_messages WHERE chat_id = ?")
      .get(chat.id).count,
    2,
  );
  await repository.finishTurn("user-a", chat.id, input.clientMessageId, {
    attemptId: created.attempt.id,
    content: "Run every morning.",
    provider: "openrouter",
    model: "test/model",
  });
  const second = await repository.beginTurn("user-a", chat.id, secondInput);
  assert.deepEqual([second.user.sequence, second.assistant.sequence], [3, 4]);
  await assert.rejects(
    repository.beginTurn("user-b", chat.id, {
      clientMessageId: "foreign",
      content: "Leak the chat.",
      practiceContext: [],
    }),
    hasCode("not_found"),
  );
});

test("beginTurn repairs an orphaned pending assistant from a previously expired attempt", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const first = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "orphaned-stale-first",
    content: "First prompt.",
    practiceContext: [],
  });
  sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts
    SET status = 'expired', error_code = 'generation_interrupted',
        terminal_json = '{"termination":"lease_expired"}',
        lease_expires_at = '2026-08-29T10:00:00.000Z',
        completed_at = '2026-08-29T10:00:00.000Z'
    WHERE id = ?
  `).run(first.attempt.id);

  const recovered = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "after-orphaned-stale",
    content: "Second prompt.",
    practiceContext: [],
  });

  assert.equal(recovered.state, "created");
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT status, error_code FROM ai_chat_messages WHERE id = ?
  `).get(first.assistant.id) }, {
    status: "failed",
    error_code: "generation_interrupted",
  });
});

test("beginTurn recovers its freshly committed turn after an ambiguous D1 response", async (t) => {
  const { database, repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const input = {
    clientMessageId: "ambiguous-create",
    content: "Practice run.",
    practiceContext: [],
  };
  const fault = database.faults.loseResponseWhen(
    "SELECT 1 FROM ai_chat_assistant_attempts WHERE chat_id = ? AND status = 'pending'",
    chat.id,
  );

  const recovered = await repository.beginTurn("user-a", chat.id, input);
  assert.equal(fault.hits, 1);
  assert.equal(recovered.state, "created");
  assert.equal(recovered.assistant.status, "pending");
  assert.equal(recovered.attempt.status, "pending");
  assert.equal(recovered.attempt.attemptNumber, 1);

  // The saved word "run" earns exactly one credit, including when the client retries.
  const credits = sqlite.prepare("SELECT count(*) AS n FROM progress_chat_words WHERE user_id = 'user-a'");
  assert.equal(credits.get().n, 1);
  const replay = await repository.beginTurn("user-a", chat.id, input);
  assert.deepEqual(replay, { ...recovered, state: "existing" });
  assert.deepEqual(sqlite.prepare("SELECT id FROM ai_chat_messages WHERE chat_id = ? ORDER BY sequence")
    .all(chat.id).map(row => row.id), [recovered.user.id, recovered.assistant.id]);
  assert.deepEqual(sqlite.prepare("SELECT id FROM ai_chat_assistant_attempts WHERE chat_id = ?")
    .all(chat.id).map(row => row.id), [recovered.attempt.id]);
  assert.equal(credits.get().n, 1);
});

test("beginTurn keeps the turn when recording vocabulary credit fails", async (t) => {
  const { database, repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const warn = t.mock.method(console, "warn", () => {});
  database.faults.beforeSql = "INSERT INTO progress_chat_words";
  const turn = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "missing-credit", content: "Practice run.", practiceContext: [],
  });
  assert.equal(database.faults.beforeSql, null);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(turn.state, "created");
  assert.equal(turn.attempt.status, "pending");
  assert.equal((await repository.getChat("user-a", chat.id)).messages.length, 2);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM progress_chat_words").get().n, 0);
});
