export const TRACE_LIMITS = {
  argsJsonCharacters: 4_096,
  resultJsonCharacters: 8_192,
  toolCallIdCharacters: 240,
  toolNameCharacters: 120,
} as const;

export type AiChatToolTraceContext = {
  userId: string;
  chatId: string;
  userMessageId: string;
  assistantMessageId: string;
  attemptId: string;
};

export type AiChatListContinuation = {
  tool: string;
  input: Record<string, unknown>;
};

/** A change that ran, or may have run, before its reply failed. */
export type AiChatEarlierWrite = {
  /** True when the learner is retrying the message that started the change. */
  currentMessage: boolean;
  tool: string;
  input: unknown;
  /** Null when the outcome is unknown. */
  result: unknown;
};

export type AiChatToolCall = {
  id: string;
  providerToolCallId: string;
  toolName: string;
  argsSha256: string;
  status: "received" | "succeeded" | "committed" | "replayed" | "rejected" | "failed";
  result: unknown;
  errorCode: string | null;
  receiptId: string | null;
};

export type ToolExecutionError = {
  ok: false;
  error:
    | "invalid_trace_context"
    | "operation_failed"
    | "result_too_large"
    | "stale_attempt"
    | "tool_call_conflict"
    | "tool_execution_in_progress";
};

export class AiChatToolTraceError extends Error {
  readonly code: ToolExecutionError["error"];

  constructor(code: ToolExecutionError["error"], message: string) {
    super(message);
    this.name = "AiChatToolTraceError";
    this.code = code;
  }
}

export function stableFailure(error: ToolExecutionError["error"]): ToolExecutionError {
  return { ok: false, error };
}
