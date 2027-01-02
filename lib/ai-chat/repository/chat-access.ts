import { languageFilter } from "../../learning-context.ts";
import { repositoryError } from "./errors.ts";

// Shared bindings: ?1 chat ID, ?2 user ID, ?3 lease check time in UTC.
export function isOwnedChat() {
  return `id = ?1 AND user_id = ?2 AND ${languageFilter("ai_chats")}`;
}
export const hasActiveTurn = `EXISTS (
  SELECT 1 FROM ai_chat_assistant_attempts
  WHERE chat_id = ?1 AND user_id = ?2 AND status = 'pending' AND lease_expires_at > ?3
)`;

export async function requireOwnedChat(db: D1Database, userId: string, chatId: string) {
  const chat = await db.prepare(`SELECT 1 FROM ai_chats WHERE ${isOwnedChat()}`)
    .bind(chatId, userId).first();
  if (!chat) repositoryError("not_found", "Chat not found.");
}
