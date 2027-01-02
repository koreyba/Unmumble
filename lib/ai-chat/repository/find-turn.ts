import { languageFilter } from "../../learning-context.ts";
import { parseAiChatTerminalTelemetry } from "../terminal-telemetry.ts";
import type { AiChatAssistantAttempt, AiChatTurn } from "./models.ts";
import { mapMessage, messageColumns, type MessageRow } from "./messages.ts";
import { repositoryError } from "./errors.ts";

export type StoredTurn = Omit<AiChatTurn, "state">;

type AttemptRow = {
  id: string;
  attempt_number: number;
  status: "pending" | "complete" | "failed" | "expired";
  lease_expires_at: string;
  configured_provider: string;
  configured_model: string;
  error_code: string | null;
  terminal_json: string | null;
  created_at: string;
  updated_at: string;
};

function mapAttempt(row: AttemptRow): AiChatAssistantAttempt {
  return {
    id: row.id,
    attemptNumber: Number(row.attempt_number),
    status: row.status,
    leaseExpiresAt: row.lease_expires_at,
    configuredProvenance: {
      provider: row.configured_provider,
      model: row.configured_model,
    },
    errorCode: row.error_code,
    terminal: parseAiChatTerminalTelemetry(row.terminal_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function findTurn(db: D1Database, userId: string, chatId: string, clientMessageId: string) {
  const result = await db.prepare(`
    SELECT
      ${messageColumns}
    FROM ai_chat_messages AS messages
    JOIN ai_chats AS chats ON chats.id = messages.chat_id
    WHERE messages.chat_id = ?
      AND messages.client_message_id = ?
      AND chats.user_id = ? AND ${languageFilter("chats")}
    ORDER BY messages.sequence
  `).bind(chatId, clientMessageId, userId).all<MessageRow>();
  if (!result.results.length) return null;
  const messages = result.results.map(mapMessage);
  const user = messages.find((message) => message.role === "user");
  const assistant = messages.find((message) => message.role === "assistant");
  if (!user || !assistant) repositoryError("conflict", "Stored turn is incomplete.");
  const attemptRow = await db.prepare(`
    SELECT
      attempts.id,
      attempts.attempt_number,
      attempts.status,
      attempts.lease_expires_at,
      attempts.configured_provider,
      attempts.configured_model,
      attempts.error_code,
      attempts.terminal_json,
      attempts.created_at,
      attempts.updated_at
    FROM ai_chat_assistant_attempts AS attempts
    WHERE attempts.user_id = ?
      AND attempts.chat_id = ?
      AND attempts.user_message_id = ?
      AND attempts.assistant_message_id = ?
    ORDER BY attempts.attempt_number DESC
    LIMIT 1
  `).bind(userId, chatId, user.id, assistant.id).first<AttemptRow>();
  return { user, assistant, attempt: attemptRow ? mapAttempt(attemptRow) : null };
}

export async function requireTurn(db: D1Database, userId: string, chatId: string, clientMessageId: string) {
  const turn = await findTurn(db, userId, chatId, clientMessageId);
  if (!turn) repositoryError("not_found", "Turn not found.");
  return turn;
}
