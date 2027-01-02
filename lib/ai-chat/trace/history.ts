import { languageFilter } from "../../learning-context.ts";
import { cleanIdentifier, parseJson } from "./codec.ts";
import type { AiChatEarlierWrite, AiChatListContinuation, AiChatToolTraceContext } from "./model.ts";

export function createTraceHistory(db: D1Database) {
  /** Input for the next page of the latest list the learner saw, whichever tool returned it. */
  async function readLatestListContinuation(
    userId: string,
    chatId: string,
    options: { beforeSequence?: number } = {},
  ): Promise<AiChatListContinuation | null> {
    const scopedUserId = cleanIdentifier(userId, 240);
    const scopedChatId = cleanIdentifier(chatId, 120);
    if (!scopedUserId || !scopedChatId) return null;
    const beforeSequence = Number.isSafeInteger(options.beforeSequence)
      && Number(options.beforeSequence) > 0
      ? Number(options.beforeSequence)
      : null;
    const sequencePredicate = beforeSequence === null
      ? ""
      : "AND assistant_messages.sequence < ?";
    const bindings: unknown[] = [
      scopedUserId,
      scopedChatId,
      scopedUserId,
    ];
    if (beforeSequence !== null) bindings.push(beforeSequence);
    const row = await db.prepare(`
      SELECT calls.tool_name, calls.args_json, calls.result_json
      FROM ai_chat_tool_calls AS calls
      JOIN ai_chat_assistant_attempts AS attempts
        ON attempts.id = calls.assistant_attempt_id
      JOIN ai_chat_messages AS assistant_messages
        ON assistant_messages.id = attempts.assistant_message_id
      JOIN ai_chats AS chats ON chats.id = calls.chat_id
      WHERE calls.user_id = ? AND calls.chat_id = ?
        AND calls.status = 'succeeded'
        AND json_type(calls.result_json, '$.nextCursor') IS NOT NULL
        AND attempts.status = 'complete'
        AND assistant_messages.status = 'complete'
        AND chats.user_id = ? AND ${languageFilter("chats")}
        ${sequencePredicate}
      ORDER BY calls.completed_at DESC, calls.id DESC
      LIMIT 1
    `).bind(...bindings).first<{ tool_name: string; args_json: string; result_json: string }>();
    if (!row) return null;
    const input = parseJson(row.args_json) as Record<string, unknown> | null;
    const { nextCursor } = parseJson(row.result_json) as { nextCursor: unknown };
    return input && nextCursor ? { tool: row.tool_name, input: { ...input, cursor: nextCursor } } : null;
  }

  /**
   * Changes of failed replies since the last complete one. The learner may not know about them.
   * Compares times, because a retry of an old message runs later than its place in the chat.
   */
  async function readEarlierWrites(
    context: Pick<AiChatToolTraceContext, "userId" | "chatId" | "userMessageId">,
    writeTools: readonly string[],
  ): Promise<AiChatEarlierWrite[]> {
    // A refused call changed nothing. Any other unfinished call may have saved its change.
    const { results } = await db.prepare(`
      SELECT calls.tool_name, calls.args_json, calls.user_message_id,
        CASE WHEN calls.status = 'succeeded' THEN calls.result_json END AS result_json
      FROM ai_chat_tool_calls AS calls
      JOIN ai_chats AS chats ON chats.id = calls.chat_id AND ${languageFilter("chats")}
      WHERE calls.user_id = ? AND calls.chat_id = ?
        AND (calls.user_message_id = ? OR calls.created_at > COALESCE((
          SELECT MAX(completed_at)
          FROM ai_chat_assistant_attempts
          WHERE user_id = ? AND chat_id = ? AND status = 'complete'
        ), ''))
        AND calls.tool_name IN (SELECT value FROM json_each(?))
        AND NOT (calls.status = 'rejected' AND calls.error_code = 'tool_rejected')
      ORDER BY calls.created_at, calls.id
    `).bind(
      context.userId, context.chatId, context.userMessageId,
      context.userId, context.chatId, JSON.stringify(writeTools),
    ).all<{ tool_name: string; args_json: string; user_message_id: string; result_json: string | null }>();
    return results.map((row) => ({
      currentMessage: row.user_message_id === context.userMessageId,
      tool: row.tool_name,
      input: parseJson(row.args_json),
      result: parseJson(row.result_json),
    }));
  }

  return { readLatestListContinuation, readEarlierWrites };
}
