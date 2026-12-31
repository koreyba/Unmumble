import assert from "node:assert/strict";
import test from "node:test";
import * as generationModule from "../lib/ai-chat/generation.ts";
import { createHarness } from "./helpers/chat-generation.mjs";

test("consumer disconnect marks the pending assistant interrupted, not user-cancelled", async () => {
  const harness = createHarness();
  const stream = generationModule.startAiChatGeneration(harness.input, harness.dependencies);

  await stream.cancel("browser disconnected");

  assert.deepEqual(harness.calls.failures, [
    {
      assistantId: "assistant-stable-id",
      errorCode: "generation_interrupted",
      terminal: { elapsedMs: 0, termination: "transport_disconnected" },
    },
  ]);
});

test("source abort during consumer disconnect preserves the transport interruption cause", async () => {
  const harness = createHarness();
  harness.dependencies.toUIMessageStream = () => new ReadableStream({
    cancel() {
      return harness.calls.streamText.onAbort({ steps: [] });
    },
  });
  const stream = generationModule.startAiChatGeneration(harness.input, harness.dependencies);

  await stream.cancel("browser disconnected");

  assert.deepEqual(harness.calls.failures, [{
    assistantId: "assistant-stable-id",
    errorCode: "generation_interrupted",
    terminal: {
      elapsedMs: 0,
      stepCount: 0,
      toolCallCount: 0,
      termination: "transport_disconnected",
    },
  }]);
});

test("consumer disconnect is persisted before a stalled upstream cancellation returns", async () => {
  const harness = createHarness();
  let releaseSourceCancel;
  harness.dependencies.toUIMessageStream = () => new ReadableStream({
    cancel() {
      return new Promise((resolve) => {
        releaseSourceCancel = resolve;
      });
    },
  });
  const stream = generationModule.startAiChatGeneration(harness.input, harness.dependencies);

  const cancellation = stream.cancel("browser disconnected");
  await Promise.resolve();

  assert.deepEqual(harness.calls.failures, [{
    assistantId: "assistant-stable-id",
    errorCode: "generation_interrupted",
    terminal: { elapsedMs: 0, termination: "transport_disconnected" },
  }]);
  releaseSourceCancel();
  await cancellation;
});
