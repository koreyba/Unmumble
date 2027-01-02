import { languageFilter } from "../../learning-context.ts";
export function touchChat(db: D1Database, userId: string, chatId: string, timestamp: string) {
  return db.prepare(`UPDATE ai_chats SET updated_at = ? WHERE id = ? AND user_id = ? AND ${languageFilter("ai_chats")}`)
    .bind(timestamp, chatId, userId);
}
