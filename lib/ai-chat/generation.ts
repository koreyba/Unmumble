import { streamText, toUIMessageStream } from "ai";
import { AI_CHAT_ERROR_CODES } from "./contracts.ts";
import { normalizeAiChatAssistantText } from "./runtime.ts";
import type { AiChatGenerationDependencies, AiChatGenerationInput } from "./generation/contracts.ts";
import { startInitialActivityDeadline } from "./generation/initial-activity.ts";
import { publicAiChatProviderStream, withConsumerCancellation } from "./generation/public-stream.ts";
import { createGenerationTerminal, normalizeModelId, normalizeTokenCount } from "./generation/terminal.ts";
import { prepareAiChatToolStep, stopAiChatToolLoop, toolLoopFailure } from "./generation/tool-loop.ts";

export type {
  AiChatGenerationInput,
  AiChatGenerationRepository,
  AiChatGenerationTerminalTelemetry,
  AiChatGenerationUsage,
  AiChatPendingAssistantTurn,
} from "./generation/contracts.ts";

const defaultDependencies: AiChatGenerationDependencies = {
  streamText,
  toUIMessageStream,
  scheduleTimeout: setTimeout,
  clearScheduledTimeout: clearTimeout,
};

export function startAiChatGeneration(
  input: AiChatGenerationInput,
  dependencies: AiChatGenerationDependencies = defaultDependencies,
) {
  const { terminalTelemetry, finalizeOnce, failPendingAssistant } = createGenerationTerminal(
    input, dependencies.now,
  );
  const { generationAbortSignal, clearInitialActivityTimeout } = startInitialActivityDeadline(
    input.abortSignal, input.runtime.timeout.firstChunkMs,
    dependencies.scheduleTimeout, dependencies.clearScheduledTimeout,
  );
  let savedAnswer: string | undefined;
  let consumerCancellationStarted = false;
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
    prepareStep: prepareAiChatToolStep,
    onChunk: clearInitialActivityTimeout,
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
        input.activity?.finishing();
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
    stream: publicAiChatProviderStream(result.stream, () => savedAnswer, input.previewText === true, input.activity),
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
    input.activity,
  );
}
