import {
  AiChatToolTraceError,
  stableFailure,
  type AiChatToolCall,
  type AiChatToolTraceContext,
  type ToolExecutionError,
} from "./model.ts";
import type { createAiChatToolTraceRepository } from "./repository.ts";

export function createAiChatToolExecutor(
  repository: ReturnType<typeof createAiChatToolTraceRepository>,
  context: AiChatToolTraceContext,
) {
  return {
    async execute<Result>(input: {
      providerToolCallId: string;
      toolName: string;
      args: unknown;
      run(): Promise<Result>;
    }): Promise<Result | ToolExecutionError> {
      let call: AiChatToolCall;
      try {
        const begun = await repository.beginCall(context, input);
        call = begun.call;
        if (begun.state === "existing") {
          if (call.status !== "received") return call.result as Result | ToolExecutionError;
          return stableFailure("tool_execution_in_progress");
        }
      } catch (error) {
        const code = error instanceof AiChatToolTraceError
          ? error.code
          : "operation_failed";
        return stableFailure(code);
      }

      try {
        const result = await input.run();
        const rejected = Boolean(
          result
          && typeof result === "object"
          && (result as { ok?: unknown }).ok === false,
        );
        return await repository.finishCall(
          context,
          call.id,
          rejected ? "rejected" : "succeeded",
          result,
          rejected && typeof (result as { error?: unknown }).error === "string"
            ? String((result as { error: string }).error)
            : null,
        ) as Result | ToolExecutionError;
      } catch {
        return await repository.finishCall(
          context,
          call.id,
          "failed",
          stableFailure("operation_failed"),
          "operation_failed",
        ) as ToolExecutionError;
      }
    },
  };
}
