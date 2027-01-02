import { languageFilter } from "../../learning-context.ts";
import { createCallReads, currentCourseCall } from "./call-reads.ts";
import { boundedResult, canonicalTraceJson, cleanIdentifier, sha256Hex } from "./codec.ts";
import { createTraceHistory } from "./history.ts";
import {
  AiChatToolTraceError,
  TRACE_LIMITS,
  stableFailure,
  type AiChatToolCall,
  type AiChatToolTraceContext,
} from "./model.ts";

type TraceRepositoryOptions = {
  createId?: (kind: "tool-call") => string;
  now?: () => string;
};

function defaultCreateId(kind: "tool-call") {
  return `${kind}-${crypto.randomUUID()}`;
}

export function createAiChatToolTraceRepository(
  db: D1Database,
  options: TraceRepositoryOptions = {},
) {
  const createId = options.createId || defaultCreateId;
  const now = options.now || (() => new Date().toISOString());

  const { readCall, readCallById, readCreatedCallByIdentity, attemptIsActive } = createCallReads(db);
  const { readEarlierWrites, readLatestListContinuation } = createTraceHistory(db);

  async function rejectStaleCall(
    context: AiChatToolTraceContext,
    callId: string,
    timestamp: string,
  ) {
    const stale = stableFailure("stale_attempt");
    await db.prepare(`
      UPDATE ai_chat_tool_calls
      SET status = 'rejected', result_json = ?, error_code = 'stale_attempt',
          completed_at = ?
      WHERE id = ? AND user_id = ? AND chat_id = ? AND user_message_id = ?
        AND assistant_attempt_id = ? AND status = 'received'
        AND ${currentCourseCall()}
    `).bind(
      canonicalTraceJson(stale),
      timestamp,
      callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
    ).run();
    return stale;
  }

  async function beginCall(
    context: AiChatToolTraceContext,
    input: { providerToolCallId: string; toolName: string; args: unknown },
  ) {
    const providerToolCallId = cleanIdentifier(
      input.providerToolCallId,
      TRACE_LIMITS.toolCallIdCharacters,
    );
    const toolName = cleanIdentifier(input.toolName, TRACE_LIMITS.toolNameCharacters);
    if (!providerToolCallId || !toolName) {
      throw new AiChatToolTraceError("invalid_trace_context", "Tool trace metadata is invalid.");
    }
    const argsJson = canonicalTraceJson(input.args);
    if (argsJson.length > TRACE_LIMITS.argsJsonCharacters) {
      throw new AiChatToolTraceError("invalid_trace_context", "Tool arguments exceed the trace limit.");
    }
    const argsSha256 = await sha256Hex(argsJson);
    const timestamp = now();
    const callId = createId("tool-call");
    const insertStatement = db.prepare(`
      INSERT OR IGNORE INTO ai_chat_tool_calls (
        id, user_id, chat_id, user_message_id, assistant_attempt_id,
        provider_tool_call_id, tool_name, args_json, args_sha256, status, created_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?
      WHERE EXISTS (
        SELECT 1
        FROM ai_chat_assistant_attempts AS attempts
        JOIN ai_chats AS chats ON chats.id = attempts.chat_id
        JOIN ai_chat_messages AS user_messages
          ON user_messages.id = attempts.user_message_id
        JOIN ai_chat_messages AS assistant_messages
          ON assistant_messages.id = attempts.assistant_message_id
        WHERE attempts.id = ?
          AND attempts.user_id = ?
          AND attempts.chat_id = ?
          AND attempts.user_message_id = ?
          AND attempts.assistant_message_id = ?
          AND attempts.status = 'pending'
          AND attempts.lease_expires_at > ?
          AND chats.user_id = ? AND ${languageFilter("chats")}
          AND user_messages.chat_id = ?
          AND user_messages.role = 'user'
          AND user_messages.status = 'complete'
          AND assistant_messages.chat_id = ?
          AND assistant_messages.role = 'assistant'
          AND assistant_messages.status = 'pending'
      )
    `).bind(
      callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
      providerToolCallId,
      toolName,
      argsJson,
      argsSha256,
      timestamp,
      context.attemptId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.assistantMessageId,
      timestamp,
      context.userId,
      context.chatId,
      context.chatId,
    );
    let call: AiChatToolCall | null = null;
    let created = false;
    let activeReferenceTime = timestamp;
    try {
      const inserted = await insertStatement.run();
      created = Number(inserted.meta.changes || 0) === 1;
      call = await readCall(context.attemptId, providerToolCallId);
    } catch (error) {
      activeReferenceTime = now();
      const recoveredCreatedCall = await readCreatedCallByIdentity(context, {
        callId,
        providerToolCallId,
        toolName,
        argsJson,
        argsSha256,
      });
      if (recoveredCreatedCall) {
        call = recoveredCreatedCall;
        created = true;
      } else {
        if (await readCallById(context, callId)) {
          throw new AiChatToolTraceError(
            "tool_call_conflict",
            "Generated tool-call identity collided with an existing invocation.",
          );
        }
        call = await readCall(context.attemptId, providerToolCallId);
        if (!call) {
          if (!await attemptIsActive(context, activeReferenceTime)) {
            throw new AiChatToolTraceError(
              "stale_attempt",
              "Assistant attempt is no longer active.",
            );
          }
          throw error;
        }
      }
    }
    if (!call) {
      throw new AiChatToolTraceError("stale_attempt", "Assistant attempt is no longer active.");
    }
    if (!await attemptIsActive(context, activeReferenceTime)) {
      await rejectStaleCall(context, call.id, activeReferenceTime);
      throw new AiChatToolTraceError("stale_attempt", "Assistant attempt lease has expired.");
    }
    if (
      call.providerToolCallId !== providerToolCallId
      || call.toolName !== toolName
      || call.argsSha256 !== argsSha256
    ) {
      throw new AiChatToolTraceError("tool_call_conflict", "Tool-call identity was reused.");
    }
    return {
      state: created ? "created" as const : "existing" as const,
      call,
    };
  }

  async function finishCall(
    context: AiChatToolTraceContext,
    callId: string,
    status: "succeeded" | "rejected" | "failed",
    result: unknown,
    errorCode: string | null = null,
  ) {
    const bounded = boundedResult(result);
    const resultWasTooLarge = bounded.value !== result;
    const timestamp = now();
    const updated = await db.prepare(`
      UPDATE ai_chat_tool_calls
      SET status = ?, result_json = ?, error_code = ?, completed_at = ?
      WHERE id = ? AND user_id = ? AND chat_id = ? AND user_message_id = ?
        AND assistant_attempt_id = ? AND status = 'received'
        AND ${currentCourseCall()}
        AND EXISTS (
          SELECT 1
          FROM ai_chat_assistant_attempts AS attempts
          WHERE attempts.id = ai_chat_tool_calls.assistant_attempt_id
            AND attempts.assistant_message_id = ?
            AND attempts.status = 'pending'
            AND attempts.lease_expires_at > ?
        )
    `).bind(
      resultWasTooLarge ? "failed" : status,
      bounded.json,
      resultWasTooLarge ? "result_too_large" : errorCode,
      timestamp,
      callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
      context.assistantMessageId,
      timestamp,
    ).run();
    if (Number(updated.meta.changes || 0) === 1) return bounded.value;
    const stored = await readCallById(context, callId);
    if (stored && stored.status !== "received") return stored.result;
    return rejectStaleCall(context, callId, timestamp);
  }

  return {
    beginCall,
    finishCall,
    readEarlierWrites,
    readCall,
    readLatestListContinuation,
  };
}
