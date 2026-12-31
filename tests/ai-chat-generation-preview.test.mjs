import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import * as generationModule from "../lib/ai-chat/generation.ts";
import { createHarness } from "./helpers/chat-generation.mjs";

test("clients without preview support receive only the saved answer after provider filtering", async () => {
  for (const reason of ["content-filter", "length", "stop"]) {
    const harness = createHarness();
    harness.input.tools = {};
    harness.input.runtime.model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: convertArrayToReadableStream([
          { type: "text-start", id: "provider-id" },
          { type: "text-delta", id: "provider-id", delta: "  Example\r\n" },
          { type: "text-delta", id: "provider-id", delta: "answer.  " },
          { type: "text-end", id: "provider-id" },
          {
            type: "finish",
            finishReason: { unified: reason, raw: "private" },
            usage: { inputTokens: { total: 1 }, outputTokens: { total: 4 } },
          },
        ]),
      }),
    });

    const chunks = [];
    for await (const chunk of generationModule.startAiChatGeneration(harness.input)) {
      if (chunk.type === "text-delta") {
        assert.equal(harness.calls.completions?.[0]?.text, chunk.delta, "never preview uncommitted text");
      }
      chunks.push(chunk);
    }

    assert.equal(chunks[0].messageId, "assistant-stable-id");
    assert.equal(chunks.at(-1).finishReason, reason);
    if (reason === "stop") {
      assert.deepEqual(chunks.map(chunk => chunk.type), ["start", "text-start", "text-delta", "text-end", "finish"]);
      assert.equal(chunks[2].delta, "Example\nanswer.");
      assert.equal(chunks[1].id, chunks[2].id);
      assert.equal(chunks[2].id, chunks[3].id);
    } else {
      assert.deepEqual(chunks.map(chunk => chunk.type), ["start", "finish"]);
      assert.equal(harness.calls.completions, undefined);
      assert.equal(harness.calls.failures[0].errorCode, "response_incomplete");
      assert.doesNotMatch(JSON.stringify([chunks, harness.calls.failures]), /Example|answer\./u);
    }
  }
});

test("live clients receive text before provider finish, but only successful turns are saved", { timeout: 3000 }, async () => {
  for (const reason of ["stop", "content-filter", "length"]) {
    const harness = createHarness();
    harness.input.previewText = true;
    harness.input.tools = {};
    let source;
    const stream = new ReadableStream({ start(controller) { source = controller; } });
    harness.input.runtime.model = new MockLanguageModelV4({ doStream: async () => ({ stream }) });
    const reader = generationModule.startAiChatGeneration(harness.input).getReader();
    assert.equal((await reader.read()).value.messageId, "assistant-stable-id");
    const id = "private-provider-id";
    source.enqueue({ type: "text-start", id });
    source.enqueue({ type: "text-delta", id, delta: "  Example\r" });
    assert.deepEqual((await reader.read()).value, { type: "text-start", id: "text-1" });
    assert.deepEqual((await reader.read()).value, { type: "text-delta", id: "text-1", delta: "Example" });
    assert.equal(harness.calls.completions, undefined);
    source.enqueue({ type: "text-delta", id, delta: "\nanswer.  " });
    assert.equal((await reader.read()).value.delta, "\nanswer.");
    source.enqueue({ type: "text-end", id });
    source.enqueue({
      type: "finish", finishReason: { unified: reason, raw: "private" },
      usage: { inputTokens: { total: 1 }, outputTokens: { total: 4 } },
    });
    source.close();
    assert.deepEqual((await reader.read()).value, { type: "text-end", id: "text-1" });
    assert.equal((await reader.read()).value.finishReason, reason);
    assert.equal((await reader.read()).done, true);
    if (reason === "stop") {
      assert.equal(harness.calls.completions[0].text, "Example\nanswer.");
    } else {
      assert.equal(harness.calls.completions, undefined);
      assert.equal(harness.calls.failures[0].errorCode, "response_incomplete");
    }
  }
});

test("a split exercise fence waits for persistence and never repeats the streamed intro", async () => {
  for (const committed of [true, false]) {
    const harness = createHarness();
    harness.input.previewText = true;
    harness.input.tools = {};
    let saved;
    harness.input.repository.completePendingAssistant = async ({ text }) => {
      if (committed) saved = text;
      return committed;
    };
    const id = "private-text";
    const parts = ["Try this.", "\n\n`", "`", "`unmumble-v1\n", "exercise source\n```"];
    harness.input.runtime.model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: convertArrayToReadableStream([
          { type: "text-start", id },
          ...parts.map(delta => ({ type: "text-delta", id, delta })),
          { type: "text-end", id },
          { type: "finish", finishReason: { unified: "stop" },
            usage: { inputTokens: { total: 1 }, outputTokens: { total: 4 } } },
        ]),
      }),
    });
    const deltas = [];
    for await (const chunk of generationModule.startAiChatGeneration(harness.input)) {
      if (chunk.type === "text-delta") {
        if (chunk.delta.includes("`")) assert.equal(saved, parts.join(""));
        deltas.push(chunk.delta);
      }
      if (chunk.type === "finish") assert.equal(chunk.finishReason, committed ? "stop" : "error");
    }
    assert.deepEqual(deltas, committed ? [parts[0], parts.slice(1).join("")] : [parts[0]]);
  }
});

test("a filtered tool step prevents any text being saved even if the last step reports success", async () => {
  const harness = createHarness();
  generationModule.startAiChatGeneration(harness.input, harness.dependencies);
  const filtered = { text: "Filtered text", finishReason: "content-filter", toolCalls: [{}] };
  assert.equal(harness.calls.streamText.stopWhen({ steps: [filtered] }), true);
  await harness.calls.streamText.onEnd({
    finishReason: "stop",
    steps: [filtered, { text: "Final text", finishReason: "stop" }],
    usage: {},
  });
  assert.equal(harness.calls.completions, undefined);
  assert.equal(harness.calls.failures[0].errorCode, "response_incomplete");
});
