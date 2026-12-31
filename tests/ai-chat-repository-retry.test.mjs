import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("failed turns retain the user row and retry the same assistant to completion", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const input = {
    clientMessageId: "retry-me",
    content: "Give me a sentence.",
    practiceContext: [{ text: "figure out", meaningMode: "all_saved" }],
  };
  const started = await repository.beginTurn("user-a", chat.id, input);

  const failed = await repository.failTurn(
    "user-a",
    chat.id,
    "retry-me",
    "provider_timeout",
    started.attempt.id,
  );
  assert.equal(failed.assistant.status, "failed");
  assert.equal(failed.assistant.errorCode, "provider_timeout");
  assert.equal(failed.user.content, input.content);
  const failedAgain = await repository.failTurn(
    "user-a",
    chat.id,
    "retry-me",
    "provider_timeout",
    failed.attempt.id,
  );
  assert.equal(failedAgain.assistant.id, started.assistant.id);

  const retry = await repository.beginTurn("user-a", chat.id, input);
  assert.equal(retry.state, "retrying");
  assert.equal(retry.assistant.id, started.assistant.id);
  assert.equal(retry.assistant.status, "pending");
  assert.equal(retry.assistant.errorCode, null);
  assert.equal(retry.attempt.attemptNumber, 2);
  assert.equal(started.attempt.status, "pending");

  const completed = await repository.finishTurn("user-a", chat.id, "retry-me", {
    attemptId: retry.attempt.id,
    content: "I figured out the answer.",
    provider: "openrouter",
    model: "test/model",
    usage: { inputTokens: 12, outputTokens: 7 },
  });
  assert.equal(completed.assistant.status, "complete");
  assert.equal(completed.assistant.content, "I figured out the answer.");
  assert.deepEqual(completed.assistant.usage, { inputTokens: 12, outputTokens: 7 });

  const duplicateFinish = await repository.finishTurn("user-a", chat.id, "retry-me", {
    attemptId: completed.attempt.id,
    content: "A late competing result.",
    provider: "other",
    model: "other/model",
    usage: null,
  });
  assert.equal(duplicateFinish.assistant.content, "I figured out the answer.");
  const lateFailure = await repository.failTurn(
    "user-a",
    chat.id,
    "retry-me",
    "provider_failed",
    completed.attempt.id,
  );
  assert.equal(lateFailure.assistant.status, "complete");
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM ai_chat_messages WHERE chat_id = ?").get(chat.id).count,
    2,
  );

  for (const action of [
    () => repository.finishTurn("user-b", chat.id, "retry-me", {
      attemptId: completed.attempt.id,
      content: "No.", provider: "openrouter", model: "test/model", usage: null,
    }),
    () => repository.failTurn(
      "user-b",
      chat.id,
      "retry-me",
      "provider_failed",
      completed.attempt.id,
    ),
  ]) {
    await assert.rejects(action(), hasCode("not_found"));
  }
});

test("retry recovers its freshly committed attempt after an ambiguous D1 response", async (t) => {
  const { database, repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const input = {
    clientMessageId: "ambiguous-retry",
    content: "Give me another sentence.",
    practiceContext: [],
  };
  const started = await repository.beginTurn("user-a", chat.id, input);
  await repository.failTurn(
    "user-a",
    chat.id,
    input.clientMessageId,
    "provider_timeout",
    started.attempt.id,
  );
  const fault = database.faults.loseResponseWhen(
    "SELECT 1 FROM ai_chat_assistant_attempts WHERE chat_id = ? AND attempt_number = 2",
    chat.id,
  );

  const recovered = await repository.beginTurn("user-a", chat.id, input);

  assert.equal(fault.hits, 1);
  assert.equal(recovered.state, "retrying");
  assert.equal(recovered.assistant.id, started.assistant.id);
  assert.equal(recovered.assistant.status, "pending");
  assert.equal(recovered.attempt.status, "pending");
  assert.equal(recovered.attempt.attemptNumber, 2);
});

test("stale pending turns recover for retry while fresh pending turns stay single-flight", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const input = {
    clientMessageId: "recover-me",
    content: "Give me a sentence.",
    practiceContext: [{ text: "run", meaningMode: "all_saved" }],
  };
  const started = await repository.beginTurn("user-a", chat.id, input);
  assert.equal((await repository.beginTurn("user-a", chat.id, input)).state, "existing");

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
  const recovered = await repository.beginTurn("user-a", chat.id, input);
  assert.equal(recovered.state, "retrying");
  assert.equal(recovered.assistant.id, started.assistant.id);
  assert.equal(recovered.assistant.status, "pending");
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT status, error_code, terminal_json
    FROM ai_chat_assistant_attempts WHERE id = ?
  `).get(started.attempt.id) }, {
    status: "expired",
    error_code: "generation_interrupted",
    terminal_json: '{"termination":"lease_expired"}',
  });
});

test("stale retry ignores terminal callbacks from the previous generation attempt", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const input = {
    clientMessageId: "fenced-retry",
    content: "Give me a sentence.",
    practiceContext: [{ text: "run", meaningMode: "all_saved" }],
  };
  const started = await repository.beginTurn("user-a", chat.id, input);
  const staleAttemptId = started.attempt.id;
  sqlite.prepare("UPDATE ai_chat_messages SET updated_at = ? WHERE id = ?")
    .run("2026-08-29T10:00:00.000Z", started.assistant.id);
  sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts
    SET lease_expires_at = '2026-08-29T10:00:00.000Z'
    WHERE id = ?
  `).run(staleAttemptId);
  const recovered = await repository.beginTurn("user-a", chat.id, input);

  const lateCompletion = await repository.finishTurn("user-a", chat.id, "fenced-retry", {
    attemptId: staleAttemptId,
    content: "Late answer from the stale attempt.",
    provider: "openrouter",
    model: "stale/model",
    usage: null,
  });
  assert.equal(lateCompletion.assistant.status, "pending");

  const lateFailure = await repository.failTurn(
    "user-a",
    chat.id,
    "fenced-retry",
    "provider_timeout",
    staleAttemptId,
  );
  assert.equal(lateFailure.assistant.status, "pending");

  const completed = await repository.finishTurn("user-a", chat.id, "fenced-retry", {
    attemptId: recovered.attempt.id,
    content: "Answer from the current attempt.",
    provider: "openrouter",
    model: "current/model",
    usage: null,
  });
  assert.equal(completed.assistant.status, "complete");
  assert.equal(completed.assistant.content, "Answer from the current attempt.");
});
