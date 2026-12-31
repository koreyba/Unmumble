import assert from "node:assert/strict";
import test from "node:test";
import { toUIMessageStream } from "ai";
import * as generationModule from "../lib/ai-chat/generation.ts";
import { createHarness } from "./helpers/chat-generation.mjs";

test("browser stream exposes only assistant text and stable public failures", async () => {
  const harness = createHarness();
  harness.input.previewText = true;
  const privateChunks = [
    { type: "start" },
    {
      type: "start-step",
      request: { body: "PRIVATE_PROVIDER_REQUEST" },
      warnings: [{ type: "other", message: "PRIVATE_WARNING" }],
    },
    {
      type: "error",
      error: new Error("PRIVATE_PROVIDER_ERROR_BODY"),
    },
    {
      type: "tool-call",
      toolCallId: "PRIVATE_TOOL_CALL_ID",
      toolName: "list_phrases",
      input: { query: "PRIVATE_VOCABULARY_QUERY" },
    },
    {
      type: "tool-result",
      toolCallId: "PRIVATE_TOOL_CALL_ID",
      toolName: "list_phrases",
      input: { query: "PRIVATE_VOCABULARY_QUERY" },
      output: { entries: [{ text: "PRIVATE_VOCABULARY_RESULT" }] },
    },
    {
      type: "text-start",
      id: "text-1",
      providerMetadata: { openrouter: { trace: "PRIVATE_PROVIDER_METADATA" } },
    },
    {
      type: "text-delta",
      id: "text-1",
      text: "Safe answer",
      providerMetadata: { openrouter: { trace: "PRIVATE_PROVIDER_METADATA" } },
    },
    {
      type: "text-end",
      id: "text-1",
      providerMetadata: { openrouter: { trace: "PRIVATE_PROVIDER_METADATA" } },
    },
    {
      type: "finish-step",
      response: { id: "PRIVATE_RESPONSE_ID", modelId: "private/model", timestamp: new Date(0) },
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      performance: {},
      finishReason: "stop",
      rawFinishReason: "PRIVATE_FINISH_REASON",
      providerMetadata: { openrouter: { trace: "PRIVATE_PROVIDER_METADATA", usage: { cost: 0.12345678 } } },
    },
    {
      type: "finish",
      finishReason: "stop",
      rawFinishReason: "PRIVATE_FINISH_REASON",
      totalUsage: {
        inputTokens: 1,
        inputTokenDetails: {
          noCacheTokens: 1,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        outputTokens: 1,
        outputTokenDetails: { textTokens: 1, reasoningTokens: 0 },
        totalTokens: 2,
        raw: { private: "PRIVATE_RAW_USAGE", cost: 0.12345678 },
      },
    },
  ];
  const dependencies = (source) => ({
    scheduleTimeout: harness.dependencies.scheduleTimeout,
    clearScheduledTimeout: harness.dependencies.clearScheduledTimeout,
    streamText(options) {
      harness.calls.streamText = options;
      return {
        stream: new ReadableStream({
          async start(controller) {
            for (const chunk of source) {
              controller.enqueue(chunk);
              if (chunk.type === "error") await options.onError(chunk);
            }
            await options.onEnd({ finishReason: "stop", usage: {}, steps: [{ text: "Safe answer" }] });
            controller.close();
          },
        }),
      };
    },
    toUIMessageStream,
  });

  const read = async (source) => {
    const stream = generationModule.startAiChatGeneration(harness.input, dependencies(source));
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return JSON.stringify(chunks);
  };
  const failed = await read(privateChunks);
  assert.match(failed, /provider_failed/u);
  assert.doesNotMatch(failed, /Safe answer/u);
  const completed = await read(privateChunks.filter(chunk => chunk.type !== "error"));
  assert.match(completed, /Safe answer/u);
  const serialized = failed + completed;
  for (const privateValue of [
    "PRIVATE_PROVIDER_REQUEST",
    "PRIVATE_WARNING",
    "PRIVATE_PROVIDER_ERROR_BODY",
    "PRIVATE_TOOL_CALL_ID",
    "PRIVATE_VOCABULARY_QUERY",
    "PRIVATE_VOCABULARY_RESULT",
    "PRIVATE_PROVIDER_METADATA",
    "PRIVATE_RESPONSE_ID",
    "PRIVATE_FINISH_REASON",
    "PRIVATE_RAW_USAGE",
    "12345678",
    "providerMetadata",
    "tool-input-available",
    "tool-output-available",
  ]) {
    assert.doesNotMatch(serialized, new RegExp(privateValue, "u"));
  }
});
