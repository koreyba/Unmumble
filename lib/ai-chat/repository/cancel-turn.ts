import { languageFilter } from "../../learning-context.ts";
import type { RepositoryContext } from "./context.ts";
import { requireTurn } from "./find-turn.ts";
import type { AiChatTurn } from "./models.ts";
import { commitTerminalWrite, failedReply } from "./terminal-write.ts";

export async function cancelTurn(
  { db, now }: RepositoryContext,
  userId: string,
  chatId: string,
  clientMessageId: string,
) {
  const existing = await requireTurn(db, userId, chatId, clientMessageId);
  const attempt = existing.attempt;
  // Stop may relabel a transport interruption and also works after lease expiry.
  const interrupted = existing.assistant.status === "failed"
    && existing.assistant.errorCode === "generation_interrupted"
    && attempt?.status === "failed"
    && attempt.errorCode === "generation_interrupted";
  const pending = existing.assistant.status === "pending" && attempt?.status === "pending";
  if (!attempt || (!pending && !interrupted)) {
    return { state: "existing", ...existing } satisfies AiChatTurn;
  }
  const timestamp = now();
  const attemptId = attempt.id;
  const transition = { userId, chatId, clientMessageId, attemptId, timestamp, existing };
  const reply = failedReply("generation_cancelled", null);
  return commitTerminalWrite(db, transition, reply, "cancellation", () => [
    db.prepare(`
      UPDATE ai_chat_messages
      SET content = '', status = 'failed', provider = NULL, model = NULL,
          usage_json = NULL, error_code = 'generation_cancelled', updated_at = ?
      WHERE chat_id = ? AND client_message_id = ? AND role = 'assistant'
        AND (
          status = 'pending'
          OR (status = 'failed' AND error_code = 'generation_interrupted')
        )
        AND EXISTS (
          SELECT 1
          FROM ai_chat_assistant_attempts AS attempts
          WHERE attempts.id = ?
            AND attempts.user_id = ?
            AND attempts.chat_id = ?
            AND attempts.user_message_id = ?
            AND attempts.assistant_message_id = ai_chat_messages.id
            AND (
              attempts.status = 'pending'
              OR (
                attempts.status = 'failed'
                AND attempts.error_code = 'generation_interrupted'
              )
            )
        )
        AND EXISTS (
          SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ? AND ${languageFilter("ai_chats")}
        )
    `).bind(
      timestamp,
      chatId,
      clientMessageId,
      attemptId,
      userId,
      chatId,
      existing.user.id,
      chatId,
      userId,
    ),
    db.prepare(`
      UPDATE ai_chat_assistant_attempts
      SET status = 'failed', provider = NULL, model = NULL, usage_json = NULL,
          error_code = 'generation_cancelled', terminal_json = NULL,
          updated_at = ?, completed_at = ?
      WHERE id = ? AND user_id = ? AND chat_id = ?
        AND (
          status = 'pending'
          OR (status = 'failed' AND error_code = 'generation_interrupted')
        )
        AND EXISTS (
          SELECT 1
          FROM ai_chat_messages
          WHERE id = ai_chat_assistant_attempts.assistant_message_id
            AND status = 'failed'
            AND error_code = 'generation_cancelled'
            AND updated_at = ?
        )
    `).bind(timestamp, timestamp, attemptId, userId, chatId, timestamp),
    db.prepare(`
      UPDATE ai_chats SET updated_at = ?
      WHERE id = ? AND user_id = ? AND ${languageFilter("ai_chats")}
        AND EXISTS (
          SELECT 1 FROM ai_chat_assistant_attempts
          WHERE id = ? AND status = 'failed'
            AND error_code = 'generation_cancelled' AND updated_at = ?
        )
    `).bind(timestamp, chatId, userId, attemptId, timestamp),
  ]);
}
