import { languages } from "../../learning-language.ts";
import { languageFilter, learningLanguage } from "../../learning-context.ts";
import { AI_CHAT_LIMITS, type AiChatTargetInput } from "../contracts.ts";
import type { VocabularyPracticeTargetDraft as TargetDraft } from "../../vocabulary/practice-reader.ts";
import type { RepositoryContext } from "./context.ts";
import { cleanSingleLine, truncateCharacters } from "./chat-text.ts";
import { getChatAfterRecovery } from "./chat-queries.ts";
import { createTargetInsert, resolveTargets, type CreatedTargetDraft } from "./chat-targets.ts";
import { createdChatPayloadMatches } from "./verify-created-chat.ts";
import { repositoryError } from "./errors.ts";

export const AI_CHAT_ACCOUNT_LIMIT = 100;

function cleanContext(value: string) {
  return value.normalize("NFKC").trim().replace(/\r\n?/gu, "\n");
}

function deriveTitle(targets: readonly TargetDraft[]) {
  if (!targets.length) return languages[learningLanguage()].newChatTitle;
  const first = truncateCharacters(targets[0].text, 72);
  return targets.length === 1 ? first : `${first} +${targets.length - 1}`;
}

export async function createChat(
  context: RepositoryContext,
  userId: string,
  input: {
    targets?: readonly AiChatTargetInput[];
    explanationLanguage?: string;
    openingMessage?: string;
  } = {},
) {
  const { db, now, createId, practiceReader } = context;
  const targets = await resolveTargets(practiceReader, userId, input.targets || []);
  const timestamp = now();
  const chatId = createId("chat");
  const language = truncateCharacters(cleanSingleLine(input.explanationLanguage || ""), 35) || null;
  const title = deriveTitle(targets);
  const openingMessage = input.openingMessage === undefined
    ? ""
    : cleanContext(input.openingMessage);
  if ([...openingMessage].length > AI_CHAT_LIMITS.messageCharacters) {
    repositoryError("invalid_target", "Opening message is too long.");
  }
  const createdTargets = targets.map((target): CreatedTargetDraft => ({
    id: createId("target"),
    ...target,
  }));
  const openingMessageId = openingMessage ? createId("message") : null;
  const statements = [
    db.prepare(`
      INSERT INTO ai_chats (
        id, user_id, title, explanation_language, created_at, updated_at, learning_language
      )
      SELECT ?, users.id, ?, COALESCE(?, users.native_language), ?, ?, ?
      FROM users WHERE users.id = ? AND (
        SELECT COUNT(*) FROM ai_chats WHERE user_id = ?
      ) < ?
    `).bind(
      chatId,
      title,
      language,
      timestamp,
      timestamp,
      learningLanguage(),
      userId,
      userId,
      AI_CHAT_ACCOUNT_LIMIT,
    ),
    ...createdTargets.map((target) => createTargetInsert(db, userId, chatId, target, timestamp)),
  ];
  if (openingMessage) {
    statements.push(db.prepare(`
      INSERT INTO ai_chat_messages (
        id, chat_id, role, sequence, content, status, practice_context_json,
        client_message_id, provider, model, usage_json, error_code, created_at, updated_at
      )
      SELECT ?, ?, 'assistant', 1, ?, 'complete', '[]', ?,
        NULL, NULL, NULL, NULL, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM ai_chats WHERE id = ? AND user_id = ? AND ${languageFilter("ai_chats")}
      )
    `).bind(
      openingMessageId,
      chatId,
      openingMessage,
      `opening:${chatId}`,
      timestamp,
      timestamp,
      chatId,
      userId,
    ));
  }
  let results: D1Result<unknown>[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    const exactPayloadCommitted = await createdChatPayloadMatches(db, {
      userId,
      chatId,
      title,
      explanationLanguage: language,
      timestamp,
      targets: createdTargets,
      openingMessageId,
      openingMessage,
    });
    if (!exactPayloadCommitted) throw error;
    const recovered = await getChatAfterRecovery(context, userId, chatId);
    if (!recovered) repositoryError("conflict", "Chat could not be recovered.");
    return recovered;
  }
  if (Number(results[0]?.meta.changes || 0) !== 1) {
    repositoryError("chat_limit_reached", "Chat account limit reached.");
  }
  const chat = await getChatAfterRecovery(context, userId, chatId);
  if (!chat) repositoryError("conflict", "Chat could not be persisted.");
  return chat;
}
