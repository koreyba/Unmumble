import { streamText, toUIMessageStream } from "ai";
import { resolvePassage, type VoicePreference } from "../chat-audio/contract.ts";
import { AI_CHAT_ERROR_CODES } from "./contracts.ts";
import { MAX_SOURCE, readExercise } from "./exercise/protocol.ts";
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

// Bind missing settings once so the committed stream and later history agree.
function completePassage(text: string, preference?: VoicePreference) {
  if (!preference || !text.includes('"audio"')) return text;
  const source = readExercise(text)?.source;
  if (!source?.startsWith("{")) return text;
  try {
    const block = JSON.parse(source);
    const { audio } = block;
    if (!audio || (Object.hasOwn(audio, "voice") && Object.hasOwn(audio, "speed"))) return text;
    const passage = resolvePassage(audio, preference);
    if (!passage) return text;
    audio.voice ??= passage.voice;
    audio.speed ??= passage.speed;
    const updated = JSON.stringify(block);
    if (updated.length > MAX_SOURCE || updated.includes("```")) return text;
    const start = text.indexOf(source, text.indexOf("```"));
    return text.slice(0, start) + updated + text.slice(start + source.length);
  } catch {
    return text;
  }
}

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
      const answer = completePassage(normalizedText.value, input.audio);
      await finalizeOnce(async () => {
        const committed = await input.repository.completePendingAssistant({
          assistantId: input.pendingAssistant.id,
          text: answer,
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
        if (committed) savedAnswer = answer;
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
