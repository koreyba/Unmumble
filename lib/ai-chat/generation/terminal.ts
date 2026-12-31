import type { AiChatErrorCode } from "../contracts.ts";
import type { AiChatTerminalTelemetry } from "../terminal-telemetry.ts";
import type { AiChatGenerationInput, AiChatGenerationTerminalTelemetry } from "./contracts.ts";
import { providerToolCallCount, type AiChatGenerationStep } from "./tool-loop.ts";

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

export function normalizeTokenCount(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : null;
}

export function normalizeModelId(value: unknown, fallback: string): string {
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

export function createGenerationTerminal(input: AiChatGenerationInput, now = Date.now) {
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
  return { terminalTelemetry, finalizeOnce, failPendingAssistant };
}
