import { languageFilter } from "../../learning-context.ts";
import type { AiChatMeaningMode } from "../contracts.ts";
import type { CreatedTargetDraft } from "./chat-targets.ts";

type CreatedChatPayloadRow = {
  chat_id: string;
  chat_title: string;
  explanation_language: string;
  native_language: string;
  chat_created_at: string;
  chat_updated_at: string;
  target_id: string | null;
  target_phrase_id: string | null;
  target_text_snapshot: string | null;
  target_meaning_mode: AiChatMeaningMode | null;
  target_selected_meaning_id: string | null;
  target_selected_meaning_snapshot: string | null;
  target_created_at: string | null;
  target_updated_at: string | null;
  message_id: string | null;
  message_role: "user" | "assistant" | null;
  message_sequence: number | null;
  message_content: string | null;
  message_status: "complete" | "pending" | "failed" | null;
  message_practice_context_json: string | null;
  message_client_message_id: string | null;
  message_provider: string | null;
  message_model: string | null;
  message_usage_json: string | null;
  message_error_code: string | null;
  message_created_at: string | null;
  message_updated_at: string | null;
};

// An ambiguous commit is a success only when every stored field matches our creation.
export async function createdChatPayloadMatches(db: D1Database, input: {
  userId: string;
  chatId: string;
  title: string;
  explanationLanguage: string | null;
  timestamp: string;
  targets: readonly CreatedTargetDraft[];
  openingMessageId: string | null;
  openingMessage: string;
}) {
  const result = await db.prepare(`
    SELECT
      chats.id AS chat_id,
      chats.title AS chat_title,
      chats.explanation_language, users.native_language,
      chats.created_at AS chat_created_at,
      chats.updated_at AS chat_updated_at,
      items.id AS target_id,
      items.phrase_id AS target_phrase_id,
      items.text_snapshot AS target_text_snapshot,
      items.meaning_mode AS target_meaning_mode,
      items.selected_meaning_id AS target_selected_meaning_id,
      items.selected_meaning_snapshot AS target_selected_meaning_snapshot,
      items.created_at AS target_created_at,
      items.updated_at AS target_updated_at,
      messages.id AS message_id,
      messages.role AS message_role,
      messages.sequence AS message_sequence,
      messages.content AS message_content,
      messages.status AS message_status,
      messages.practice_context_json AS message_practice_context_json,
      messages.client_message_id AS message_client_message_id,
      messages.provider AS message_provider,
      messages.model AS message_model,
      messages.usage_json AS message_usage_json,
      messages.error_code AS message_error_code,
      messages.created_at AS message_created_at,
      messages.updated_at AS message_updated_at
    FROM ai_chats AS chats JOIN users ON users.id = chats.user_id
    LEFT JOIN ai_chat_practice_items AS items ON items.chat_id = chats.id
    LEFT JOIN ai_chat_messages AS messages ON messages.chat_id = chats.id
    WHERE chats.id = ? AND chats.user_id = ? AND ${languageFilter("chats")}
  `).bind(input.chatId, input.userId).all<CreatedChatPayloadRow>();
  if (!result.results.length) return false;

  const targetRows = new Map<string, CreatedChatPayloadRow>();
  const messageRows = new Map<string, CreatedChatPayloadRow>();
  for (const row of result.results) {
    if (
      row.chat_id !== input.chatId
      || row.chat_title !== input.title
      || row.explanation_language !== (input.explanationLanguage ?? row.native_language)
      || row.chat_created_at !== input.timestamp
      || row.chat_updated_at !== input.timestamp
    ) {
      return false;
    }
    if (row.target_id) targetRows.set(row.target_id, row);
    if (row.message_id) messageRows.set(row.message_id, row);
  }
  if (targetRows.size !== input.targets.length) return false;
  for (const target of input.targets) {
    const row = targetRows.get(target.id);
    if (
      !row
      || row.target_phrase_id !== target.phraseId
      || row.target_text_snapshot !== target.text
      || row.target_meaning_mode !== target.meaningMode
      || row.target_selected_meaning_id !== target.selectedMeaningId
      || row.target_selected_meaning_snapshot !== target.selectedMeaningSnapshot
      || row.target_created_at !== input.timestamp
      || row.target_updated_at !== input.timestamp
    ) {
      return false;
    }
  }

  if (!input.openingMessageId) return messageRows.size === 0;
  if (messageRows.size !== 1) return false;
  const message = messageRows.get(input.openingMessageId);
  return Boolean(
    message
    && message.message_role === "assistant"
    && Number(message.message_sequence) === 1
    && message.message_content === input.openingMessage
    && message.message_status === "complete"
    && message.message_practice_context_json === "[]"
    && message.message_client_message_id === `opening:${input.chatId}`
    && message.message_provider === null
    && message.message_model === null
    && message.message_usage_json === null
    && message.message_error_code === null
    && message.message_created_at === input.timestamp
    && message.message_updated_at === input.timestamp
  );
}
