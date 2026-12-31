import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("cancellation recovers a lost commit response and wins against an in-flight provider write", async (t) => {
  const { database, repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "stop-race", content: "Try.", practiceContext: [],
  });
  const lost = database.faults.loseResponseWhen(
    "SELECT 1 FROM ai_chat_assistant_attempts WHERE id = ? AND error_code = 'generation_cancelled'",
    started.attempt.id,
  );
  let cancelled;
  database.faults.interleave = {
    marker: "UPDATE ai_chat_messages",
    action: async () => {
      cancelled = await repository.cancelTurn("user-a", chat.id, "stop-race");
    },
  };
  const late = await repository.finishTurn("user-a", chat.id, "stop-race", {
    attemptId: started.attempt.id, content: "Late.", provider: "test", model: "test/model",
  });
  assert.equal(lost.hits, 1);
  assert.equal(cancelled.attempt.errorCode, "generation_cancelled");
  assert.deepEqual(late, cancelled);
  assert.deepEqual(await repository.cancelTurn("user-a", chat.id, "stop-race"), cancelled);
});

test("cancelling an active owned turn immediately persists a retryable terminal state", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "cancel-active",
    content: "Give me a long answer.",
    practiceContext: [],
  });

  const cancelled = await repository.cancelTurn("user-a", chat.id, "cancel-active");

  assert.equal(cancelled.assistant.status, "failed");
  assert.equal(cancelled.assistant.errorCode, "generation_cancelled");
  assert.equal(cancelled.attempt.id, started.attempt.id);
  assert.equal(cancelled.attempt.status, "failed");
  assert.equal(cancelled.attempt.errorCode, "generation_cancelled");
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT attempts.status AS attempt_status, attempts.error_code AS attempt_error,
      messages.status AS message_status, messages.error_code AS message_error
    FROM ai_chat_assistant_attempts AS attempts
    JOIN ai_chat_messages AS messages ON messages.id = attempts.assistant_message_id
    WHERE attempts.id = ?
  `).get(started.attempt.id) }, {
    attempt_status: "failed",
    attempt_error: "generation_cancelled",
    message_status: "failed",
    message_error: "generation_cancelled",
  });
});

test("explicit cancellation terminalizes a still-pending turn even after its lease elapsed", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "cancel-expired-lease",
    content: "Keep working.",
    practiceContext: [],
  });
  sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts
    SET lease_expires_at = '2026-08-29T10:00:00.000Z'
    WHERE id = ?
  `).run(started.attempt.id);

  const cancelled = await repository.cancelTurn(
    "user-a",
    chat.id,
    "cancel-expired-lease",
  );

  assert.equal(cancelled.assistant.status, "failed");
  assert.equal(cancelled.assistant.errorCode, "generation_cancelled");
  assert.equal(cancelled.attempt.status, "failed");
  assert.equal(cancelled.attempt.errorCode, "generation_cancelled");
});

test("turn cancellation is idempotent and preserves an already terminal result", async (t) => {
  const { repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const cancelledStart = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "cancel-replay",
    content: "Stop this.",
    practiceContext: [],
  });
  const first = await repository.cancelTurn("user-a", chat.id, "cancel-replay");
  const replay = await repository.cancelTurn("user-a", chat.id, "cancel-replay");
  assert.deepEqual(replay, first);

  const completedStart = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "cancel-after-complete",
    content: "Finish this.",
    practiceContext: [],
  });
  const completed = await repository.finishTurn(
    "user-a",
    chat.id,
    "cancel-after-complete",
    {
      attemptId: completedStart.attempt.id,
      content: "Finished.",
      provider: "openrouter",
      model: "test/model",
    },
  );
  assert.deepEqual(
    await repository.cancelTurn("user-a", chat.id, "cancel-after-complete"),
    completed,
  );

  const failedStart = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "cancel-after-failure",
    content: "This will fail.",
    practiceContext: [],
  });
  const failed = await repository.failTurn(
    "user-a",
    chat.id,
    "cancel-after-failure",
    "provider_failed",
    failedStart.attempt.id,
  );
  assert.deepEqual(
    await repository.cancelTurn("user-a", chat.id, "cancel-after-failure"),
    failed,
  );
  assert.equal(cancelledStart.attempt.status, "pending");
});

test("explicit Stop may relabel only a transport interruption as user cancellation", async (t) => {
  const { repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const interruptedStart = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "stop-after-disconnect",
    content: "Keep working.",
    practiceContext: [],
  });
  await repository.failTurn(
    "user-a",
    chat.id,
    "stop-after-disconnect",
    "generation_interrupted",
    interruptedStart.attempt.id,
    { termination: "transport_disconnected" },
  );

  const cancelled = await repository.cancelTurn(
    "user-a",
    chat.id,
    "stop-after-disconnect",
  );
  assert.equal(cancelled.assistant.errorCode, "generation_cancelled");
  assert.equal(cancelled.attempt.errorCode, "generation_cancelled");

  const providerStart = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "stop-after-provider-failure",
    content: "This will fail.",
    practiceContext: [],
  });
  const providerFailure = await repository.failTurn(
    "user-a",
    chat.id,
    "stop-after-provider-failure",
    "provider_failed",
    providerStart.attempt.id,
  );
  assert.deepEqual(
    await repository.cancelTurn("user-a", chat.id, "stop-after-provider-failure"),
    providerFailure,
  );
});

test("late generation callbacks cannot overwrite an explicitly cancelled attempt", async (t) => {
  const { repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "cancel-fences-callbacks",
    content: "Stop before completion.",
    practiceContext: [],
  });
  const cancelled = await repository.cancelTurn(
    "user-a",
    chat.id,
    "cancel-fences-callbacks",
  );

  const lateCompletion = await repository.finishTurn(
    "user-a",
    chat.id,
    "cancel-fences-callbacks",
    {
      attemptId: started.attempt.id,
      content: "Too late.",
      provider: "openrouter",
      model: "test/model",
    },
  );
  const lateFailure = await repository.failTurn(
    "user-a",
    chat.id,
    "cancel-fences-callbacks",
    "provider_failed",
    started.attempt.id,
  );

  assert.deepEqual(lateCompletion, cancelled);
  assert.deepEqual(lateFailure, cancelled);
});

test("turn cancellation is owner scoped and hides missing turns", async (t) => {
  const { repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "owned-cancel",
    content: "Private turn.",
    practiceContext: [],
  });

  await assert.rejects(
    repository.cancelTurn("user-b", chat.id, "owned-cancel"),
    hasCode("not_found"),
  );
  await assert.rejects(
    repository.cancelTurn("user-a", chat.id, "missing-turn"),
    hasCode("not_found"),
  );
});
