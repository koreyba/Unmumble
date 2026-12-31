import { AI_CHAT_ERROR_CODES, type AiChatErrorCode } from "../contracts.ts";
import { AI_CHAT_MAX_TOOL_CALLS_PER_TURN, AI_CHAT_MAX_TOOL_STEPS, TOOL_REJECTED } from "../tools.ts";

type AiChatGenerationToolPart = {
  type?: unknown;
  toolName?: unknown;
  output?: unknown;
  error?: unknown;
  /** Set by the AI SDK when the call never ran: unknown tool or input that fails its schema. */
  dynamic?: unknown;
};

export type AiChatGenerationStep = {
  text?: string;
  finishReason?: string;
  toolCalls?: readonly unknown[];
  toolResults?: readonly AiChatGenerationToolPart[];
  content?: readonly AiChatGenerationToolPart[];
};

export function providerToolCallCount(steps: readonly AiChatGenerationStep[] | undefined) {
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

export function toolLoopFailure(steps: readonly AiChatGenerationStep[]): AiChatErrorCode | null {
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

export function stopAiChatToolLoop({ steps }: { steps: AiChatGenerationStep[] }) {
  return toolLoopFailure(steps) !== null || steps.length > AI_CHAT_MAX_TOOL_STEPS;
}

export function prepareAiChatToolStep({ stepNumber, steps }: {
  stepNumber: number;
  steps: readonly AiChatGenerationStep[];
}) {
  if (
    stepNumber >= AI_CHAT_MAX_TOOL_STEPS
    || providerToolCallCount(steps) >= AI_CHAT_MAX_TOOL_CALLS_PER_TURN
    || steps.some(step => toolParts(step).some(part => part.toolName === "read_last_exercise"))
  ) {
    return { activeTools: [], toolChoice: "none" as const };
  }
  return undefined;
}
