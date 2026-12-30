import {
  streamText,
  toUIMessageStream,
  type TextStreamPart,
  type ToolSet,
} from "ai";
import { AI_CHAT_ERROR_CODES, type AiChatErrorCode } from "./contracts.ts";
import type { AiChatPrompt } from "./prompts/vocabulary-practice.ts";
import { AI_CHAT_MAX_TOOL_CALLS_PER_TURN, AI_CHAT_MAX_TOOL_STEPS, TOOL_REJECTED } from "./tools.ts";
import {
  normalizeAiChatAssistantText,
  type AiChatRuntime,
} from "./runtime.ts";
import type { AiChatTerminalTelemetry } from "./terminal-telemetry.ts";

export type AiChatPendingAssistantTurn = {
  id: string;
};

export type AiChatGenerationUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  configuredModel: string;
  promptId: string;
  promptVersion: string;
  routedProviders: string[];
  cost: number | null;
  upstreamInferenceCost: number | null;
};

export type AiChatGenerationTerminalTelemetry = AiChatTerminalTelemetry & {
  elapsedMs: number;
};

export type AiChatGenerationRepository = {
  completePendingAssistant(input: {
    assistantId: string;
    text: string;
    provider: string;
    model: string;
    usage: AiChatGenerationUsage;
    terminal: AiChatGenerationTerminalTelemetry;
  }): Promise<boolean>;
  failPendingAssistant(input: {
    assistantId: string;
    errorCode: AiChatErrorCode;
    terminal: AiChatGenerationTerminalTelemetry;
  }): Promise<void>;
};

export type AiChatGenerationInput = {
  prompt: AiChatPrompt;
  pendingAssistant: AiChatPendingAssistantTurn;
  runtime: AiChatRuntime;
  tools: ToolSet;
  repository: AiChatGenerationRepository;
  previewText?: boolean;
  abortSignal?: AbortSignal;
};

type AiChatGenerationDependencies = {
  streamText: typeof streamText;
  toUIMessageStream: typeof toUIMessageStream;
  now?: () => number;
  scheduleTimeout?: typeof setTimeout;
  clearScheduledTimeout?: typeof clearTimeout;
};

const defaultDependencies: AiChatGenerationDependencies = {
  streamText,
  toUIMessageStream,
  scheduleTimeout: setTimeout,
  clearScheduledTimeout: clearTimeout,
};

type AiChatGenerationToolPart = {
  type?: unknown;
  output?: unknown;
  error?: unknown;
  /** Set by the AI SDK when the call never ran: unknown tool or input that fails its schema. */
  dynamic?: unknown;
};

type AiChatGenerationStep = {
  text?: string;
  finishReason?: string;
  toolCalls?: readonly unknown[];
  toolResults?: readonly AiChatGenerationToolPart[];
  content?: readonly AiChatGenerationToolPart[];
};


const PUBLIC_FINISH_REASONS = new Set([
  "stop",
  "length",
  "content-filter",
  "tool-calls",
  "error",
  "other",
  "unknown",
]);

function publicFinishReason(value: unknown) {
  return typeof value === "string" && PUBLIC_FINISH_REASONS.has(value)
    ? value
    : "unknown";
}

