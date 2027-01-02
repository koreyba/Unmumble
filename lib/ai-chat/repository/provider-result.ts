import { languageFilter } from "../../learning-context.ts";
import type { StoredTurn } from "./find-turn.ts";
import type { TerminalReply, TurnTransition } from "./terminal-write.ts";
import { pendingTurnIsStale } from "./turn-lease.ts";

export function acceptsProviderResult(turn: StoredTurn, attemptId: string, timestamp: string) {
  return turn.assistant.status === "pending"
    && turn.attempt?.id === attemptId
    && turn.attempt.status === "pending"
    && !pendingTurnIsStale(turn.attempt.leaseExpiresAt, timestamp);
}

// Success and failure both require a current, live lease. Stop has different
// eligibility rules and therefore builds its own statements.
export function providerResultStatements(db: D1Database, transition: TurnTransition, reply: TerminalReply) {
  const { userId, chatId, clientMessageId, attemptId, timestamp, existing } = transition;
  const { status, content, provider, model, usage, errorCode, terminalJson } = reply;
  const usageJson = usage == null ? null : JSON.stringify(usage);
  return [
    db.prepare(`
      UPDATE ai_chat_messages
      SET content = ?, status = ?, provider = ?, model = ?, usage_json = ?,
          error_code = ?, updated_at = ?
      WHERE chat_id = ? AND client_message_id = ? AND role = 'assistant'
        AND status = 'pending'
        AND EXISTS (
          SELECT 1
          FROM ai_chat_assistant_attempts AS attempts
          WHERE attempts.id = ?
            AND attempts.user_id = ?
            AND attempts.chat_id = ?
            AND attempts.user_message_id = ?
            AND attempts.assistant_message_id = ai_chat_messages.id
            AND attempts.status = 'pending'
            AND attempts.lease_expires_at > ?
        )
        AND EXISTS (
          SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ? AND ${languageFilter("ai_chats")}
        )
    `).bind(
      content, status, provider, model, usageJson, errorCode, timestamp,
      chatId, clientMessageId, attemptId, userId, chatId, existing.user.id, timestamp, chatId, userId,
    ),
    db.prepare(`
      UPDATE ai_chat_assistant_attempts
      SET status = ?, provider = ?, model = ?, usage_json = ?,
          error_code = ?, terminal_json = ?, updated_at = ?, completed_at = ?
      WHERE id = ? AND user_id = ? AND chat_id = ? AND status = 'pending'
        AND lease_expires_at > ?
        AND EXISTS (
          SELECT 1
          FROM ai_chat_messages
          WHERE id = ai_chat_assistant_attempts.assistant_message_id
            AND status = ? AND updated_at = ?
        )
    `).bind(
      status, provider, model, usageJson, errorCode, terminalJson, timestamp, timestamp,
      attemptId, userId, chatId, timestamp, status, timestamp,
    ),
    db.prepare(`
      UPDATE ai_chats SET updated_at = ?
      WHERE id = ? AND user_id = ? AND ${languageFilter("ai_chats")}
        AND EXISTS (
          SELECT 1 FROM ai_chat_assistant_attempts
          WHERE id = ? AND status = ? AND updated_at = ?
        )
    `).bind(timestamp, chatId, userId, attemptId, status, timestamp),
  ];
}
