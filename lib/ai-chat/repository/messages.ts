import { languageFilter } from "../../learning-context.ts";
import { parseAiChatTerminalTelemetry } from "../terminal-telemetry.ts";
import type { AiChatMessage } from "./models.ts";

export const AI_CHAT_MESSAGE_LIST_LIMIT = 200;

export type MessageRow = {
  id: string;
  role: "user" | "assistant";
  sequence: number;
  content: string;
  status: "complete" | "pending" | "failed";
  practice_context_json: string;
  client_message_id: string;
  provider: string | null;
  model: string | null;
  usage_json: string | null;
  error_code: string | null;
  terminal_json?: string | null;
  created_at: string;
  updated_at: string;
};

function parseJson(value: string | null, fallback: unknown) {
  if (value === null) return fallback;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fallback;
  }
}

export function mapMessage(row: MessageRow): AiChatMessage {
  return {
    id: row.id,
    role: row.role,
    sequence: Number(row.sequence),
    content: row.content,
    status: row.status,
    practiceContext: parseJson(row.practice_context_json, []),
    clientMessageId: row.client_message_id,
    provider: row.provider,
    model: row.model,
    usage: parseJson(row.usage_json, null),
    errorCode: row.error_code,
    terminal: parseAiChatTerminalTelemetry(row.terminal_json ?? null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const messageColumns = `
  messages.id,
  messages.role,
  messages.sequence,
  messages.content,
  messages.status,
  messages.practice_context_json,
  messages.client_message_id,
  messages.provider,
  messages.model,
  messages.usage_json,
  messages.error_code,
  messages.created_at,
  messages.updated_at
`;

export async function listMessages(db: D1Database, userId: string, chatId: string) {
  const result = await db.prepare(`
    SELECT bounded.*
    FROM (
      SELECT
        ${messageColumns},
        CASE WHEN messages.role = 'assistant' THEN (
          SELECT attempts.terminal_json
          FROM ai_chat_assistant_attempts AS attempts
          WHERE attempts.assistant_message_id = messages.id
          ORDER BY attempts.attempt_number DESC
          LIMIT 1
        ) ELSE NULL END AS terminal_json
      FROM ai_chat_messages AS messages
      JOIN ai_chats AS chats ON chats.id = messages.chat_id
      WHERE messages.chat_id = ? AND chats.user_id = ? AND ${languageFilter("chats")}
      ORDER BY messages.sequence DESC
      LIMIT ?
    ) AS bounded
    ORDER BY bounded.sequence
  `).bind(chatId, userId, AI_CHAT_MESSAGE_LIST_LIMIT).all<MessageRow>();
  return result.results.map(mapMessage);
}
