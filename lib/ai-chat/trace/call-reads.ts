import { languageFilter } from "../../learning-context.ts";
import { parseJson } from "./codec.ts";
import type { AiChatToolCall, AiChatToolTraceContext } from "./model.ts";

type ToolCallRow = {
  id: string;
  provider_tool_call_id: string;
  tool_name: string;
  args_sha256: string;
  status: AiChatToolCall["status"];
  result_json: string | null;
  error_code: string | null;
  receipt_id: string | null;
};

function mapToolCall(row: ToolCallRow): AiChatToolCall {
  return {
    id: row.id,
    providerToolCallId: row.provider_tool_call_id,
    toolName: row.tool_name,
    argsSha256: row.args_sha256,
    status: row.status,
    result: parseJson(row.result_json),
    errorCode: row.error_code,
    receiptId: row.receipt_id,
  };
}

const CALL_FIELDS = `
  id, provider_tool_call_id, tool_name, args_sha256, status,
  result_json, error_code, receipt_id
`;

// A duplicate tool callback may outlive its request. Check the owning chat
// before exposing a stored result or changing the status of an invocation.
export function currentCourseCall() {
  return `EXISTS (
    SELECT 1 FROM ai_chats WHERE id = ai_chat_tool_calls.chat_id AND ${languageFilter("ai_chats")}
  )`;
}

export function createCallReads(db: D1Database) {
  async function readCall(attemptId: string, providerToolCallId: string) {
    const row = await db.prepare(`
      SELECT ${CALL_FIELDS}
      FROM ai_chat_tool_calls
      WHERE assistant_attempt_id = ? AND provider_tool_call_id = ?
        AND ${currentCourseCall()}
      LIMIT 1
    `).bind(attemptId, providerToolCallId).first<ToolCallRow>();
    return row ? mapToolCall(row) : null;
  }

  async function readCallById(
    context: AiChatToolTraceContext,
    callId: string,
  ) {
    const row = await db.prepare(`
      SELECT ${CALL_FIELDS}
      FROM ai_chat_tool_calls
      WHERE id = ? AND user_id = ? AND chat_id = ? AND user_message_id = ?
        AND assistant_attempt_id = ?
        AND ${currentCourseCall()}
      LIMIT 1
    `).bind(
      callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
    ).first<ToolCallRow>();
    return row ? mapToolCall(row) : null;
  }

  async function readCreatedCallByIdentity(
    context: AiChatToolTraceContext,
    input: {
      callId: string;
      providerToolCallId: string;
      toolName: string;
      argsJson: string;
      argsSha256: string;
    },
  ) {
    const row = await db.prepare(`
      SELECT ${CALL_FIELDS}
      FROM ai_chat_tool_calls
      WHERE id = ? AND user_id = ? AND chat_id = ? AND user_message_id = ?
        AND assistant_attempt_id = ? AND provider_tool_call_id = ?
        AND tool_name = ? AND args_json = ? AND args_sha256 = ?
        AND ${currentCourseCall()}
      LIMIT 1
    `).bind(
      input.callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
      input.providerToolCallId,
      input.toolName,
      input.argsJson,
      input.argsSha256,
    ).first<ToolCallRow>();
    return row ? mapToolCall(row) : null;
  }

  async function attemptIsActive(
    context: AiChatToolTraceContext,
    referenceTime: string,
  ) {
    const row = await db.prepare(`
      SELECT 1 AS active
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
      LIMIT 1
    `).bind(
      context.attemptId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.assistantMessageId,
      referenceTime,
      context.userId,
      context.chatId,
      context.chatId,
    ).first<{ active: number }>();
    return Number(row?.active || 0) === 1;
  }

  return { readCall, readCallById, readCreatedCallByIdentity, attemptIsActive };
}
