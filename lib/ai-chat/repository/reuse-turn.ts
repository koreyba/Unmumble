import { languageFilter } from "../../learning-context.ts";
import { serializeAiChatTerminalTelemetry } from "../terminal-telemetry.ts";
import { attemptLeaseExpiresAt, pendingTurnIsStale } from "./turn-lease.ts";
import { findTurn, type StoredTurn } from "./find-turn.ts";
import type { AiChatTurn } from "./models.ts";
import type { RepositoryContext } from "./context.ts";
import { touchChat } from "./chat-activity.ts";
import { repositoryError } from "./errors.ts";
import {
  cleanConfiguredProvenance,
  insertPendingAttempt,
  isSamePendingAttempt,
  type BeginTurnInput,
} from "./pending-attempt.ts";

export async function reuseTurn(
  { db, now, createId }: RepositoryContext,
  userId: string,
  chatId: string,
  input: BeginTurnInput,
  turn: StoredTurn,
): Promise<AiChatTurn> {
  if (turn.user.content !== input.content) {
    repositoryError("conflict", "Client message id was already used for different content.");
  }
  const timestamp = now();
  const recoverablePending = turn.assistant.status === "pending"
    && pendingTurnIsStale(
      turn.attempt?.status === "pending"
        ? turn.attempt.leaseExpiresAt
        : attemptLeaseExpiresAt(turn.assistant.updatedAt),
      timestamp,
    );
  if (turn.assistant.status !== "failed" && !recoverablePending) {
    return { state: "existing", ...turn };
  }
  const previousStatus = turn.assistant.status;
  const attempt = {
    userId, chatId, timestamp,
    userMessageId: turn.user.id,
    assistantMessageId: turn.assistant.id,
    attemptId: createId("attempt"),
    retryNumber: (turn.attempt?.attemptNumber || 0) + 1,
    configuredProvenance: cleanConfiguredProvenance(input.configuredProvenance),
  };
  let results: D1Result<unknown>[];
  try {
    results = await db.batch([
      db.prepare(`
        UPDATE ai_chat_assistant_attempts
        SET status = 'expired', error_code = 'generation_interrupted',
            terminal_json = ?,
            updated_at = ?, completed_at = ?
        WHERE id = ? AND status = 'pending'
      `).bind(
        serializeAiChatTerminalTelemetry({ termination: "lease_expired" }),
        timestamp,
        timestamp,
        turn.attempt?.id || "",
      ),
      db.prepare(`
        UPDATE ai_chat_messages
        SET content = '', status = 'pending', provider = NULL, model = NULL,
            usage_json = NULL, error_code = NULL, updated_at = ?
        WHERE id = ? AND chat_id = ? AND status = ? AND updated_at = ?
          AND EXISTS (
            SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ? AND ${languageFilter("ai_chats")}
          )
      `).bind(
        timestamp,
        turn.assistant.id,
        chatId,
        previousStatus,
        turn.assistant.updatedAt,
        chatId,
        userId,
      ),
      insertPendingAttempt(db, attempt),
      touchChat(db, userId, chatId, timestamp),
    ]);
  } catch {
    const raced = await findTurn(db, userId, chatId, input.clientMessageId);
    if (!raced) repositoryError("conflict", "Turn retry could not be persisted.");
    if (isSamePendingAttempt(raced, attempt)) {
      return { state: "retrying", ...raced };
    }
    return { state: "existing", ...raced };
  }
  const retried = await findTurn(db, userId, chatId, input.clientMessageId);
  if (!retried) repositoryError("conflict", "Turn retry could not be persisted.");
  return Number(results[2]?.meta.changes || 0) === 1
    ? { state: "retrying", ...retried }
    : { state: "existing", ...retried };
}
