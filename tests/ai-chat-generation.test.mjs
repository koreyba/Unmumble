import assert from "node:assert/strict";
import test from "node:test";
import * as generationModule from "../lib/ai-chat/generation.ts";
import { createHarness } from "./helpers/chat-generation.mjs";

test("generation streams only canonical server prompt with a stable assistant id", () => {
  const harness = createHarness();

  const result = generationModule.startAiChatGeneration(
    harness.input,
    harness.dependencies,
  );

  assert.notEqual(result, harness.uiStream);
  assert.deepEqual(
    Object.keys(harness.calls.streamText).sort(),
    [
      "abortSignal",
      "maxOutputTokens",
      "maxRetries",
      "messages",
      "model",
      "onAbort",
      "onChunk",
      "onEnd",
      "onError",
      "prepareStep",
      "stopWhen",
      "system",
      "timeout",
      "tools",
    ],
  );
  assert.deepEqual(
    {
      model: harness.calls.streamText.model,
      system: harness.calls.streamText.system,
      messages: harness.calls.streamText.messages,
      maxOutputTokens: harness.calls.streamText.maxOutputTokens,
      timeout: harness.calls.streamText.timeout,
      maxRetries: harness.calls.streamText.maxRetries,
      tools: harness.calls.streamText.tools,
    },
    {
      model: harness.model,
      system: "server system",
      messages: harness.input.prompt.messages,
      maxOutputTokens: 20_000,
      timeout: {
        firstChunkMs: 20_000,
        chunkMs: 20_000,
        toolMs: 15_000,
      },
      maxRetries: 0,
      tools: harness.input.tools,
    },
  );
  assert.notEqual(harness.calls.streamText.abortSignal, harness.input.abortSignal);
  assert.equal(harness.calls.streamText.abortSignal.aborted, false);
  assert.equal(typeof harness.calls.streamText.stopWhen, "function");
  assert.deepEqual(harness.calls.streamText.prepareStep({
    stepNumber: 2,
    steps: [{ toolCalls: [{}] }],
  }), undefined);
  assert.deepEqual(harness.calls.streamText.prepareStep({
    stepNumber: 2,
    steps: [{ toolCalls: Array(6).fill({}) }],
  }), {
    activeTools: [],
    toolChoice: "none",
  });
  assert.deepEqual(harness.calls.streamText.prepareStep({ stepNumber: 4, steps: [] }), undefined);
  assert.deepEqual(harness.calls.streamText.prepareStep({ stepNumber: 5 }), {
    activeTools: [],
    toolChoice: "none",
  });
  assert.notEqual(harness.calls.toUIMessageStream.stream, harness.providerStream);
  assert.equal(harness.calls.toUIMessageStream.stream instanceof ReadableStream, true);
  assert.equal(harness.calls.toUIMessageStream.generateMessageId(), "assistant-stable-id");
  assert.equal(
    harness.calls.toUIMessageStream.onError(new Error("secret upstream body")),
    "provider_failed",
  );
  assert.equal(
    harness.calls.toUIMessageStream.onError(
      new DOMException("private timeout detail", "TimeoutError"),
    ),
    "provider_timeout",
  );
  assert.equal(
    harness.calls.toUIMessageStream.onError(
      Object.assign(new Error("private quota detail"), { statusCode: 429 }),
    ),
    "provider_rate_limited",
  );
  assert.equal(harness.calls.toUIMessageStream.sendReasoning, false);
  assert.equal(harness.calls.toUIMessageStream.sendSources, false);
});

test("initial provider silence times out, while the first semantic chunk disarms that deadline", async () => {
  const silentHarness = createHarness();
  generationModule.startAiChatGeneration(silentHarness.input, silentHarness.dependencies);

  assert.equal(silentHarness.calls.timers.length, 1);
  assert.equal(silentHarness.calls.timers[0].milliseconds, 20_000);
  silentHarness.calls.timers[0].fire();
  assert.equal(silentHarness.calls.streamText.abortSignal.aborted, true);
  assert.equal(silentHarness.calls.streamText.abortSignal.reason.name, "TimeoutError");

  const activeHarness = createHarness();
  generationModule.startAiChatGeneration(activeHarness.input, activeHarness.dependencies);
  await activeHarness.calls.streamText.onChunk({
    chunk: { type: "text-delta", id: "provider-text", text: "active" },
  });
  assert.equal(activeHarness.calls.timers[0].cleared, true);
  activeHarness.calls.timers[0].fire();
  assert.equal(activeHarness.calls.streamText.abortSignal.aborted, false);
});
