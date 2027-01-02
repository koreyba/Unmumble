import { learningLanguage, withLearningLanguage } from "../learning-context.ts";
import { languages } from "../learning-language.ts";
import { defaultVoice } from "../chat-audio/contract.ts";
import {
  buildAiChatPrompt,
  tutorLanguages,
  protectVocabularyOpeningForModel,
} from "./prompts/vocabulary-practice.ts";
import {
  createAiChatPracticeContext,
  readAiChatPracticeContext,
} from "./practice-context.ts";
import {
  AiChatRepositoryError,
  createAiChatRepository,
  type AiChatTurn,
} from "./repository.ts";
import {
  createAiChatRuntime,
  describeAiChatConfiguredProvenance,
  type AiChatServerConfig,
} from "./runtime.ts";
import { createChatActivity } from "./activity/server.ts";
import { startAiChatGeneration } from "./generation.ts";
import type { AiChatErrorCode } from "./contracts.ts";
import {
  recordAiChatOperationalEvent,
  type AiChatOperationalEvent,
} from "./observability.ts";
import { createAiChatTools } from "./tools.ts";
import { exerciseSourceId, isExerciseAnswer, readExercise } from "./exercise/protocol.ts";
import { latestExerciseSource } from "./exercise/history.ts";
import { feedbackRequest, pastExerciseMessage } from "./exercise/instructions.ts";
import {
  createAiChatToolExecutor,
  createAiChatToolTraceRepository,
} from "./tool-trace.ts";
import type { ToolSet } from "ai";
import type { AgentTool } from "../agent-tools/define.ts";

export type AiChatServiceRepository = Pick<
  ReturnType<typeof createAiChatRepository>,
  | "beginTurn"
  | "failTurn"
  | "finishTurn"
  | "getCanonicalHistory"
  | "getGenerationSettings"
  | "getCurrentPracticeItems"
>;

export type AiChatServiceToolTraceRepository = ReturnType<
  typeof createAiChatToolTraceRepository
>;

export type AiChatGenerationRequest = {
  userId: string;
  chatId: string;
  message: { clientMessageId: string; content: string };
  serverConfig: AiChatServerConfig;
  chatRepository: AiChatServiceRepository;
  toolTraceRepository: AiChatServiceToolTraceRepository;
  /** Tools shared with MCP, already bound to this learner. */
  sharedTools: readonly AgentTool[];
  timeZone?: string;
  supportsChatAudio?: true;
  previewText?: boolean;
  abortSignal?: AbortSignal;
  releaseAllowance?: () => Promise<void>;
  bindAllowance?: (attemptId: string, lease: string) => Promise<void>;
};

type AiChatGenerationDependencies = {
  createRuntime: typeof createAiChatRuntime;
  buildPrompt: typeof buildAiChatPrompt;
  startGeneration: typeof startAiChatGeneration;
  createTools(...args: Parameters<typeof createAiChatTools>): ToolSet;
  recordOperationalEvent?(event: AiChatOperationalEvent): unknown;
};

const defaultDependencies: AiChatGenerationDependencies = {
  createRuntime: createAiChatRuntime,
  buildPrompt: buildAiChatPrompt,
  startGeneration: startAiChatGeneration,
  createTools: createAiChatTools,
};

function repositoryFailure(error: unknown): { code: AiChatErrorCode; status: number } {
  if (error instanceof AiChatRepositoryError) {
    return {
      code: error.code,
      status: error.code === "not_found"
        ? 404
        : error.code === "conflict" || error.code === "turn_in_progress"
          ? 409
          : 400,
    };
  }
  return { code: "internal_error", status: 500 };
}

export async function cancelAiChatTurn(input: {
  userId: string;
  chatId: string;
  clientMessageId: string;
  chatRepository: Pick<ReturnType<typeof createAiChatRepository>, "cancelTurn">;
}): Promise<
  | { ok: true; turn: AiChatTurn }
  | { ok: false; error: { code: AiChatErrorCode; status: number } }
> {
  try {
    return {
      ok: true,
      turn: await input.chatRepository.cancelTurn(
        input.userId,
        input.chatId,
        input.clientMessageId,
      ),
    };
  } catch (error) {
    return { ok: false, error: repositoryFailure(error) };
  }
}

export async function prepareAiChatGeneration(
  input: AiChatGenerationRequest,
  dependencies: AiChatGenerationDependencies = defaultDependencies,
): Promise<
  | { ok: true; stream: ReturnType<typeof startAiChatGeneration> }
  | { ok: false; error: { code: AiChatErrorCode; status: number } }
