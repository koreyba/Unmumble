import type { RepositoryContext } from "./context.ts";
import { repositoryError } from "./errors.ts";
import { hasActiveTurn, isOwnedChat } from "./chat-access.ts";

export async function deleteChat({ db, now }: RepositoryContext, userId: string, chatId: string) {
  const timestamp = now();
  const deletableChat = `${isOwnedChat()} AND NOT ${hasActiveTurn}`;
  // Reports reference messages by convention, outside the chat's FK cascades.
  // Gate both writes on the same live lease and classify refusals in this batch.
  const bindings = [chatId, userId, timestamp];
  const [owned, , deleted] = await db.batch([
    db.prepare(`SELECT 1 FROM ai_chats WHERE ${isOwnedChat()}`).bind(chatId, userId),
    db.prepare(`
      DELETE FROM feedback_submissions WHERE id IN (
        SELECT 'ai-report:' || id FROM ai_chat_messages
        WHERE chat_id = (SELECT id FROM ai_chats WHERE ${deletableChat})
      )
    `).bind(...bindings),
    db.prepare(`DELETE FROM ai_chats WHERE ${deletableChat}`).bind(...bindings),
  ]);
  if (!owned.results.length) repositoryError("not_found", "Chat not found.");
  if (!deleted.meta.changes) repositoryError("turn_in_progress", "A reply is still being generated.");
}
