import { serializeAiChatTerminalTelemetry } from "../terminal-telemetry.ts";
import type { RepositoryContext } from "./context.ts";
import { requireTurn } from "./find-turn.ts";
import type { AiChatTurn } from "./models.ts";
import { acceptsProviderResult, providerResultStatements } from "./provider-result.ts";
import { commitTerminalWrite, type TerminalReply } from "./terminal-write.ts";

export async function finishTurn(
  { db, now, replySlotId }: RepositoryContext,
  userId: string,
  chatId: string,
  clientMessageId: string,
  input: {
    attemptId: string;
    content: string;
    provider: string;
    model: string;
    usage?: unknown;
    terminal?: unknown;
  },
) {
  const existing = await requireTurn(db, userId, chatId, clientMessageId);
  const timestamp = now();
  const { attemptId } = input;
  if (!acceptsProviderResult(existing, attemptId, timestamp)) {
    return { state: "existing", ...existing } satisfies AiChatTurn;
  }

  const transition = { userId, chatId, clientMessageId, attemptId, timestamp, existing };
  const reply: TerminalReply = {
    status: "complete",
    content: input.content,
    provider: input.provider,
    model: input.model,
    usage: input.usage ?? null,
    errorCode: null,
    terminalJson: serializeAiChatTerminalTelemetry(input.terminal),
  };
  const completion = providerResultStatements(db, transition, reply);
  return commitTerminalWrite(db, transition, reply, "completion", () => {
    if (!replySlotId) return completion;
    // Transfer the reservation in this transaction even if its response is lost.
    // Deleting the chat later preserves consumed quota.
    return [
      ...completion,
      db.prepare(`
        INSERT INTO usage_counters (user_id, metric, period, generation, used)
        SELECT s.user_id, 'turns', s.period, s.id, 1 FROM ai_reply_slots s
        JOIN ai_chat_assistant_attempts a ON a.id = s.attempt_id
        WHERE s.id = ? AND s.user_id = ? AND s.attempt_id = ? AND a.status = 'complete'
        ON CONFLICT(user_id, metric, period) DO UPDATE SET used = used + 1
      `).bind(replySlotId, userId, attemptId),
      db.prepare("DELETE FROM ai_reply_slots WHERE id = ? AND user_id = ? AND attempt_id = ?")
        .bind(replySlotId, userId, attemptId),
    ];
  });
}
