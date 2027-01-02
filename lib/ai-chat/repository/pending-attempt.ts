import { languageFilter } from "../../learning-context.ts";
import type { AiChatConfiguredProvenance } from "./models.ts";
import type { StoredTurn } from "./find-turn.ts";
import { cleanSingleLine } from "./chat-text.ts";
import { attemptLeaseExpiresAt } from "./turn-lease.ts";

export type BeginTurnInput = {
  clientMessageId: string;
  content: string;
  practiceContext: unknown;
  configuredProvenance?: AiChatConfiguredProvenance;
};

type PendingAttempt = {
  userId: string;
  chatId: string;
  userMessageId: string;
  assistantMessageId: string;
  attemptId: string;
  timestamp: string;
  configuredProvenance: AiChatConfiguredProvenance;
  retryNumber?: number;
};

export function cleanConfiguredProvenance(
  value: AiChatConfiguredProvenance | undefined,
): AiChatConfiguredProvenance {
  const provider = cleanSingleLine(value?.provider || "");
  const model = cleanSingleLine(value?.model || "");
  return {
    provider: provider && provider.length <= 80 ? provider : "unknown",
    model: model && model.length <= 240 ? model : "unknown",
  };
}

// An ambiguous commit belongs to this request only if both messages and the attempt match.
export function isSamePendingAttempt(turn: StoredTurn, expected: PendingAttempt) {
  return turn.user.id === expected.userMessageId
    && turn.assistant.id === expected.assistantMessageId
    && turn.assistant.status === "pending"
    && turn.attempt?.id === expected.attemptId
    && turn.attempt.status === "pending";
}

const insertAttempt = `
  INSERT INTO ai_chat_assistant_attempts (
    id, user_id, chat_id, user_message_id, assistant_message_id,
    attempt_number, status, lease_expires_at, configured_provider,
    configured_model, created_at, updated_at
  )
`;

export function insertPendingAttempt(db: D1Database, attempt: PendingAttempt) {
  const { userId, chatId, userMessageId, assistantMessageId, attemptId, timestamp, retryNumber } = attempt;
  const { provider, model } = attempt.configuredProvenance;
  const values = [
    attemptId, userId, chatId, userMessageId, assistantMessageId,
    retryNumber ?? 1, attemptLeaseExpiresAt(timestamp), provider, model, timestamp, timestamp,
  ];
  if (retryNumber === undefined) {
    return db.prepare(`${insertAttempt} VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`).bind(...values);
  }

  // A retry can only claim the assistant row transitioned by this batch.
  return db.prepare(`
    ${insertAttempt}
    SELECT ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?
    WHERE EXISTS (
      SELECT 1
      FROM ai_chat_messages AS messages
      JOIN ai_chats AS chats ON chats.id = messages.chat_id
      WHERE messages.id = ? AND messages.chat_id = ?
        AND messages.role = 'assistant' AND messages.status = 'pending'
        AND messages.updated_at = ? AND chats.user_id = ? AND ${languageFilter("chats")}
    )
  `).bind(...values, assistantMessageId, chatId, timestamp, userId);
}
