import assert from "node:assert/strict";
import test from "node:test";
import * as generationModule from "../lib/ai-chat/generation.ts";
import { createHarness } from "./helpers/chat-generation.mjs";

test("the model chooses tools without regex routing, forced tool choice, or retry middleware", () => {
  const harness = createHarness();
  harness.input.prompt.messages.at(-1).content = "Добавь их в словарь.";
  generationModule.startAiChatGeneration(harness.input, harness.dependencies);

  assert.equal(harness.calls.streamText.model, harness.model);
  assert.equal(harness.calls.wrapLanguageModel, undefined);
  assert.equal(
    harness.calls.streamText.prepareStep({ stepNumber: 0, steps: [] }),
    undefined,
  );
});

test("lookups can be chained up to a hard step limit", async () => {
  const harness = createHarness();
  generationModule.startAiChatGeneration(harness.input, harness.dependencies);
  const step = (output = { ok: true, items: [] }) => {
    const result = { type: "tool-result", toolCallId: "read-call", toolName: "list_phrases", output };
    return {
      toolCalls: [{ toolCallId: "read-call", toolName: "list_phrases" }],
      toolResults: [result],
      content: [result],
    };
  };
  const { stopWhen } = harness.calls.streamText;

  assert.equal(await stopWhen({ steps: Array.from({ length: 5 }, () => step()) }), false);
  assert.equal(await stopWhen({ steps: Array.from({ length: 6 }, () => step()) }), true);
});

test("the model can recover from a refused call and from invalid input", async () => {
  for (const part of [
    {
      type: "tool-result",
      toolCallId: "rejected",
      toolName: "get_phrase",
      output: { ok: false, error: "tool_rejected", message: "Phrase not found." },
    },
    {
      type: "tool-error",
      toolCallId: "invalid",
      toolName: "delete_phrases",
      dynamic: true,
      error: "Invalid input for tool",
    },
  ]) {
    const harness = createHarness();
    generationModule.startAiChatGeneration(harness.input, harness.dependencies);
    const steps = [{ toolCalls: [{}], toolResults: [], content: [part] }];
    assert.equal(await harness.calls.streamText.stopWhen({ steps }), false);
    await harness.calls.streamText.onEnd({
      text: "That card is not in your list.",
      finishReason: "stop",
      usage: {},
      steps: [...steps, { toolCalls: [], content: [] }],
      finalStep: { response: { modelId: "configured/model" } },
    });
    assert.equal(harness.calls.failures, undefined);
    assert.equal(harness.calls.completions.length, 1);
  }
});

test("text written next to a tool call is saved with the final text", async () => {
  const harness = createHarness();
  generationModule.startAiChatGeneration(harness.input, harness.dependencies);
  await harness.calls.streamText.onEnd({
    finishReason: "stop",
    usage: {},
    steps: [{ text: "Correct! Next: wanna?\n", toolCalls: [{}] }, { text: "" }, { text: "Recorded." }],
    finalStep: { response: { modelId: "configured/model" } },
  });
  assert.equal(harness.calls.completions[0].text, "Correct! Next: wanna?\n\nRecorded.");
});

test("tool timeout and failure results stop terminally with exact stable codes", async () => {
  for (const [toolPart, expectedCode] of [
    [
      {
        type: "tool-error",
        toolCallId: "timeout-call",
        toolName: "list_phrases",
        error: new DOMException("Tool timeout of 15000ms exceeded", "TimeoutError"),
      },
      "tool_timeout",
    ],
    [
      {
        type: "tool-error",
        toolCallId: "failed-call",
        toolName: "delete_phrases",
        error: new Error("private D1 failure"),
      },
      "tool_failed",
    ],
    [
      {
        type: "tool-result",
        toolCallId: "rejected-call",
        toolName: "delete_phrases",
        output: { ok: false, error: "operation_failed" },
      },
      "tool_failed",
    ],
  ]) {
    const harness = createHarness();
    generationModule.startAiChatGeneration(harness.input, harness.dependencies);
    const step = {
      toolCalls: [{ toolCallId: toolPart.toolCallId, toolName: toolPart.toolName }],
      toolResults: toolPart.type === "tool-result" ? [toolPart] : [],
      content: [toolPart],
    };

    assert.equal(await harness.calls.streamText.stopWhen({ steps: [step] }), true);
    await harness.calls.streamText.onEnd({
      text: "Must not continue after a tool failure.",
      finishReason: "tool-calls",
      usage: {},
      steps: [step],
      finalStep: { response: { modelId: "configured/model" } },
    });

    assert.equal(harness.calls.completions, undefined);
    assert.deepEqual(harness.calls.failures, [{
      assistantId: "assistant-stable-id",
      errorCode: expectedCode,
      terminal: {
        elapsedMs: 0,
        finishReason: "tool-calls",
        stepCount: 1,
        toolCallCount: 1,
        outputCharacters: 39,
      },
    }]);
    assert.equal(JSON.stringify(harness.calls.failures).includes("private D1"), false);
  }
});