> {
  // Stream completion and cancellation can run in a consumer’s context.
  const course = learningLanguage();
  const recordOperationalEvent = (event: AiChatOperationalEvent) => {
    try {
      (dependencies.recordOperationalEvent || recordAiChatOperationalEvent)(event);
    } catch {
      // Observability must never change generation or persistence behavior.
    }
  };
  let pendingTurn = false;
  let attemptId: string | null = null;
  try {
    const chat = await input.chatRepository.getGenerationSettings(input.userId, input.chatId);
    if (!chat) return { ok: false, error: { code: "not_found", status: 404 } };

    const currentItems = await input.chatRepository.getCurrentPracticeItems(input.userId, input.chatId);
    const currentPracticeContext = createAiChatPracticeContext(currentItems);
    const turn = await input.chatRepository.beginTurn(input.userId, input.chatId, {
      clientMessageId: input.message.clientMessageId,
      content: input.message.content,
      practiceContext: currentPracticeContext,
      configuredProvenance: describeAiChatConfiguredProvenance(input.serverConfig),
    });
    if (turn.state === "existing") {
      return { ok: false, error: { code: "conflict", status: 409 } };
    }
    pendingTurn = true;
    const currentAttemptId = turn.attempt?.id;
    if (!currentAttemptId || turn.attempt?.status !== "pending") {
      await input.chatRepository.failTurn(
        input.userId,
        input.chatId,
        input.message.clientMessageId,
        "internal_error",
        currentAttemptId || "missing-attempt",
      );
      pendingTurn = false;
      return { ok: false, error: { code: "internal_error", status: 500 } };
    }
    attemptId = currentAttemptId;
    await input.bindAllowance?.(currentAttemptId, turn.attempt.leaseExpiresAt);

    const practiceContext = readAiChatPracticeContext(turn.user.practiceContext);
    if (!practiceContext) {
      await input.chatRepository.failTurn(
        input.userId,
        input.chatId,
        input.message.clientMessageId,
        "internal_error",
        currentAttemptId,
      );
      recordOperationalEvent({
        event: "ai_chat_generation_failed",
        attemptId: currentAttemptId,
        errorCode: "internal_error",
      });
      pendingTurn = false;
      return { ok: false, error: { code: "internal_error", status: 500 } };
    }

    const runtime = dependencies.createRuntime(input.serverConfig);
    if (!runtime.ok) {
      await input.chatRepository.failTurn(
        input.userId,
        input.chatId,
        input.message.clientMessageId,
        runtime.error.code,
        currentAttemptId,
      );
      recordOperationalEvent({
        event: "ai_chat_generation_failed",
        attemptId: currentAttemptId,
        errorCode: runtime.error.code,
      });
      pendingTurn = false;
      return runtime;
    }

    // The saved turn determines both the prompt and tool permissions, including on retries.
    const feedback = isExerciseAnswer(turn.user.clientMessageId);
    const isWrite = ({ annotations }: AgentTool) => annotations.readOnlyHint !== true;
    const [history, listContinuation, earlierWrites] = await Promise.all([
      input.chatRepository.getCanonicalHistory(input.userId, input.chatId, {
        beforeSequence: turn.user.sequence,
      }),
      feedback ? null : input.toolTraceRepository.readLatestListContinuation(
        input.userId,
        input.chatId,
        { beforeSequence: turn.user.sequence },
      ).catch(() => null),
      input.toolTraceRepository.readEarlierWrites(
        { userId: input.userId, chatId: input.chatId, userMessageId: turn.user.id },
        input.sharedTools.filter(isWrite).map(({ name }) => name),
      ),
    ]);
    // Repeating a change can do harm: "delete my newest card" would delete the next one.
    const sharedTools = earlierWrites.some(({ currentMessage }) => currentMessage)
      ? input.sharedTools.filter((tool) => !isWrite(tool))
      : input.sharedTools;
    const executor = createAiChatToolExecutor(input.toolTraceRepository, {
      userId: input.userId,
      chatId: input.chatId,
      userMessageId: turn.user.id,
      assistantMessageId: turn.assistant.id,
      attemptId: currentAttemptId,
    });
    const sourceId = exerciseSourceId(turn.user.clientMessageId);
    const original = sourceId && history.find(item => item.role === "assistant" && item.id === sourceId);
    const task = original ? readExercise(original.content) : undefined;
    let omittedExercises = false;
    const messages = history.map(({ role, content, clientMessageId }) => {
      if (role === "assistant" && clientMessageId?.startsWith("opening:")) {
        return { role, content: protectVocabularyOpeningForModel(content) };
      }
      const text = pastExerciseMessage(role, content, clientMessageId);
      if (role === "assistant" && text !== content) omittedExercises = true;
      return { role, content: text };
    });
    const activity = input.previewText ? createChatActivity(feedback) : undefined;
    const tools = feedback ? {} : dependencies.createTools(
      sharedTools, executor, input.timeZone, omittedExercises ? latestExerciseSource(history) : undefined,
      activity?.onTool,
    );
    const audio = input.supportsChatAudio && languages[course].chatAudio && !feedback
      ? chat.chatVoice ?? defaultVoice : undefined;
    const prompt = dependencies.buildPrompt({
      exerciseFeedback: feedback,
      omittedExercises,
      explanationLanguage: chat.explanationLanguage,
      preferredName: chat.preferredName,
      ...(audio ? { audio } : {}),
      targets: practiceContext,
      history: messages.filter(message => message.content.length > 0),
      currentUserMessage: feedback ? feedbackRequest(turn.user.content, task, tutorLanguages[course].name) : turn.user.content,
      listContinuation: listContinuation && listContinuation.tool in tools ? listContinuation : null,
      earlierWrites,
    });

    try {
      recordOperationalEvent({
        event: "ai_chat_generation_started",
        attemptId: currentAttemptId,
        provider: runtime.value.provenance.provider,
        configuredModel: runtime.value.provenance.model,
        promptId: prompt.id,
        promptVersion: prompt.version,
      });
      const stream = dependencies.startGeneration({
        prompt,
        audio,
        tools,
        pendingAssistant: { id: turn.assistant.id },
        runtime: runtime.value,
        previewText: input.previewText,
        activity,
        abortSignal: input.abortSignal,
        repository: {
          completePendingAssistant: completion => withLearningLanguage(course, async () => {
            if (completion.assistantId !== turn.assistant.id) {
              throw new Error("Unexpected assistant completion id.");
            }
            const saved = await input.chatRepository.finishTurn(
              input.userId,
              input.chatId,
              input.message.clientMessageId,
              {
                attemptId: currentAttemptId,
                content: completion.text,
                provider: completion.provider,
                model: completion.model,
                usage: completion.usage,
                terminal: completion.terminal,
              },
            );
            if (saved.attempt?.id !== currentAttemptId || saved.attempt.status !== "complete") {
              await input.releaseAllowance?.();
              return false;
            }
            recordOperationalEvent({
              event: "ai_chat_generation_completed",
              attemptId: currentAttemptId,
              provider: completion.provider,
              model: completion.model,
              promptId: prompt.id,
              promptVersion: prompt.version,
              ...completion.terminal,
            });
            return true;
          }),
          failPendingAssistant: failure => withLearningLanguage(course, async () => {
            if (failure.assistantId !== turn.assistant.id) {
              throw new Error("Unexpected assistant failure id.");
            }
            await input.releaseAllowance?.();
            await input.chatRepository.failTurn(
              input.userId,
              input.chatId,
              input.message.clientMessageId,
              failure.errorCode,
              currentAttemptId,
              failure.terminal,
            );
            recordOperationalEvent({
              event: "ai_chat_generation_failed",
              attemptId: currentAttemptId,
              errorCode: failure.errorCode,
              promptId: prompt.id,
              promptVersion: prompt.version,
              ...failure.terminal,
            });
          }),
        },
      });
      pendingTurn = false;
      return { ok: true, stream };
    } catch (error) {
      const failure = runtime.value.mapFailure(error);
      await input.chatRepository.failTurn(
        input.userId,
        input.chatId,
        input.message.clientMessageId,
        failure.code,
        currentAttemptId,
      );
      recordOperationalEvent({
        event: "ai_chat_generation_failed",
        attemptId: currentAttemptId,
        errorCode: failure.code,
        promptId: prompt.id,
        promptVersion: prompt.version,
      });
      pendingTurn = false;
      return { ok: false, error: failure };
    }
  } catch (error) {
    const failure = repositoryFailure(error);
    if (pendingTurn && attemptId) {
      try {
        await input.chatRepository.failTurn(
          input.userId,
          input.chatId,
          input.message.clientMessageId,
          failure.code,
          attemptId,
        );
      } catch {
        // The original stable error remains authoritative when persistence is unavailable.
      }
      recordOperationalEvent({
        event: "ai_chat_generation_failed",
        attemptId,
        errorCode: failure.code,
      });
    }
    return { ok: false, error: failure };
  }
}
