import { languageFilter } from "../../learning-context.ts";
import { AI_CHAT_TITLE_MAX_CHARACTERS } from "../contracts.ts";
import { cleanSingleLine, truncateCharacters } from "./chat-text.ts";
import { getChatSummary } from "./chat-queries.ts";
import { repositoryError } from "./errors.ts";

export async function renameChat(db: D1Database, userId: string, chatId: string, title: string) {
  const cleaned = truncateCharacters(cleanSingleLine(title), AI_CHAT_TITLE_MAX_CHARACTERS);
  // A rename is not activity: updated_at keeps ordering the list by real conversation.
  const result = await db.prepare(`
    UPDATE ai_chats SET title = ? WHERE id = ? AND user_id = ? AND ${languageFilter("ai_chats")}
  `).bind(cleaned, chatId, userId).run();
  if (Number(result.meta.changes || 0) === 0) repositoryError("not_found", "Chat not found.");
  const summary = await getChatSummary(db, userId, chatId);
  if (!summary) repositoryError("not_found", "Chat not found.");
  return summary;
}
