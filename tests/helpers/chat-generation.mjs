import { AI_CHAT_LIMITS } from "../../lib/ai-chat/contracts.ts";

export function createHarness() {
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
        // The SDK event also has the text of the last step. Some cases supply only that field.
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
