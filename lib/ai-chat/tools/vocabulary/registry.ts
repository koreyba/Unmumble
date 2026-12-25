import { jsonSchema, tool, type ToolSet } from "ai";

import type { AgentTool } from "../../../agent-tools/define.ts";
import { AI_CHAT_LIMITS } from "../../contracts.ts";
import type {
  AiChatToolExecutionScope,
  ToolExecutionError,
} from "../../tool-trace.ts";

import {
  AI_VOCABULARY_MAX_TOOL_CALLS_PER_TURN,
  AI_VOCABULARY_CHANGE_SET_LIMIT,
  AI_VOCABULARY_TOOL_NAMES,
  type AiChatToolExecutor,
  type ProposeVocabularyChangeSetInput,
  type ToolPolicyError,
} from "./contracts.ts";
import type { AiVocabularyToolHandlers } from "./handlers.ts";
import {
  rejectSharedTool,
  runSharedTool,
  runsInChat,
  sharedToolInputFits,
  withTimeZone,
} from "../shared.ts";

function rejectWhenAborted<Result>(
  operation: Promise<Result>,
  abortSignal: AbortSignal | undefined,
): Promise<Result> {
  if (!abortSignal) return operation;
  if (abortSignal.aborted) return Promise.reject(abortSignal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      abortSignal.removeEventListener("abort", onAbort);
      reject(abortSignal.reason);
    };
    abortSignal.addEventListener("abort", onAbort, { once: true });
    operation.then(
      (result) => {
        abortSignal.removeEventListener("abort", onAbort);
        resolve(result);
      },
      (error: unknown) => {
        abortSignal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function createAiVocabularyTools(
  handlers: AiVocabularyToolHandlers,
  executor: AiChatToolExecutor,
  sharedTools: readonly AgentTool[] = [],
  timeZone?: string,
): ToolSet {
  let providerToolCallCount = 0;
  let mutationCircuitOpen = false;
  let executionQueue: Promise<void> = Promise.resolve();

  function executeWithinProviderBudget<Result>(input: {
    providerToolCallId: string;
    toolName: string;
    args: unknown;
    mutation: boolean;
    abortSignal?: AbortSignal;
    run(scope: AiChatToolExecutionScope): Promise<Result>;
  }): Promise<Result | ToolExecutionError | ToolPolicyError> {
    const queued = executionQueue.then(async () => {
      input.abortSignal?.throwIfAborted();
      if (mutationCircuitOpen) {
        return { ok: false, error: "tool_budget_exceeded" } as const;
      }
      providerToolCallCount += 1;
      if (providerToolCallCount > AI_VOCABULARY_MAX_TOOL_CALLS_PER_TURN) {
        return { ok: false, error: "tool_budget_exceeded" } as const;
      }
      try {
        const result = await executor.execute(input);
        if (
          input.mutation
          && result
          && typeof result === "object"
          && "ok" in result
          && result.ok === false
        ) {
          // The outcome of a failed mutation can be unclear. Stop this model turn
          // before another tool call; the learner can retry in a fresh turn.
          mutationCircuitOpen = true;
        }
        return result;
      } catch (error) {
        if (input.mutation) mutationCircuitOpen = true;
        throw error;
      }
    });
    // AI SDK may execute tool calls from one model step concurrently. Serializing
    // here makes the shared call limit and mutation failure circuit atomic.
    executionQueue = queued.then(() => undefined, () => undefined);
    return rejectWhenAborted(queued, input.abortSignal);
  }

  function defineTracedVocabularyTool<Input, Result>(definition: {
    name: (typeof AI_VOCABULARY_TOOL_NAMES)[number];
    description: string;
    inputSchema: ReturnType<typeof jsonSchema<Input>>;
    mutation?: boolean;
    run(input: Input, scope: AiChatToolExecutionScope): Promise<Result>;
  }) {
    return tool<
      Input,
      unknown,
      Record<string, unknown>
    >({
      description: definition.description,
      inputSchema: definition.inputSchema,
      execute: (input, { toolCallId, abortSignal }) => executeWithinProviderBudget({
        providerToolCallId: toolCallId,
        toolName: definition.name,
        args: input,
        mutation: definition.mutation === true,
        abortSignal,
        run: (scope) => definition.run(input, scope),
      }),
    });
  }

  function defineSharedTool(shared: AgentTool) {
    return tool<Record<string, unknown>, unknown, Record<string, unknown>>({
      description: shared.description,
      inputSchema: shared.inputSchema,
      execute: async (modelInput, { toolCallId, abortSignal }) => {
        const input = withTimeZone(shared, modelInput, timeZone);
        if (!sharedToolInputFits(input)) {
          return rejectSharedTool("The input is too long. Send fewer items or shorter text.");
        }
        const result = await executeWithinProviderBudget({
          providerToolCallId: toolCallId,
          toolName: shared.name,
          args: input,
          mutation: false,
          abortSignal,
          run: () => runSharedTool(shared, input),
        });
        // A proposal over the limit fails the turn. A lookup over the limit does not have to.
        return result.ok === false && result.error === "tool_budget_exceeded" && !mutationCircuitOpen
          ? rejectSharedTool("No tool calls are left for this reply. Answer with what you already have.")
          : result;
      },
    });
  }

  return {
    ...Object.fromEntries(sharedTools.filter(runsInChat).map((shared) => [shared.name, defineSharedTool(shared)])),
    propose_vocabulary_change_set: defineTracedVocabularyTool({
      name: "propose_vocabulary_change_set",
      mutation: true,
      description: "Prepare one reviewable proposal containing vocabulary additions, meaning changes, and learning-state changes. Include 1 to 30 changes; a recent-state action counts once per affected entry. Nothing changes until the learner confirms the inline proposal.",
      inputSchema: jsonSchema<ProposeVocabularyChangeSetInput>({
        type: "object",
        properties: {
          changes: {
            type: "array",
            minItems: 1,
            maxItems: AI_VOCABULARY_CHANGE_SET_LIMIT,
            items: {
              oneOf: [
                {
                  type: "object",
                  properties: {
                    action: { const: "add_entry" },
                    text: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.targetTextCharacters },
                    translation: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.meaningCharacters },
                    context: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.contextCharacters },
                  },
                  required: ["action", "text"],
                  additionalProperties: false,
                },
                {
                  type: "object",
                  properties: {
                    action: { const: "add_meaning" },
                    text: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.targetTextCharacters },
                    translation: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.meaningCharacters },
                    context: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.contextCharacters },
                  },
                  required: ["action", "text", "translation"],
                  additionalProperties: false,
                },
                {
                  type: "object",
                  properties: {
                    action: { const: "update_meaning" },
                    text: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.targetTextCharacters },
                    currentTranslation: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.meaningCharacters },
                    translation: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.meaningCharacters },
                    context: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.contextCharacters },
                  },
                  required: ["action", "text", "translation"],
                  additionalProperties: false,
                },
                {
                  type: "object",
                  properties: {
                    action: { const: "change_state" },
                    text: { type: "string", minLength: 1, maxLength: AI_CHAT_LIMITS.targetTextCharacters },
                    destination: {
                      type: "string",
                      enum: ["to_learn", "learning", "learned", "removed"],
                    },
                  },
                  required: ["action", "text", "destination"],
                  additionalProperties: false,
                },
                {
                  type: "object",
                  properties: {
                    action: { const: "change_recent_state" },
                    count: {
                      type: "integer",
                      minimum: 1,
                      maximum: AI_VOCABULARY_CHANGE_SET_LIMIT,
                    },
                    destination: {
                      type: "string",
                      enum: ["to_learn", "learning", "learned", "removed"],
                    },
                  },
                  required: ["action", "count", "destination"],
                  additionalProperties: false,
                },
              ],
            },
          },
        },
        required: ["changes"],
        additionalProperties: false,
      }),
      run: (input, scope) => handlers.proposeVocabularyChangeSet(input, scope),
    }),
  };
}
