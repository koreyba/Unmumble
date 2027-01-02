import { voiceId } from "../../dictation/draft.ts";
import { markDictationSent } from "../../dictation/usage.ts";
import { prepareChatUsage } from "../../progress/chat-usage.ts";
import { hasActiveTurn, isOwnedChat, requireOwnedChat } from "./chat-access.ts";
import { findTurn } from "./find-turn.ts";
import { stalePendingTurnRecoveryStatements } from "./recover-turns.ts";
import { reuseTurn } from "./reuse-turn.ts";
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

const appendMessage = `
  INSERT INTO ai_chat_messages (
    id, chat_id, role, sequence, content, status, practice_context_json,
    client_message_id, created_at, updated_at
  ) VALUES (
    ?, ?, ?,
    (SELECT COALESCE(MAX(sequence), 0) + 1 FROM ai_chat_messages WHERE chat_id = ?),
    ?, ?, ?, ?, ?, ?
  )
`;

export async function beginTurn(
  context: RepositoryContext,
  userId: string,
  chatId: string,
  input: BeginTurnInput,
): Promise<AiChatTurn> {
  const { db, now, createId } = context;
  await requireOwnedChat(db, userId, chatId);
  const existing = await findTurn(db, userId, chatId, input.clientMessageId);
  if (existing) return reuseTurn(context, userId, chatId, input, existing);

  const timestamp = now();
  const practiceContextJson = JSON.stringify(input.practiceContext ?? []);
  const userMessageId = createId("message");
  const assistantMessageId = createId("message");
  const attempt = {
    userId, chatId, timestamp, userMessageId, assistantMessageId,
    attemptId: createId("attempt"),
    configuredProvenance: cleanConfiguredProvenance(input.configuredProvenance),
  };
  const recoveryStatements = stalePendingTurnRecoveryStatements(db, userId, chatId, timestamp);
  // A stats write must never roll back a message or prevent the tutor from replying.
  const reportMiss = () => console.warn("Could not record chat vocabulary progress.");
  const credit = await prepareChatUsage(db, userId, {
    id: userMessageId, createdAt: timestamp, content: input.content, clientMessageId: input.clientMessageId,
  }).catch(reportMiss);
  const creditWords = () => credit?.().catch(reportMiss);
  try {
    await db.batch([
      ...recoveryStatements,
      db.prepare(appendMessage).bind(
        userMessageId, chatId, "user", chatId, input.content, "complete",
        practiceContextJson, input.clientMessageId, timestamp, timestamp,
      ),
      db.prepare(appendMessage).bind(
        assistantMessageId, chatId, "assistant", chatId, "", "pending",
        practiceContextJson, input.clientMessageId, timestamp, timestamp,
      ),
      insertPendingAttempt(db, attempt),
      ...(voiceId(input.clientMessageId)
        ? [markDictationSent(db, userId, input.clientMessageId, timestamp, input.content)]
        : []),
      touchChat(db, userId, chatId, timestamp),
    ]);
  } catch (error) {
    const raced = await findTurn(db, userId, chatId, input.clientMessageId);
    if (!raced) {
      const chat = await db.prepare(`
        SELECT ${hasActiveTurn} AS active FROM ai_chats WHERE ${isOwnedChat()}
      `).bind(chatId, userId, timestamp).first<{ active: number }>();
      if (!chat) repositoryError("not_found", "Chat not found.");
      if (chat.active) repositoryError("turn_in_progress", "Another turn is already running.");
      throw error;
    }
    if (isSamePendingAttempt(raced, attempt)) {
      await creditWords();
      return { state: "created", ...raced };
    }
    return reuseTurn(context, userId, chatId, input, raced);
  }
  const [created] = await Promise.all([findTurn(db, userId, chatId, input.clientMessageId), creditWords()]);
  if (!created) repositoryError("conflict", "Turn could not be persisted.");
  return { state: "created", ...created };
}
