import assert from "node:assert/strict";
import test from "node:test";
import { toUIMessageStream } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { AI_CHAT_LIMITS } from "../lib/ai-chat/contracts.ts";

const generationModule = await import("../lib/ai-chat/generation.ts").catch(() => ({}));
const runtimeModule = await import("../lib/ai-chat/runtime.ts").catch(() => ({}));

function createHarness() {
  const providerStream = new ReadableStream();
  const uiStream = new ReadableStream();
  const calls = {};
  const model = { provider: "openrouter", modelId: "configured/model" };
  const abortSignal = new AbortController().signal;
  const input = {
    prompt: {
      id: "unmumble.vocabulary-practice",
      version: "1",
      system: "server system",
      messages: [
        { role: "assistant", content: "Canonical history" },
        { role: "user", content: "Canonical current message" },
      ],
    },
    pendingAssistant: { id: "assistant-stable-id" },
    runtime: {
      model,
      provenance: { provider: "openrouter", model: "configured/model" },
      timeout: {
        firstChunkMs: 20_000,
        chunkMs: 20_000,
        toolMs: 15_000,
      },
      maxOutputTokens: AI_CHAT_LIMITS.outputTokens,
      normalizeTelemetry: () => ({
        routedProviders: [],
        cost: null,
        upstreamInferenceCost: null,
      }),
      mapFailure: (error) => {
        if (error?.name === "TimeoutError") {
          return { code: "provider_timeout", status: 504 };
        }
        if (error?.statusCode === 429) {
          return { code: "provider_rate_limited", status: 429 };
        }
        return { code: "provider_failed", status: 502 };
      },
    },
    tools: {
      list_phrases: { description: "read vocabulary" },
    },
    abortSignal,
    repository: {
      completePendingAssistant: async (completion) => {
        calls.completions ||= [];
        calls.completions.push(completion);
        return true;
      },
      failPendingAssistant: async (failure) => {
        calls.failures ||= [];
        calls.failures.push(failure);
      },
    },
  };
  const dependencies = {
    now: () => calls.now ?? 1_000,
    scheduleTimeout(callback, milliseconds) {
      const timer = {
        milliseconds,
        cleared: false,
        fire() {
          if (!timer.cleared) callback();
        },
      };
      calls.timers ||= [];
      calls.timers.push(timer);
      return timer;
    },
    clearScheduledTimeout(timer) {
      timer.cleared = true;
    },
    wrapLanguageModel(options) {
      calls.wrapLanguageModel = options;
      calls.wrappedModel = { provider: "wrapped", modelId: "wrapped/model" };
      return calls.wrappedModel;
    },
    streamText(options) {
      calls.streamText = {
        ...options,
        // The SDK event also has the text of the last step. The tests below set only that.
        onEnd: ({ text, steps = [], ...event }) => options.onEnd({
          ...event,
          steps: steps.length ? [...steps.slice(0, -1), { text, ...steps.at(-1) }] : [{ text }],
        }),
      };
      return { stream: providerStream };
    },
    toUIMessageStream(options) {
      calls.toUIMessageStream = options;
      return uiStream;
    },
  };
  return { calls, dependencies, input, model, providerStream, uiStream };
}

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

test("onEnd persists the routed model and only privacy-safe aggregate telemetry", async () => {
  const harness = createHarness();
  harness.input.runtime.provenance.model = "@preset/free-unmubme-test";
  harness.input.runtime.normalizeTelemetry = runtimeModule.extractAiChatOpenRouterTelemetry;
  generationModule.startAiChatGeneration(harness.input, harness.dependencies);

  await harness.calls.streamText.onEnd({
    text: "  First line\r\nSecond line  ",
    finishReason: "stop",
    model: {
      provider: "openrouter.chat",
      modelId: "configured/model",
    },
    usage: {
      inputTokens: 12,
      outputTokens: 7,
      totalTokens: 19,
      raw: { secret: "upstream-private-usage" },
      inputTokenDetails: { cacheReadTokens: 2 },
      outputTokenDetails: { reasoningTokens: 3 },
    },
    providerMetadata: { openrouter: { private: "upstream-private-metadata" } },
    steps: [
      {
        providerMetadata: {
          openrouter: {
            provider: "Google",
            usage: {
              cost: 0.001,
              costDetails: { upstreamInferenceCost: 0.0005 },
              private: "upstream-private-step-usage",
            },
            reasoning_details: [{ text: "upstream-private-reasoning" }],
          },
        },
        toolCalls: [{ input: "upstream-private-tool-argument" }],
      },
      {
        providerMetadata: {
          openrouter: {
            provider: "Fireworks AI",
            usage: {
              cost: 0.003,
              costDetails: { upstreamInferenceCost: 0.002 },
            },
          },
        },
      },
    ],
    finalStep: {
      response: {
        modelId: "  actual/routed-model  ",
        body: "upstream-private-response-body",
      },
    },
  });

  assert.deepEqual(harness.calls.completions, [
    {
      assistantId: "assistant-stable-id",
      text: "First line\nSecond line",
      provider: "openrouter",
      model: "actual/routed-model",
      usage: {
        inputTokens: 12,
        outputTokens: 7,
        totalTokens: 19,
        configuredModel: "@preset/free-unmubme-test",
        promptId: "unmumble.vocabulary-practice",
        promptVersion: "1",
        routedProviders: ["Google", "Fireworks AI"],
        cost: 0.004,
        upstreamInferenceCost: 0.0025,
      },
      terminal: {
        elapsedMs: 0,
        finishReason: "stop",
        stepCount: 2,
        toolCallCount: 1,
        outputCharacters: 22,
      },
    },
  ]);
  assert.equal(harness.calls.failures, undefined);
  assert.equal(JSON.stringify(harness.calls.completions).includes("upstream-private"), false);
});

test("generation delegates telemetry and failure mapping to the configured provider adapter", async () => {
  const harness = createHarness();
  const adapterCalls = [];
  harness.input.runtime.normalizeTelemetry = (steps) => {
    adapterCalls.push({ type: "telemetry", steps });
    return {
      routedProviders: ["Adapter route"],
      cost: 0.012,
      upstreamInferenceCost: 0.01,
    };
  };
  harness.input.runtime.mapFailure = (error) => {
    adapterCalls.push({ type: "failure", error });
    return { code: "provider_rate_limited", status: 429 };
  };
  generationModule.startAiChatGeneration(harness.input, harness.dependencies);
  const steps = [{ providerMetadata: { vendor: { opaque: true } } }];

  await harness.calls.streamText.onEnd({
    text: "Provider-neutral answer",
    finishReason: "stop",
    usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
    steps,
    finalStep: { response: { modelId: "adapter/routed-model" } },
  });
  await harness.calls.streamText.onError({ error: new Error("opaque provider failure") });

  assert.equal(adapterCalls[0].type, "telemetry");
  assert.deepEqual(adapterCalls[0].steps[0].providerMetadata, steps[0].providerMetadata);
  assert.equal(adapterCalls[1].type, "failure");
  assert.deepEqual(harness.calls.completions[0].usage, {
    inputTokens: 2,
    outputTokens: 3,
    totalTokens: 5,
    configuredModel: "configured/model",
    promptId: "unmumble.vocabulary-practice",
    promptVersion: "1",
    routedProviders: ["Adapter route"],
    cost: 0.012,
    upstreamInferenceCost: 0.01,
  });
});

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
