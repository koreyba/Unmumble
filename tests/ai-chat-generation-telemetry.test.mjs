import assert from "node:assert/strict";
import test from "node:test";
import * as generationModule from "../lib/ai-chat/generation.ts";
import * as runtimeModule from "../lib/ai-chat/runtime.ts";
import { createHarness } from "./helpers/chat-generation.mjs";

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
