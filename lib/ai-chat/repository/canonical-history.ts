import { languageFilter } from "../../learning-context.ts";
import { AI_CHAT_LIMITS } from "../contracts.ts";
import type { AiChatCanonicalMessage } from "./models.ts";
import type { MessageRow } from "./messages.ts";
import { requireOwnedChat } from "./chat-access.ts";

export async function getCanonicalHistory(
  db: D1Database,
  userId: string,
  chatId: string,
  options: { excludeClientMessageId?: string; beforeSequence?: number } = {},
): Promise<AiChatCanonicalMessage[]> {
  await requireOwnedChat(db, userId, chatId);
  const exclusion = options.excludeClientMessageId
    ? "AND messages.client_message_id <> ?"
    : "";
  const beforeSequence = Number.isSafeInteger(options.beforeSequence)
    && Number(options.beforeSequence) > 0
    ? Number(options.beforeSequence)
    : null;
  const sequenceBoundary = beforeSequence === null
    ? ""
    : "AND messages.sequence < ?";
  const bindings: unknown[] = [chatId, userId];
  if (options.excludeClientMessageId) bindings.push(options.excludeClientMessageId);
  if (beforeSequence !== null) bindings.push(beforeSequence);
  bindings.push(AI_CHAT_LIMITS.historyMessages);
  const result = await db.prepare(`
    SELECT id, role, sequence, content, client_message_id
    FROM (
      SELECT
        messages.id,
        messages.role,
        messages.sequence,
        messages.content,
        messages.client_message_id
      FROM ai_chat_messages AS messages
      JOIN ai_chats AS chats ON chats.id = messages.chat_id
      WHERE messages.chat_id = ?
        AND chats.user_id = ? AND ${languageFilter("chats")}
        AND messages.status = 'complete'
        AND (
          messages.role = 'assistant'
          OR EXISTS (
            SELECT 1
            FROM ai_chat_messages AS paired_assistant
            WHERE paired_assistant.chat_id = messages.chat_id
              AND paired_assistant.client_message_id = messages.client_message_id
              AND paired_assistant.role = 'assistant'
              AND paired_assistant.status = 'complete'
          )
        )
        ${exclusion}
        ${sequenceBoundary}
      ORDER BY messages.sequence DESC
      LIMIT ?
    )
    ORDER BY sequence
  `).bind(...bindings).all<Pick<
    MessageRow,
    "id" | "role" | "sequence" | "content" | "client_message_id"
  >>();
  return result.results.map((row) => ({
    id: row.id,
    role: row.role,
    sequence: Number(row.sequence),
    content: row.content,
    clientMessageId: row.client_message_id,
  }));
}