function providerToolCallCount(steps: readonly AiChatGenerationStep[] | undefined) {
  return (steps || []).reduce(
    (total, step) => total + (Array.isArray(step.toolCalls) ? step.toolCalls.length : 0),
    0,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toolParts(step: AiChatGenerationStep): AiChatGenerationToolPart[] {
  const content = Array.isArray(step.content)
    ? step.content.filter((part) => (
        part?.type === "tool-result" || part?.type === "tool-error"
      ))
    : [];
  return [
    ...content,
    ...(Array.isArray(step.toolResults) ? step.toolResults : []),
  ];
}

function errorIsTimeout(error: unknown, depth = 0): boolean {
  if (depth > 3 || !isRecord(error)) return false;
  if (error.name === "TimeoutError") return true;
  return errorIsTimeout(error.cause, depth + 1)
    || errorIsTimeout(error.reason, depth + 1);
}

function toolLoopFailure(steps: readonly AiChatGenerationStep[]): AiChatErrorCode | null {
  for (const step of steps) {
    if (step.finishReason === "content-filter") return AI_CHAT_ERROR_CODES.responseIncomplete;
    for (const part of toolParts(step)) {
      if (part.type === "tool-error") {
        // The model sees why the call never ran and can correct it.
        if (part.dynamic === true) continue;
        return errorIsTimeout(part.error) ? AI_CHAT_ERROR_CODES.toolTimeout : AI_CHAT_ERROR_CODES.toolFailed;
      }
      if (part.type !== "tool-result" || !isRecord(part.output)) continue;
      if (part.output.ok === false && part.output.error !== TOOL_REJECTED) return AI_CHAT_ERROR_CODES.toolFailed;
    }
  }
  return null;
}

function stopAiChatToolLoop({ steps }: { steps: AiChatGenerationStep[] }) {
  return toolLoopFailure(steps) !== null || steps.length > AI_CHAT_MAX_TOOL_STEPS;
}

function publicTokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function publicAiChatProviderStream(
  stream: ReadableStream<TextStreamPart<ToolSet>>,
  savedAnswer: () => string | undefined,
  previewText: boolean,
) {
  let finish: Extract<TextStreamPart<ToolSet>, { type: "finish" }> | undefined;
  const id = "text-1";
  let sent = 0;
  let stepStarted = false;
  let pending = "";
  let preview = previewText;

  return stream.pipeThrough(new TransformStream<
    TextStreamPart<ToolSet>,
    TextStreamPart<ToolSet>
  >({
    transform(part, controller) {
      switch (part.type) {
        case "start":
          controller.enqueue({ type: "start" });
          return;
        case "start-step":
          stepStarted = false;
          pending = "";
          return;
        case "text-delta": {
          if (!preview) return;
          // Match the saved answer's per-step trim and newlines. Hold trailing
          // whitespace, split backticks and any exercise source until committed.
          const raw = pending + part.text;
          const fence = raw.indexOf("```");
          if (fence >= 0) preview = false;
          const prefix = fence >= 0 ? raw.slice(0, fence) : raw.replace(/`{1,2}$/u, "");
          const trimmed = prefix.trimEnd();
          pending = raw.slice(trimmed.length);
          const value = (stepStarted ? trimmed : trimmed.trimStart()).replace(/\r\n?/gu, "\n");
          if (!value) return;
          const text = sent && !stepStarted ? "\n\n" + value : value;
          if (!sent) controller.enqueue({ type: "text-start", id });
          controller.enqueue({ type: "text-delta", id, text });
          sent += text.length;
          stepStarted = true;
          return;
        }
        case "finish":
          finish = {
            type: "finish",
            finishReason: part.finishReason,
            rawFinishReason: undefined,
            totalUsage: {
              inputTokens: publicTokenCount(part.totalUsage.inputTokens),
              inputTokenDetails: {
                noCacheTokens: publicTokenCount(part.totalUsage.inputTokenDetails.noCacheTokens),
                cacheReadTokens: publicTokenCount(part.totalUsage.inputTokenDetails.cacheReadTokens),
                cacheWriteTokens: publicTokenCount(part.totalUsage.inputTokenDetails.cacheWriteTokens),
              },
              outputTokens: publicTokenCount(part.totalUsage.outputTokens),
              outputTokenDetails: {
                textTokens: publicTokenCount(part.totalUsage.outputTokenDetails.textTokens),
                reasoningTokens: publicTokenCount(
                  part.totalUsage.outputTokenDetails.reasoningTokens,
                ),
              },
              totalTokens: publicTokenCount(part.totalUsage.totalTokens),
              raw: undefined,
            },
          };
          return;
        case "error":
          preview = false;
          controller.enqueue({ type: "error", error: part.error });
          return;
        case "abort":
          preview = false;
          controller.enqueue({ type: "abort" });
          return;
        default:
          // Tool calls, reasoning and private metadata stay on the server.
          return;
      }
    },
    flush(controller) {
      // The SDK awaits onEnd after the finish chunk, before closing its stream.
      if (!finish) return;
      const text = savedAnswer();
      if (finish.finishReason === "stop" && text && text.length > sent) {
        if (!sent) controller.enqueue({ type: "text-start", id });
        controller.enqueue({ type: "text-delta", id, text: text.slice(sent) });
        sent = text.length;
      }
      if (sent) controller.enqueue({ type: "text-end", id });
      // An earlier tool step can fail even when the last step reports success.
      if (previewText && !text && finish.finishReason === "stop") finish.finishReason = "error";
      controller.enqueue(finish);
    },
  }));
}

function withConsumerCancellation<Chunk>(
  stream: ReadableStream<Chunk>,
  onCancelStart: () => void,
  onCancel: () => Promise<void>,
) {
  const reader = stream.getReader();
  return new ReadableStream<Chunk>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel(reason) {
      onCancelStart();
      const sourceCancellation = reader.cancel(reason).catch(() => undefined);
      const terminalCancellation = onCancel();
      await terminalCancellation;
      await sourceCancellation;
    },
  });
}

function normalizeTokenCount(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : null;
}

function normalizeModelId(value: unknown, fallback: string): string {
  const model = typeof value === "string" ? value.trim() : "";
  if (model && model.length <= 240 && /^@?[a-z0-9][a-z0-9._:/-]*$/iu.test(model)) {
    return model;
  }
  const safeFallback = fallback.trim();
  return safeFallback
    && safeFallback.length <= 240
    && /^@?[a-z0-9][a-z0-9._:/-]*$/iu.test(safeFallback)
    ? safeFallback
    : "unknown";
}

export function startAiChatGeneration(
  input: AiChatGenerationInput,
  dependencies: AiChatGenerationDependencies = defaultDependencies,
) {
  const now = dependencies.now || Date.now;
  const startedAt = now();
  const terminalTelemetry = (options: {
    finishReason?: unknown;
    steps?: readonly AiChatGenerationStep[];
    text?: string;
    termination?: AiChatTerminalTelemetry["termination"];
  } = {}): AiChatGenerationTerminalTelemetry => ({
    elapsedMs: Math.max(0, Math.trunc(now() - startedAt)),
    ...(options.finishReason === undefined
      ? {}
      : { finishReason: publicFinishReason(options.finishReason) }),
    ...(options.steps === undefined
      ? {}
      : {
          stepCount: options.steps.length,
          toolCallCount: providerToolCallCount(options.steps),
        }),
    ...(options.text === undefined
      ? {}
      : {
          outputCharacters: [...options.text.replace(/\r\n?/gu, "\n").trim()].length,
        }),
    ...(options.termination === undefined
      ? {}
      : { termination: options.termination }),
  });
  let terminalTransitionComplete = false;
  let savedAnswer: string | undefined;
  let consumerCancellationStarted = false;
  let activeTerminalTransition: Promise<void> | null = null;
  const finalizeOnce = async (transition: () => Promise<void>) => {
    for (;;) {
      if (terminalTransitionComplete) return;
      if (activeTerminalTransition) {
        try {
          await activeTerminalTransition;
        } catch {
          // A later terminal callback may retry the persistence transition.
        }
        continue;
      }
      const attempt = (async () => {
        await transition();
        terminalTransitionComplete = true;
      })();
      activeTerminalTransition = attempt;
      try {
        await attempt;
      } finally {
        if (activeTerminalTransition === attempt) activeTerminalTransition = null;
      }
      return;
    }
  };
  const failPendingAssistant = (
    errorCode: AiChatErrorCode,
    terminal: AiChatGenerationTerminalTelemetry,
  ) => finalizeOnce(
    () => input.repository.failPendingAssistant({
      assistantId: input.pendingAssistant.id,
      errorCode,
      terminal,
    }),
  );
  const initialActivityController = new AbortController();
  const generationAbortSignal = input.abortSignal
    ? AbortSignal.any([input.abortSignal, initialActivityController.signal])
    : initialActivityController.signal;
  const scheduleTimeout = dependencies.scheduleTimeout || setTimeout;
  const clearScheduledTimeout = dependencies.clearScheduledTimeout || clearTimeout;
  let initialActivityTimer: ReturnType<typeof setTimeout> | null = generationAbortSignal.aborted
    ? null
    : scheduleTimeout(() => {
        initialActivityController.abort(
          new DOMException("The provider did not start responding in time.", "TimeoutError"),
        );
      }, input.runtime.timeout.firstChunkMs);
  const clearInitialActivityTimeout = () => {
    if (initialActivityTimer === null) return;
    clearScheduledTimeout(initialActivityTimer);
    initialActivityTimer = null;
  };
  const result = dependencies.streamText({
    model: input.runtime.model,
    abortSignal: generationAbortSignal,
    system: input.prompt.system,
    messages: input.prompt.messages,
    maxOutputTokens: input.runtime.maxOutputTokens,
    timeout: input.runtime.timeout,
    maxRetries: 0,
    tools: input.tools,
    stopWhen: stopAiChatToolLoop,
    prepareStep: ({ stepNumber, steps }) => {
      if (
        stepNumber >= AI_CHAT_MAX_TOOL_STEPS
        || providerToolCallCount(steps) >= AI_CHAT_MAX_TOOL_CALLS_PER_TURN
      ) {
        return { activeTools: [], toolChoice: "none" };
      }
      return undefined;
    },
    onChunk: () => {
      clearInitialActivityTimeout();
    },
    onEnd: async ({ finishReason, usage, steps, finalStep }) => {
      clearInitialActivityTimeout();
      const completedSteps = steps || [];
      // Include text written alongside tool calls only if the whole reply succeeds.
      const text = completedSteps.map((step) => step.text?.trim()).filter(Boolean).join("\n\n");
      const terminal = terminalTelemetry({ finishReason, steps: completedSteps, text });
      const failure = toolLoopFailure(completedSteps)
        || (terminal.finishReason === "stop" ? null : AI_CHAT_ERROR_CODES.responseIncomplete);
      if (failure) {
        await failPendingAssistant(failure, terminal);
        return;
      }
      const normalizedText = normalizeAiChatAssistantText(text);
      if (!normalizedText.ok) {
        await failPendingAssistant(normalizedText.error.code, terminal);
        return;
      }
      const configuredModel = normalizeModelId(input.runtime.provenance.model, "unknown");
      const telemetry = input.runtime.normalizeTelemetry(steps || []);
      await finalizeOnce(async () => {
        const committed = await input.repository.completePendingAssistant({
          assistantId: input.pendingAssistant.id,
          text: normalizedText.value,
          provider: input.runtime.provenance.provider,
          model: normalizeModelId(finalStep?.response?.modelId, configuredModel),
          usage: {
            inputTokens: normalizeTokenCount(usage.inputTokens),
            outputTokens: normalizeTokenCount(usage.outputTokens),
            totalTokens: normalizeTokenCount(usage.totalTokens),
            configuredModel,
            promptId: input.prompt.id,
            promptVersion: input.prompt.version,
            ...telemetry,
          },
          terminal,
        });
        if (committed) savedAnswer = normalizedText.value;
      });
    },
    onError: async ({ error }) => {
      clearInitialActivityTimeout();
      await failPendingAssistant(
        input.runtime.mapFailure(error).code,
        terminalTelemetry(),
      );
    },
    onAbort: async ({ steps }) => {
      clearInitialActivityTimeout();
      await failPendingAssistant(
        input.abortSignal?.aborted || consumerCancellationStarted
          ? AI_CHAT_ERROR_CODES.generationInterrupted
          : AI_CHAT_ERROR_CODES.providerTimeout,
        terminalTelemetry({
          steps,
          ...(input.abortSignal?.aborted || consumerCancellationStarted
            ? { termination: "transport_disconnected" as const }
            : {}),
        }),
      );
    },
  });

  const uiStream = dependencies.toUIMessageStream({
    stream: publicAiChatProviderStream(result.stream, () => savedAnswer, input.previewText === true),
    generateMessageId: () => input.pendingAssistant.id,
    onError: (error) => input.runtime.mapFailure(error).code,
    sendReasoning: false,
    sendSources: false,
  });
  return withConsumerCancellation(
    uiStream,
    () => {
      consumerCancellationStarted = true;
      clearInitialActivityTimeout();
    },
    () => failPendingAssistant(
      AI_CHAT_ERROR_CODES.generationInterrupted,
      terminalTelemetry({ termination: "transport_disconnected" }),
    ),
  );
}
