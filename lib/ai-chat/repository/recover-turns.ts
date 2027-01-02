import { languageFilter } from "../../learning-context.ts";
import { serializeAiChatTerminalTelemetry } from "../terminal-telemetry.ts";
import { AI_CHAT_PENDING_LEASE_MS } from "./turn-lease.ts";

export function stalePendingTurnRecoveryStatements(
  db: D1Database,
  userId: string,
  chatId: string,
  timestamp: string,
) {
  const reference = Date.parse(timestamp);
  if (!Number.isFinite(reference)) return [];
  const staleBefore = new Date(reference - AI_CHAT_PENDING_LEASE_MS).toISOString();
  return [
    // Migration 0019 guarantees at most one pending attempt per chat. Look it
    // up first so SQLite can use the partial index instead of scanning retries.
    db.prepare(`
      UPDATE ai_chat_assistant_attempts
      SET status = 'expired', error_code = 'generation_interrupted',
          terminal_json = ?,
          updated_at = ?, completed_at = ?
      WHERE rowid = (
        SELECT rowid FROM ai_chat_assistant_attempts
        WHERE chat_id = ? AND status = 'pending'
      )
        AND user_id = ? AND lease_expires_at <= ?
        AND EXISTS (
          SELECT 1 FROM ai_chats WHERE id = ai_chat_assistant_attempts.chat_id AND ${languageFilter("ai_chats")}
        )
    `).bind(
      serializeAiChatTerminalTelemetry({ termination: "lease_expired" }),
      timestamp,
      timestamp,
      chatId,
      userId,
      timestamp,
    ),
    db.prepare(`
      UPDATE ai_chat_messages
      SET content = '', status = 'failed', provider = NULL, model = NULL,
          usage_json = NULL, error_code = 'generation_interrupted', updated_at = ?
      WHERE chat_id = ? AND role = 'assistant' AND status = 'pending'
        AND (
          updated_at <= ?
          OR EXISTS (
            SELECT 1
            FROM ai_chat_assistant_attempts AS attempts
            WHERE attempts.assistant_message_id = ai_chat_messages.id
              AND attempts.status = 'expired'
          )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM ai_chat_assistant_attempts AS active
          WHERE active.assistant_message_id = ai_chat_messages.id
            AND active.status = 'pending'
        )
        AND EXISTS (
          SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ? AND ${languageFilter("ai_chats")}
        )
    `).bind(timestamp, chatId, staleBefore, chatId, userId),
  ];
}

export async function recoverStalePendingTurns(
  db: D1Database, userId: string, chatId: string, timestamp: string,
) {
  const recoveryStatements = stalePendingTurnRecoveryStatements(db, userId, chatId, timestamp);
  if (recoveryStatements.length === 0) return;
  await db.batch([
    ...recoveryStatements,
    db.prepare(`
      UPDATE ai_chats
      SET updated_at = ?
      WHERE id = ? AND user_id = ? AND ${languageFilter("ai_chats")}
        AND EXISTS (
          SELECT 1
          FROM ai_chat_messages
          WHERE chat_id = ? AND role = 'assistant'
            AND status = 'failed' AND updated_at = ?
        )
    `).bind(timestamp, chatId, userId, chatId, timestamp),
  ]);
}
