import { hasActiveTurn, isOwnedChat } from "./chat-write-guards.ts";

const deletableChat = `${isOwnedChat} AND NOT ${hasActiveTurn}`;

export async function deleteOwnedChat(db: D1Database, userId: string, chatId: string, timestamp: string) {
  // Reports reference messages by convention, outside the chat's FK cascades.
  // Gate both writes on the same live lease and classify refusals in this batch.
  const bindings = [chatId, userId, timestamp];
  const [owned, , deleted] = await db.batch([
    db.prepare(`SELECT 1 FROM ai_chats WHERE ${isOwnedChat}`).bind(chatId, userId),
    db.prepare(`
      DELETE FROM feedback_submissions WHERE id IN (
        SELECT 'ai-report:' || id FROM ai_chat_messages
        WHERE chat_id = (SELECT id FROM ai_chats WHERE ${deletableChat})
      )
    `).bind(...bindings),
    db.prepare(`DELETE FROM ai_chats WHERE ${deletableChat}`).bind(...bindings),
  ]);
  if (!owned.results.length) return "not_found";
  return deleted.meta.changes ? "deleted" : "turn_in_progress";
}
