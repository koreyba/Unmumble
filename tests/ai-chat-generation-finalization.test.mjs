import assert from "node:assert/strict";
import test from "node:test";
import * as generationModule from "../lib/ai-chat/generation.ts";
import { createHarness } from "./helpers/chat-generation.mjs";

test("onEnd marks an empty assistant response failed", async () => {
  const harness = createHarness();
  generationModule.startAiChatGeneration(harness.input, harness.dependencies);

  await harness.calls.streamText.onEnd({
    text: " \r\n ",
    finishReason: "stop",
    model: { provider: "openrouter", modelId: "configured/model" },
    usage: {},
  });

  assert.equal(harness.calls.completions, undefined);
  assert.deepEqual(harness.calls.failures, [
    {
      assistantId: "assistant-stable-id",
      errorCode: "empty_response",
      terminal: {
        elapsedMs: 0,
        finishReason: "stop",
        stepCount: 1,
        toolCallCount: 0,
        outputCharacters: 0,
      },
    },
  ]);
});

test("non-stop terminal reasons keep partial responses retryable", async () => {
  for (const finishReason of [
    "length",
    "content-filter",
    "tool-calls",
    "error",
    "other",
    "unknown",
  ]) {
    const harness = createHarness();
    generationModule.startAiChatGeneration(harness.input, harness.dependencies);

    await harness.calls.streamText.onEnd({
      text: "Partial answer",
      finishReason,
      usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
      steps: [{ toolCalls: [{ toolCallId: "private-call" }] }],
      finalStep: { response: { modelId: "configured/model" } },
    });

    assert.equal(harness.calls.completions, undefined);
    assert.deepEqual(harness.calls.failures, [{
      assistantId: "assistant-stable-id",
      errorCode: "response_incomplete",
      terminal: {
        elapsedMs: 0,
        finishReason,
        stepCount: 1,
        toolCallCount: 1,
        outputCharacters: 14,
      },
    }]);
    assert.equal(JSON.stringify(harness.calls.failures).includes("private-call"), false);
  }
});

test("onError and onAbort persist only stable failure codes", async () => {
  const providerHarness = createHarness();
  generationModule.startAiChatGeneration(
    providerHarness.input,
    providerHarness.dependencies,
  );
  await providerHarness.calls.streamText.onError({
    error: Object.assign(new Error("Bearer server-secret"), {
      responseBody: "private upstream body",
    }),
  });

  const rateLimitHarness = createHarness();
  generationModule.startAiChatGeneration(
    rateLimitHarness.input,
    rateLimitHarness.dependencies,
  );
  await rateLimitHarness.calls.streamText.onError({
    error: Object.assign(new Error("private quota detail"), { statusCode: 429 }),
  });

  const timeoutHarness = createHarness();
  generationModule.startAiChatGeneration(
    timeoutHarness.input,
    timeoutHarness.dependencies,
  );
  await timeoutHarness.calls.streamText.onError({
    error: new DOMException("private timeout detail", "TimeoutError"),
  });

  const abortHarness = createHarness();
  generationModule.startAiChatGeneration(abortHarness.input, abortHarness.dependencies);
  await abortHarness.calls.streamText.onAbort({ steps: [] });

  const cancelledHarness = createHarness();
  cancelledHarness.input.abortSignal = AbortSignal.abort("browser stopped");
  generationModule.startAiChatGeneration(cancelledHarness.input, cancelledHarness.dependencies);
  await cancelledHarness.calls.streamText.onAbort({ steps: [] });

  assert.deepEqual(providerHarness.calls.failures, [
    {
      assistantId: "assistant-stable-id",
      errorCode: "provider_failed",
      terminal: { elapsedMs: 0 },
    },
  ]);
  assert.deepEqual(rateLimitHarness.calls.failures, [
    {
      assistantId: "assistant-stable-id",
      errorCode: "provider_rate_limited",
      terminal: { elapsedMs: 0 },
    },
  ]);
  assert.deepEqual(timeoutHarness.calls.failures, [
    {
      assistantId: "assistant-stable-id",
      errorCode: "provider_timeout",
      terminal: { elapsedMs: 0 },
    },
  ]);
  assert.deepEqual(abortHarness.calls.failures, [
    {
      assistantId: "assistant-stable-id",
      errorCode: "provider_timeout",
      terminal: { elapsedMs: 0, stepCount: 0, toolCallCount: 0 },
    },
  ]);
  assert.deepEqual(cancelledHarness.calls.failures, [
    {
      assistantId: "assistant-stable-id",
      errorCode: "generation_interrupted",
      terminal: {
        elapsedMs: 0,
        stepCount: 0,
        toolCallCount: 0,
        termination: "transport_disconnected",
      },
    },
  ]);
  assert.equal(
    JSON.stringify([
      providerHarness.calls.failures,
      rateLimitHarness.calls.failures,
      timeoutHarness.calls.failures,
      abortHarness.calls.failures,
      cancelledHarness.calls.failures,
    ]).includes("private"),
    false,
  );
  assert.equal(JSON.stringify(providerHarness.calls.failures).includes("server-secret"), false);
});

test("terminal generation callbacks are idempotent", async () => {
  const failureHarness = createHarness();
  generationModule.startAiChatGeneration(
    failureHarness.input,
    failureHarness.dependencies,
  );
  await Promise.all([
    failureHarness.calls.streamText.onError({ error: new Error("provider failed") }),
    failureHarness.calls.streamText.onAbort({ steps: [] }),
    failureHarness.calls.streamText.onEnd({
      text: "",
      finishReason: "stop",
      model: { provider: "openrouter", modelId: "configured/model" },
      usage: {},
    }),
  ]);

  const completionHarness = createHarness();
  generationModule.startAiChatGeneration(
    completionHarness.input,
    completionHarness.dependencies,
  );
  const successfulEnd = {
    text: "Completed once",
    finishReason: "stop",
    model: { provider: "openrouter", modelId: "configured/model" },
    usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
  };
  await Promise.all([
    completionHarness.calls.streamText.onEnd(successfulEnd),
    completionHarness.calls.streamText.onEnd(successfulEnd),
    completionHarness.calls.streamText.onError({ error: new Error("late failure") }),
  ]);

  assert.deepEqual(failureHarness.calls.failures, [
    {
      assistantId: "assistant-stable-id",
      errorCode: "provider_failed",
      terminal: { elapsedMs: 0 },
    },
  ]);
  assert.equal(failureHarness.calls.completions, undefined);
  assert.equal(completionHarness.calls.completions.length, 1);
  assert.equal(completionHarness.calls.failures, undefined);
});

test("a failed terminal persistence attempt does not permanently latch the turn", async () => {
  const harness = createHarness();
  let attempts = 0;
  harness.input.repository.completePendingAssistant = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("temporary D1 failure");
  };
  generationModule.startAiChatGeneration(harness.input, harness.dependencies);
  const completion = {
    text: "Completed after persistence recovered",
    finishReason: "stop",
    model: { provider: "openrouter", modelId: "configured/model" },
    usage: {},
  };

  await assert.rejects(harness.calls.streamText.onEnd(completion));
  await harness.calls.streamText.onEnd(completion);
  assert.equal(attempts, 2);
});
