import { languageFilter, learningLanguage } from "../../learning-context.ts";
import { readVoice } from "../../chat-audio/contract.ts";
import { readCustomization } from "../customization/settings.ts";
import { preferredName, type NameFields } from "../../preferred-name.ts";
import { AI_CHAT_PREVIEW_SOURCE_CHARACTERS, toChatPreview } from "../preview.ts";
import type { AiChatSummary, AiChatDetail } from "./models.ts";
import type { RepositoryContext } from "./context.ts";
import { requireOwnedChat } from "./chat-access.ts";
import { listMessages } from "./messages.ts";
import { recoverStalePendingTurns } from "./recover-turns.ts";

export const AI_CHAT_LIST_LIMIT = 100;

type ChatRow = {
  id: string;
  title: string;
  explanation_language: string;
  target_count: number;
  message_count: number;
  preview_source: string | null;
  created_at: string;
  updated_at: string;
};

function mapChat(row: ChatRow): AiChatSummary {
  return {
    id: row.id,
    title: row.title,
    explanationLanguage: row.explanation_language,
    targetCount: Number(row.target_count),
    messageCount: Number(row.message_count),
    preview: toChatPreview(row.preview_source),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const summaryQuery = `
  SELECT
    chats.id,
    chats.title,
    chats.explanation_language,
    (SELECT COUNT(*) FROM ai_chat_practice_items AS items WHERE items.chat_id = chats.id) AS target_count,
    (SELECT COUNT(*) FROM ai_chat_messages AS messages WHERE messages.chat_id = chats.id) AS message_count,
    (
      SELECT substr(previews.content, 1, ${AI_CHAT_PREVIEW_SOURCE_CHARACTERS})
      FROM ai_chat_messages AS previews
      WHERE previews.chat_id = chats.id AND previews.content <> ''
      ORDER BY previews.sequence DESC
      LIMIT 1
    ) AS preview_source,
    chats.created_at,
    chats.updated_at
  FROM ai_chats AS chats
`;

export async function getChatSummary(db: D1Database, userId: string, chatId: string): Promise<AiChatSummary | null> {
  const row = await db.prepare(`
    ${summaryQuery}
    WHERE chats.id = ? AND chats.user_id = ? AND ${languageFilter("chats")}
    LIMIT 1
  `).bind(chatId, userId).first<ChatRow>();
  return row ? mapChat(row) : null;
}

export async function listChats(db: D1Database, userId: string) {
  const result = await db.prepare(`
    ${summaryQuery}
    WHERE chats.user_id = ? AND ${languageFilter("chats")}
    ORDER BY chats.updated_at DESC, chats.id DESC
    LIMIT ?
  `).bind(userId, AI_CHAT_LIST_LIMIT).all<ChatRow>();
  return result.results.map(mapChat);
}

// Read current preferences without copying personal data into chat summaries or saved turns.
export async function getGenerationSettings(db: D1Database, userId: string, chatId: string) {
  const row = await db.prepare(`
    SELECT users.display_name, users.given_name, users.preferred_name,
           users.chat_voice, users.chat_customization
    FROM ai_chats AS chats JOIN users ON users.id = chats.user_id
    WHERE chats.id = ? AND chats.user_id = ? AND ${languageFilter("chats")}
  `).bind(chatId, userId).first<NameFields & {
    chat_voice: string | null;
    chat_customization: string;
  }>();
  if (!row) return null;
  const demo = userId.startsWith("demo:");
  const chatVoice = !demo && readVoice(row.chat_voice);
  const customization = readCustomization(demo ? null : row.chat_customization, learningLanguage());
  return {
    customization,
    ...(chatVoice ? { chatVoice } : {}),
    preferredName: demo ? "" : preferredName(row),
  };
}

export async function getCurrentPracticeItems({ db, practiceReader }: RepositoryContext, userId: string, chatId: string) {
  await requireOwnedChat(db, userId, chatId);
  return practiceReader.readCurrentItems(userId, chatId);
}

export async function getChatAfterRecovery(
  { db, now, practiceReader }: RepositoryContext,
  userId: string,
  chatId: string,
): Promise<AiChatDetail | null> {
  await recoverStalePendingTurns(db, userId, chatId, now());
  const summary = await getChatSummary(db, userId, chatId);
  if (!summary) return null;
  const [targets, messages] = await Promise.all([
    practiceReader.readCurrentItems(userId, chatId),
    listMessages(db, userId, chatId),
  ]);
  return { ...summary, targets, messages };
}
