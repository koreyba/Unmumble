import assert from "node:assert/strict";
import test from "node:test";
import { createFixture } from "./helpers/learner-repositories.mjs";

test("finishTurn recovers its exact completion after an ambiguous D1 response", async (t) => {
  const { database, repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "ambiguous-finish",
    content: "Give me a sentence.",
    practiceContext: [],
  });
  const fault = database.faults.loseResponseWhen(
    "SELECT 1 FROM ai_chat_assistant_attempts WHERE id = ? AND status = 'complete'",
    started.attempt.id,
  );

  const recovered = await repository.finishTurn("user-a", chat.id, "ambiguous-finish", {
    attemptId: started.attempt.id,
    content: "I figured out the answer.",
    provider: "openrouter",
    model: "test/model",
    usage: { inputTokens: 12, outputTokens: 7 },
    terminal: {
      elapsedMs: 20_234,
      finishReason: "stop",
      stepCount: 3,
      toolCallCount: 2,
      rawError: "must not persist",
    },
  });

  assert.equal(fault.hits, 1);
  assert.equal(recovered.assistant.status, "complete");
  assert.equal(recovered.assistant.content, "I figured out the answer.");
  assert.equal(recovered.assistant.provider, "openrouter");
  assert.equal(recovered.assistant.model, "test/model");
  assert.deepEqual(recovered.assistant.usage, { inputTokens: 12, outputTokens: 7 });
  assert.equal(recovered.attempt.id, started.attempt.id);
  assert.equal(recovered.attempt.status, "complete");
  assert.deepEqual(recovered.attempt.terminal, {
    elapsedMs: 20_234,
    finishReason: "stop",
    stepCount: 3,
    toolCallCount: 2,
  });
});

test("reply quota and completion roll back together and settle once after a lost response", async (t) => {
  const { database, repository, sqlite } = createFixture(t, { replySlotId: "reply-1" });
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "charged", content: "Try.", practiceContext: [],
  });
  sqlite.prepare(`
    INSERT INTO ai_reply_slots (id, user_id, period, attempt_id, expires_at)
    VALUES ('reply-1', 'user-a', 1, ?, 1000)
  `).run(started.attempt.id);
  const finish = () => repository.finishTurn("user-a", chat.id, "charged", {
    attemptId: started.attempt.id, content: "Done.", provider: "test", model: "test/model",
  });
  const counters = "SELECT used FROM usage_counters WHERE user_id = 'user-a' AND metric = 'turns' AND period = 1";
  const slot = sqlite.prepare("SELECT attempt_id FROM ai_reply_slots WHERE id = 'reply-1'");
  database.faults.beforeSql = "DELETE FROM ai_reply_slots";
  await assert.rejects(finish(), /Simulated D1 statement failure/);
  assert.equal(sqlite.prepare(counters).get(), undefined);
  assert.equal(slot.get().attempt_id, started.attempt.id);
  assert.equal((await repository.getChat("user-a", chat.id)).messages.at(-1).status, "pending");
  assert.equal(sqlite.prepare("SELECT status FROM ai_chat_assistant_attempts WHERE id = ?")
    .get(started.attempt.id).status, "pending");

  const lost = database.faults.loseResponseWhen(counters);
  const completed = await finish();
  assert.equal(lost.hits, 1);
  assert.equal(completed.assistant.content, "Done.");
  assert.equal(completed.attempt.status, "complete");
  assert.deepEqual(await finish(), completed);
  assert.equal(slot.get(), undefined);
  assert.equal(sqlite.prepare(counters).get().used, 1);
});

test("chat detail exposes only normalized terminal telemetry for the latest attempt", async (t) => {
  const { repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "terminal-detail",
    content: "Write too much.",
    practiceContext: [],
  });
  await repository.failTurn(
    "user-a",
    chat.id,
    "terminal-detail",
    "response_incomplete",
    started.attempt.id,
    { finishReason: "length", elapsedMs: 12_345, rawError: "secret" },
  );

  const detail = await repository.getChat("user-a", chat.id);
  const assistant = detail.messages.find((message) => message.clientMessageId === "terminal-detail" && message.role === "assistant");
  assert.deepEqual(assistant.terminal, { finishReason: "length", elapsedMs: 12_345 });
  assert.equal(JSON.stringify(assistant).includes("secret"), false);
});

test("failed attempts retain configured provenance and recover an ambiguous commit", async (t) => {
  const { database, repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const configuredProvenance = {
    provider: "openrouter",
    model: "@preset/free-unmubme-test",
  };
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "ambiguous-failure",
    content: "Give me a sentence.",
    practiceContext: [],
    configuredProvenance,
  });
  assert.deepEqual(started.attempt.configuredProvenance, configuredProvenance);
  const fault = database.faults.loseResponseWhen(
    "SELECT 1 FROM ai_chat_assistant_attempts WHERE id = ? AND status = 'failed'",
    started.attempt.id,
  );

  const recovered = await repository.failTurn(
    "user-a",
    chat.id,
    "ambiguous-failure",
    "provider_rate_limited",
    started.attempt.id,
    {
      elapsedMs: 19_409,
      finishReason: "length",
      stepCount: 1,
      toolCallCount: 0,
      providerError: "must not persist",
    },
  );

  assert.equal(fault.hits, 1);
  assert.equal(recovered.assistant.status, "failed");
  assert.equal(recovered.assistant.errorCode, "provider_rate_limited");
  assert.equal(recovered.attempt.status, "failed");
  assert.equal(recovered.attempt.errorCode, "provider_rate_limited");
  assert.deepEqual(recovered.attempt.configuredProvenance, configuredProvenance);
  const failedAttemptRow = { ...sqlite.prepare(`
    SELECT configured_provider, configured_model, provider, model, error_code, terminal_json
    FROM ai_chat_assistant_attempts WHERE id = ?
  `).get(started.attempt.id) };
  assert.deepEqual({ ...failedAttemptRow, terminal_json: undefined }, {
    configured_provider: "openrouter",
    configured_model: "@preset/free-unmubme-test",
    provider: null,
    model: null,
    error_code: "provider_rate_limited",
    terminal_json: undefined,
  });
  assert.deepEqual(JSON.parse(failedAttemptRow.terminal_json), {
    elapsedMs: 19_409,
    stepCount: 1,
    toolCallCount: 0,
    finishReason: "length",
  });
});
