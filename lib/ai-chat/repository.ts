import {
  AI_CHAT_LIMITS,
  AI_CHAT_TITLE_MAX_CHARACTERS,
  isMeaningMode,
  type AiChatMeaningMode,
  type AiChatTargetInput,
} from "./contracts.ts";
import {
  createVocabularyPracticeReader,
  VocabularyPracticeReaderError,
  type VocabularyPracticeTargetDraft,
} from "../vocabulary/practice-reader.ts";
import { parseAiChatTerminalTelemetry, serializeAiChatTerminalTelemetry } from "./terminal-telemetry.ts";
import { voiceId } from "../dictation/draft.ts";
import { markDictationSent } from "../dictation/usage.ts";
import { prepareChatUsage } from "../progress/chat-usage.ts";
import type { AiChatConfiguredProvenance, AiChatMessage, AiChatAssistantAttempt, AiChatTurn } from "./repository/models.ts";
import type { RepositoryOptions } from "./repository/context.ts";
import { repositoryError } from "./repository/errors.ts";
import { deleteOwnedChat } from "./repository/delete-chat.ts";
import { hasActiveTurn, isOwnedChat, requireOwnedChat } from "./repository/chat-access.ts";
import {
  getChatAfterRecovery,
  getChatSummary,
  getCurrentPracticeItems,
  getGenerationSettings,
  listChats,
} from "./repository/chat-queries.ts";
import { getCanonicalHistory } from "./repository/canonical-history.ts";
import { findTurn } from "./repository/find-turn.ts";
import { stalePendingTurnRecoveryStatements } from "./repository/recover-turns.ts";
import { attemptLeaseExpiresAt, pendingTurnIsStale } from "./repository/turn-lease.ts";

export { VOCABULARY_LEGACY_MEANING_ID as AI_CHAT_LEGACY_MEANING_ID } from "../vocabulary/contracts.ts";
export { AI_CHAT_PREVIEW_CHARACTERS, toChatPreview } from "./preview.ts";
export { AI_CHAT_PENDING_LEASE_MS } from "./repository/turn-lease.ts";
export { AI_CHAT_LIST_LIMIT } from "./repository/chat-queries.ts";
export { AI_CHAT_MESSAGE_LIST_LIMIT } from "./repository/messages.ts";
export { AiChatRepositoryError, type AiChatRepositoryErrorCode } from "./repository/errors.ts";
export type * from "./repository/models.ts";

export const AI_CHAT_ACCOUNT_LIMIT = 100;

type TargetDraft = VocabularyPracticeTargetDraft;

type CreatedTargetDraft = TargetDraft & { id: string };

type CreatedChatPayloadRow = {
  chat_id: string;
  chat_title: string;
  explanation_language: string;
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

function cleanSingleLine(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ");
}

function cleanContext(value: string) {
  return value.normalize("NFKC").trim().replace(/\r\n?/gu, "\n");
}

function truncateCharacters(value: string, maximum: number) {
  return [...value].slice(0, maximum).join("");
}

function cleanConfiguredProvenance(
  value: AiChatConfiguredProvenance | undefined,
): AiChatConfiguredProvenance {
  const provider = cleanSingleLine(value?.provider || "");
  const model = cleanSingleLine(value?.model || "");
  return {
    provider: provider && provider.length <= 80 ? provider : "unknown",
    model: model && model.length <= 240 ? model : "unknown",
  };
}

function defaultCreateId(kind: "chat" | "target" | "message" | "attempt") {
  return `${kind}-${crypto.randomUUID()}`;
}

function deriveTitle(targets: readonly TargetDraft[]) {
  if (!targets.length) return "New vocabulary practice";
  const first = truncateCharacters(targets[0].text, 72);
  return targets.length === 1 ? first : `${first} +${targets.length - 1}`;
}

export function createAiChatRepository(
  db: D1Database,
  options: RepositoryOptions = {},
) {
  const createId = options.createId || defaultCreateId;
  const now = options.now || (() => new Date().toISOString());
  const practiceReader = options.practiceReader || createVocabularyPracticeReader(db, {
    meaningsPerTarget: AI_CHAT_LIMITS.meaningsPerTarget,
  });
  const context = { db, now, createId, practiceReader, replySlotId: options.replySlotId };

  async function resolveTarget(userId: string, input: AiChatTargetInput): Promise<TargetDraft> {
    const meaningMode: unknown = input.meaningMode;
    if (!isMeaningMode(meaningMode)) {
      repositoryError("invalid_target", "Unsupported meaning mode.");
    }
    if (input.source === "ad_hoc") {
      const text = cleanSingleLine(input.text);
      if (
        !text
        || [...text].length > AI_CHAT_LIMITS.targetTextCharacters
        || meaningMode === "selected"
      ) {
        repositoryError("invalid_target", "Invalid ad-hoc target.");
      }
      return {
        phraseId: null,
        text,
        meaningMode,
        selectedMeaningId: null,
        selectedMeaningSnapshot: "",
      };
    }

    try {
      return await practiceReader.resolveSavedTarget(userId, {
        phraseId: input.phraseId,
        meaningMode,
        selectedMeaningId: input.selectedMeaningId,
      });
    } catch (error) {
      if (error instanceof VocabularyPracticeReaderError) {
        repositoryError(error.code, error.message);
      }
      throw error;
    }
  }

  async function resolveTargets(userId: string, targets: readonly AiChatTargetInput[]) {
    if (targets.length > AI_CHAT_LIMITS.targetCount) {
      repositoryError("target_limit", "Too many practice targets.");
    }
    const resolved: TargetDraft[] = [];
    // Resolved one by one on purpose: the first invalid target decides the error, deterministically.
    for (const target of targets) resolved.push(await resolveTarget(userId, target)); // NOSONAR
    return resolved;
  }

  function targetInsert(chatId: string, target: TargetDraft, timestamp: string) {
    return db.prepare(`
      INSERT INTO ai_chat_practice_items (
        id, chat_id, phrase_id, text_snapshot, meaning_mode, selected_meaning_id,
        selected_meaning_snapshot, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      createId("target"),
      chatId,
      target.phraseId,
      target.text,
      target.meaningMode,
      target.selectedMeaningId,
      target.selectedMeaningSnapshot,
      timestamp,
      timestamp,
    );
  }

  function createTargetInsert(
    userId: string,
    chatId: string,
    target: CreatedTargetDraft,
    timestamp: string,
  ) {
    return db.prepare(`
      INSERT INTO ai_chat_practice_items (
        id, chat_id, phrase_id, text_snapshot, meaning_mode, selected_meaning_id,
        selected_meaning_snapshot, created_at, updated_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM ai_chats WHERE id = ? AND user_id = ?
      )
    `).bind(
      target.id,
      chatId,
      target.phraseId,
      target.text,
      target.meaningMode,
      target.selectedMeaningId,
      target.selectedMeaningSnapshot,
      timestamp,
      timestamp,
      chatId,
      userId,
    );
  }

  async function createdChatPayloadMatches(input: {
    userId: string;
    chatId: string;
    title: string;
    explanationLanguage: string;
    timestamp: string;
    targets: readonly CreatedTargetDraft[];
    openingMessageId: string | null;
    openingMessage: string;
  }) {
    const result = await db.prepare(`
      SELECT
        chats.id AS chat_id,
        chats.title AS chat_title,
        chats.explanation_language,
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
      FROM ai_chats AS chats
      LEFT JOIN ai_chat_practice_items AS items ON items.chat_id = chats.id
      LEFT JOIN ai_chat_messages AS messages ON messages.chat_id = chats.id
      WHERE chats.id = ? AND chats.user_id = ?
    `).bind(input.chatId, input.userId).all<CreatedChatPayloadRow>();
    if (!result.results.length) return false;

    const targetRows = new Map<string, CreatedChatPayloadRow>();
    const messageRows = new Map<string, CreatedChatPayloadRow>();
    for (const row of result.results) {
      if (
        row.chat_id !== input.chatId
        || row.chat_title !== input.title
        || row.explanation_language !== input.explanationLanguage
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

  async function renameChat(userId: string, chatId: string, title: string) {
    const cleaned = truncateCharacters(cleanSingleLine(title), AI_CHAT_TITLE_MAX_CHARACTERS);
    // A rename is not activity: updated_at keeps ordering the list by real conversation.
    const result = await db.prepare(`
      UPDATE ai_chats SET title = ? WHERE id = ? AND user_id = ?
    `).bind(cleaned, chatId, userId).run();
    if (Number(result.meta.changes || 0) === 0) repositoryError("not_found", "Chat not found.");
    const summary = await getChatSummary(db, userId, chatId);
    if (!summary) repositoryError("not_found", "Chat not found.");
    return summary;
  }

  async function deleteChat(userId: string, chatId: string) {
    const outcome = await deleteOwnedChat(db, userId, chatId, now());
    if (outcome === "not_found") repositoryError("not_found", "Chat not found.");
    if (outcome === "turn_in_progress") repositoryError("turn_in_progress", "A reply is still being generated.");
  }

  async function createChat(
    userId: string,
    input: {
      targets?: readonly AiChatTargetInput[];
      explanationLanguage?: string;
      openingMessage?: string;
    } = {},
  ) {
    const targets = await resolveTargets(userId, input.targets || []);
    const timestamp = now();
    const chatId = createId("chat");
    const language = truncateCharacters(cleanSingleLine(input.explanationLanguage || "ru"), 35) || "ru";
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
          id, user_id, title, explanation_language, created_at, updated_at
        )
        SELECT ?, ?, ?, ?, ?, ?
        WHERE (
          SELECT COUNT(*) FROM ai_chats WHERE user_id = ?
        ) < ?
      `).bind(
        chatId,
        userId,
        title,
        language,
        timestamp,
        timestamp,
        userId,
        AI_CHAT_ACCOUNT_LIMIT,
      ),
      ...createdTargets.map((target) => createTargetInsert(userId, chatId, target, timestamp)),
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
          SELECT 1 FROM ai_chats WHERE id = ? AND user_id = ?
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
      const exactPayloadCommitted = await createdChatPayloadMatches({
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
      repositoryError("conflict", "Chat account limit reached.");
    }
    const chat = await getChatAfterRecovery(context, userId, chatId);
    if (!chat) repositoryError("conflict", "Chat could not be persisted.");
    return chat;
  }

  async function replacePracticeItems(
    userId: string,
    chatId: string,
    inputs: readonly AiChatTargetInput[],
  ) {
    await requireOwnedChat(db, userId, chatId);
    const targets = await resolveTargets(userId, inputs);
    const timestamp = now();
    await db.batch([db.prepare(`
        DELETE FROM ai_chat_practice_items
        WHERE chat_id = ?
          AND EXISTS (
            SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ?
          )
      `).bind(chatId, chatId, userId),
      ...targets.map((target) => targetInsert(chatId, target, timestamp)),
      db.prepare("UPDATE ai_chats SET updated_at = ? WHERE id = ? AND user_id = ?")
        .bind(timestamp, chatId, userId),
    ]);
    return practiceReader.readCurrentItems(userId, chatId);
  }

  async function reuseTurn(
    userId: string,
    chatId: string,
    input: {
      clientMessageId: string;
      content: string;
      configuredProvenance?: AiChatConfiguredProvenance;
    },
    turn: {
      user: AiChatMessage;
      assistant: AiChatMessage;
      attempt: AiChatAssistantAttempt | null;
    },
  ): Promise<AiChatTurn> {
    if (turn.user.content !== input.content) {
      repositoryError("conflict", "Client message id was already used for different content.");
    }
    const timestamp = now();
    const recoverablePending = turn.assistant.status === "pending"
      && pendingTurnIsStale(
        turn.attempt?.status === "pending"
          ? turn.attempt.leaseExpiresAt
          : attemptLeaseExpiresAt(turn.assistant.updatedAt),
        timestamp,
      );
    if (turn.assistant.status !== "failed" && !recoverablePending) {
      return { state: "existing", ...turn };
    }
    const previousStatus = turn.assistant.status;
    const attemptId = createId("attempt");
    const attemptNumber = (turn.attempt?.attemptNumber || 0) + 1;
    const leaseExpiresAt = attemptLeaseExpiresAt(timestamp);
    const configuredProvenance = cleanConfiguredProvenance(input.configuredProvenance);
    let results: D1Result<unknown>[];
    try {
      results = await db.batch([
        db.prepare(`
          UPDATE ai_chat_assistant_attempts
          SET status = 'expired', error_code = 'generation_interrupted',
              terminal_json = ?,
              updated_at = ?, completed_at = ?
          WHERE id = ? AND status = 'pending'
        `).bind(
          serializeAiChatTerminalTelemetry({ termination: "lease_expired" }),
          timestamp,
          timestamp,
          turn.attempt?.id || "",
        ),
        db.prepare(`
          UPDATE ai_chat_messages
          SET content = '', status = 'pending', provider = NULL, model = NULL,
              usage_json = NULL, error_code = NULL, updated_at = ?
          WHERE id = ? AND chat_id = ? AND status = ? AND updated_at = ?
            AND EXISTS (
              SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ?
            )
        `).bind(
          timestamp,
          turn.assistant.id,
          chatId,
          previousStatus,
          turn.assistant.updatedAt,
          chatId,
          userId,
        ),
        db.prepare(`
          INSERT INTO ai_chat_assistant_attempts (
            id, user_id, chat_id, user_message_id, assistant_message_id,
            attempt_number, status, lease_expires_at, configured_provider,
            configured_model, created_at, updated_at
          )
          SELECT ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?
          WHERE EXISTS (
            SELECT 1
            FROM ai_chat_messages AS messages
            JOIN ai_chats AS chats ON chats.id = messages.chat_id
            WHERE messages.id = ? AND messages.chat_id = ?
              AND messages.role = 'assistant' AND messages.status = 'pending'
              AND messages.updated_at = ? AND chats.user_id = ?
          )
        `).bind(
          attemptId,
          userId,
          chatId,
          turn.user.id,
          turn.assistant.id,
          attemptNumber,
          leaseExpiresAt,
          configuredProvenance.provider,
          configuredProvenance.model,
          timestamp,
          timestamp,
          turn.assistant.id,
          chatId,
          timestamp,
          userId,
        ),
        db.prepare("UPDATE ai_chats SET updated_at = ? WHERE id = ? AND user_id = ?")
          .bind(timestamp, chatId, userId),
      ]);
    } catch {
      const raced = await findTurn(db, userId, chatId, input.clientMessageId);
      if (!raced) repositoryError("conflict", "Turn retry could not be persisted.");
      if (
        raced.user.id === turn.user.id
        && raced.assistant.id === turn.assistant.id
        && raced.assistant.status === "pending"
        && raced.attempt?.id === attemptId
        && raced.attempt.status === "pending"
      ) {
        return { state: "retrying", ...raced };
      }
      return { state: "existing", ...raced };
    }
    const retried = await findTurn(db, userId, chatId, input.clientMessageId);
    if (!retried) repositoryError("conflict", "Turn retry could not be persisted.");
    return Number(results[2]?.meta.changes || 0) === 1
      ? { state: "retrying", ...retried }
      : { state: "existing", ...retried };
  }

  async function beginTurn(
    userId: string,
    chatId: string,
    input: {
      clientMessageId: string;
      content: string;
      practiceContext: unknown;
      configuredProvenance?: AiChatConfiguredProvenance;
    },
  ): Promise<AiChatTurn> {
    await requireOwnedChat(db, userId, chatId);
    const existing = await findTurn(db, userId, chatId, input.clientMessageId);
    if (existing) return reuseTurn(userId, chatId, input, existing);

    const timestamp = now();
    const practiceContextJson = JSON.stringify(input.practiceContext ?? []);
    const userMessageId = createId("message");
    const assistantMessageId = createId("message");
    const attemptId = createId("attempt");
    const leaseExpiresAt = attemptLeaseExpiresAt(timestamp);
    const configuredProvenance = cleanConfiguredProvenance(input.configuredProvenance);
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
        db.prepare(`
          INSERT INTO ai_chat_messages (
            id, chat_id, role, sequence, content, status, practice_context_json,
            client_message_id, created_at, updated_at
          ) VALUES (
            ?, ?, 'user',
            (SELECT COALESCE(MAX(sequence), 0) + 1 FROM ai_chat_messages WHERE chat_id = ?),
            ?, 'complete', ?, ?, ?, ?
          )
        `).bind(
          userMessageId,
          chatId,
          chatId,
          input.content,
          practiceContextJson,
          input.clientMessageId,
          timestamp,
          timestamp,
        ),
        db.prepare(`
          INSERT INTO ai_chat_messages (
            id, chat_id, role, sequence, content, status, practice_context_json,
            client_message_id, created_at, updated_at
          ) VALUES (
            ?, ?, 'assistant',
            (SELECT COALESCE(MAX(sequence), 0) + 1 FROM ai_chat_messages WHERE chat_id = ?),
            '', 'pending', ?, ?, ?, ?
          )
        `).bind(
          assistantMessageId,
          chatId,
          chatId,
          practiceContextJson,
          input.clientMessageId,
          timestamp,
          timestamp,
        ),
        db.prepare(`
          INSERT INTO ai_chat_assistant_attempts (
            id, user_id, chat_id, user_message_id, assistant_message_id,
            attempt_number, status, lease_expires_at, configured_provider,
            configured_model, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, 'pending', ?, ?, ?, ?, ?)
        `).bind(
          attemptId,
          userId,
          chatId,
          userMessageId,
          assistantMessageId,
          leaseExpiresAt,
          configuredProvenance.provider,
          configuredProvenance.model,
          timestamp,
          timestamp,
        ),
        ...(voiceId(input.clientMessageId)
          ? [markDictationSent(db, userId, input.clientMessageId, timestamp, input.content)]
          : []),
        db.prepare("UPDATE ai_chats SET updated_at = ? WHERE id = ? AND user_id = ?")
          .bind(timestamp, chatId, userId),
      ]);
    } catch (error) {
      const raced = await findTurn(db, userId, chatId, input.clientMessageId);
      if (!raced) {
        const chat = await db.prepare(`
          SELECT ${hasActiveTurn} AS active FROM ai_chats WHERE ${isOwnedChat}
        `).bind(chatId, userId, timestamp).first<{ active: number }>();
        if (!chat) repositoryError("not_found", "Chat not found.");
        if (chat.active) repositoryError("turn_in_progress", "Another turn is already running.");
        throw error;
      }
      if (
        raced.user.id === userMessageId
        && raced.assistant.id === assistantMessageId
        && raced.assistant.status === "pending"
        && raced.attempt?.id === attemptId
        && raced.attempt.status === "pending"
      ) {
        await creditWords();
        return { state: "created", ...raced };
      }
      return reuseTurn(userId, chatId, input, raced);
    }
    const [created] = await Promise.all([findTurn(db, userId, chatId, input.clientMessageId), creditWords()]);
    if (!created) repositoryError("conflict", "Turn could not be persisted.");
    return { state: "created", ...created };
  }

  async function finishTurn(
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
    const existing = await findTurn(db, userId, chatId, clientMessageId);
    if (!existing) repositoryError("not_found", "Turn not found.");
    const timestamp = now();
    if (
      existing.assistant.status !== "pending"
      || existing.attempt?.id !== input.attemptId
      || existing.attempt.status !== "pending"
      || pendingTurnIsStale(existing.attempt.leaseExpiresAt, timestamp)
    ) {
      return { state: "existing", ...existing } satisfies AiChatTurn;
    }
    const usageJson = input.usage == null ? null : JSON.stringify(input.usage);
    const terminalJson = serializeAiChatTerminalTelemetry(input.terminal);
    const completionStatements = [
      db.prepare(`
        UPDATE ai_chat_messages
        SET content = ?, status = 'complete', provider = ?, model = ?, usage_json = ?,
            error_code = NULL, updated_at = ?
        WHERE chat_id = ? AND client_message_id = ? AND role = 'assistant'
          AND status = 'pending'
          AND EXISTS (
            SELECT 1
            FROM ai_chat_assistant_attempts AS attempts
            WHERE attempts.id = ?
              AND attempts.user_id = ?
              AND attempts.chat_id = ?
              AND attempts.user_message_id = ?
              AND attempts.assistant_message_id = ai_chat_messages.id
              AND attempts.status = 'pending'
              AND attempts.lease_expires_at > ?
          )
          AND EXISTS (
            SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ?
          )
      `).bind(
        input.content,
        input.provider,
        input.model,
        usageJson,
        timestamp,
        chatId,
        clientMessageId,
        input.attemptId,
        userId,
        chatId,
        existing.user.id,
        timestamp,
        chatId,
        userId,
      ),
      db.prepare(`
        UPDATE ai_chat_assistant_attempts
        SET status = 'complete', provider = ?, model = ?, usage_json = ?,
            error_code = NULL, terminal_json = ?, updated_at = ?, completed_at = ?
        WHERE id = ? AND user_id = ? AND chat_id = ? AND status = 'pending'
          AND lease_expires_at > ?
          AND EXISTS (
            SELECT 1
            FROM ai_chat_messages
            WHERE id = ai_chat_assistant_attempts.assistant_message_id
              AND status = 'complete' AND updated_at = ?
          )
      `).bind(
        input.provider,
        input.model,
        usageJson,
        terminalJson,
        timestamp,
        timestamp,
        input.attemptId,
        userId,
        chatId,
        timestamp,
        timestamp,
      ),
      db.prepare(`
        UPDATE ai_chats SET updated_at = ?
        WHERE id = ? AND user_id = ?
          AND EXISTS (
            SELECT 1 FROM ai_chat_assistant_attempts
            WHERE id = ? AND status = 'complete' AND updated_at = ?
          )
      `).bind(timestamp, chatId, userId, input.attemptId, timestamp),
    ];
    let results: D1Result<unknown>[];
    try {
      // Settle in the same transaction. A lost response cannot leave an
      // uncharged success. Deleting the chat later preserves consumed quota.
      if (options.replySlotId) {
        completionStatements.push(
          db.prepare(`INSERT INTO usage_counters (user_id, metric, period, generation, used)
            SELECT s.user_id, 'turns', s.period, s.id, 1 FROM ai_reply_slots s
            JOIN ai_chat_assistant_attempts a ON a.id = s.attempt_id
            WHERE s.id = ? AND s.user_id = ? AND s.attempt_id = ? AND a.status = 'complete'
            ON CONFLICT(user_id, metric, period) DO UPDATE SET used = used + 1`)
            .bind(options.replySlotId, userId, input.attemptId),
          db.prepare("DELETE FROM ai_reply_slots WHERE id = ? AND user_id = ? AND attempt_id = ?")
            .bind(options.replySlotId, userId, input.attemptId),
        );
      }
      results = await db.batch(completionStatements);
    } catch (error) {
      const completed = await findTurn(db, userId, chatId, clientMessageId);
      if (
        completed?.assistant.status === "complete"
        && completed.attempt?.id === input.attemptId
        && completed.attempt.status === "complete"
      ) {
        return { state: "existing", ...completed } satisfies AiChatTurn;
      }
      throw error;
    }
    if (
      Number(results[0]?.meta.changes || 0) !== 1
      || Number(results[1]?.meta.changes || 0) !== 1
    ) {
      const raced = await findTurn(db, userId, chatId, clientMessageId);
      if (!raced) repositoryError("conflict", "Turn completion could not be persisted.");
      return { state: "existing", ...raced } satisfies AiChatTurn;
    }
    return {
      state: "existing",
      user: existing.user,
      assistant: {
        ...existing.assistant,
        content: input.content,
        status: "complete",
        provider: input.provider,
        model: input.model,
        usage: input.usage ?? null,
        errorCode: null,
        terminal: parseAiChatTerminalTelemetry(terminalJson),
        updatedAt: timestamp,
      },
      attempt: existing.attempt
        ? {
            ...existing.attempt,
            status: "complete",
            terminal: parseAiChatTerminalTelemetry(terminalJson),
            updatedAt: timestamp,
          }
        : null,
    } satisfies AiChatTurn;
  }

  async function failTurn(
    userId: string,
    chatId: string,
    clientMessageId: string,
    errorCode: string,
    attemptId: string,
    terminal?: unknown,
  ) {
    const existing = await findTurn(db, userId, chatId, clientMessageId);
    if (!existing) repositoryError("not_found", "Turn not found.");
    const timestamp = now();
    const terminalJson = serializeAiChatTerminalTelemetry(terminal);
    if (
      existing.assistant.status !== "pending"
      || existing.attempt?.id !== attemptId
      || existing.attempt.status !== "pending"
      || pendingTurnIsStale(existing.attempt.leaseExpiresAt, timestamp)
    ) {
      return { state: "existing", ...existing } satisfies AiChatTurn;
    }
    let results: D1Result<unknown>[];
    try {
      results = await db.batch([
        db.prepare(`
          UPDATE ai_chat_messages
          SET content = '', status = 'failed', provider = NULL, model = NULL,
              usage_json = NULL, error_code = ?, updated_at = ?
          WHERE chat_id = ? AND client_message_id = ? AND role = 'assistant'
            AND status = 'pending'
            AND EXISTS (
              SELECT 1
              FROM ai_chat_assistant_attempts AS attempts
              WHERE attempts.id = ?
                AND attempts.user_id = ?
                AND attempts.chat_id = ?
                AND attempts.user_message_id = ?
                AND attempts.assistant_message_id = ai_chat_messages.id
                AND attempts.status = 'pending'
                AND attempts.lease_expires_at > ?
            )
            AND EXISTS (
              SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ?
            )
        `).bind(
          errorCode,
          timestamp,
          chatId,
          clientMessageId,
          attemptId,
          userId,
          chatId,
          existing.user.id,
          timestamp,
          chatId,
          userId,
        ),
        db.prepare(`
          UPDATE ai_chat_assistant_attempts
          SET status = 'failed', provider = NULL, model = NULL, usage_json = NULL,
              error_code = ?, terminal_json = ?, updated_at = ?, completed_at = ?
          WHERE id = ? AND user_id = ? AND chat_id = ? AND status = 'pending'
            AND lease_expires_at > ?
            AND EXISTS (
              SELECT 1
              FROM ai_chat_messages
              WHERE id = ai_chat_assistant_attempts.assistant_message_id
                AND status = 'failed' AND updated_at = ?
            )
        `).bind(
          errorCode,
          terminalJson,
          timestamp,
          timestamp,
          attemptId,
          userId,
          chatId,
          timestamp,
          timestamp,
        ),
        db.prepare(`
          UPDATE ai_chats SET updated_at = ?
          WHERE id = ? AND user_id = ?
            AND EXISTS (
              SELECT 1 FROM ai_chat_assistant_attempts
              WHERE id = ? AND status = 'failed' AND updated_at = ?
            )
        `).bind(timestamp, chatId, userId, attemptId, timestamp),
      ]);
    } catch (error) {
      const recovered = await findTurn(db, userId, chatId, clientMessageId);
      if (
        recovered?.assistant.status === "failed"
        && recovered.assistant.errorCode === errorCode
        && recovered.attempt?.id === attemptId
        && recovered.attempt.status === "failed"
        && recovered.attempt.errorCode === errorCode
      ) {
        return { state: "existing", ...recovered } satisfies AiChatTurn;
      }
      throw error;
    }
    if (
      Number(results[0]?.meta.changes || 0) !== 1
      || Number(results[1]?.meta.changes || 0) !== 1
    ) {
      const failed = await findTurn(db, userId, chatId, clientMessageId);
      if (!failed) repositoryError("conflict", "Turn failure could not be persisted.");
      return { state: "existing", ...failed } satisfies AiChatTurn;
    }
    return {
      state: "existing",
      user: existing.user,
      assistant: {
        ...existing.assistant,
        content: "",
        status: "failed",
        provider: null,
        model: null,
        usage: null,
        errorCode,
        terminal: parseAiChatTerminalTelemetry(terminalJson),
        updatedAt: timestamp,
      },
      attempt: existing.attempt
        ? {
            ...existing.attempt,
            status: "failed",
            errorCode,
            terminal: parseAiChatTerminalTelemetry(terminalJson),
            updatedAt: timestamp,
          }
        : null,
    } satisfies AiChatTurn;
  }

  async function cancelTurn(
    userId: string,
    chatId: string,
    clientMessageId: string,
  ) {
    const existing = await findTurn(db, userId, chatId, clientMessageId);
    if (!existing) repositoryError("not_found", "Turn not found.");
    const attempt = existing.attempt;
    const interrupted = existing.assistant.status === "failed"
      && existing.assistant.errorCode === "generation_interrupted"
      && attempt?.status === "failed"
      && attempt.errorCode === "generation_interrupted";
    if (
      !attempt
      || (
        !interrupted
        && (
          existing.assistant.status !== "pending"
          || attempt.status !== "pending"
        )
      )
    ) {
      return { state: "existing", ...existing } satisfies AiChatTurn;
    }
    const timestamp = now();
    const attemptId = attempt.id;
    let results: D1Result<unknown>[];
    try {
      results = await db.batch([
        db.prepare(`
          UPDATE ai_chat_messages
          SET content = '', status = 'failed', provider = NULL, model = NULL,
              usage_json = NULL, error_code = 'generation_cancelled', updated_at = ?
          WHERE chat_id = ? AND client_message_id = ? AND role = 'assistant'
            AND (
              status = 'pending'
              OR (status = 'failed' AND error_code = 'generation_interrupted')
            )
            AND EXISTS (
              SELECT 1
              FROM ai_chat_assistant_attempts AS attempts
              WHERE attempts.id = ?
                AND attempts.user_id = ?
                AND attempts.chat_id = ?
                AND attempts.user_message_id = ?
                AND attempts.assistant_message_id = ai_chat_messages.id
                AND (
                  attempts.status = 'pending'
                  OR (
                    attempts.status = 'failed'
                    AND attempts.error_code = 'generation_interrupted'
                  )
                )
            )
            AND EXISTS (
              SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ?
            )
        `).bind(
          timestamp,
          chatId,
          clientMessageId,
          attemptId,
          userId,
          chatId,
          existing.user.id,
          chatId,
          userId,
        ),
        db.prepare(`
          UPDATE ai_chat_assistant_attempts
          SET status = 'failed', provider = NULL, model = NULL, usage_json = NULL,
              error_code = 'generation_cancelled', terminal_json = NULL,
              updated_at = ?, completed_at = ?
          WHERE id = ? AND user_id = ? AND chat_id = ?
            AND (
              status = 'pending'
              OR (status = 'failed' AND error_code = 'generation_interrupted')
            )
            AND EXISTS (
              SELECT 1
              FROM ai_chat_messages
              WHERE id = ai_chat_assistant_attempts.assistant_message_id
                AND status = 'failed'
                AND error_code = 'generation_cancelled'
                AND updated_at = ?
            )
        `).bind(timestamp, timestamp, attemptId, userId, chatId, timestamp),
        db.prepare(`
          UPDATE ai_chats SET updated_at = ?
          WHERE id = ? AND user_id = ?
            AND EXISTS (
              SELECT 1 FROM ai_chat_assistant_attempts
              WHERE id = ? AND status = 'failed'
                AND error_code = 'generation_cancelled' AND updated_at = ?
            )
        `).bind(timestamp, chatId, userId, attemptId, timestamp),
      ]);
    } catch (error) {
      const recovered = await findTurn(db, userId, chatId, clientMessageId);
      if (
        recovered?.assistant.status === "failed"
        && recovered.assistant.errorCode === "generation_cancelled"
        && recovered.attempt?.id === attemptId
        && recovered.attempt.status === "failed"
        && recovered.attempt.errorCode === "generation_cancelled"
      ) {
        return { state: "existing", ...recovered } satisfies AiChatTurn;
      }
      throw error;
    }
    if (
      Number(results[0]?.meta.changes || 0) !== 1
      || Number(results[1]?.meta.changes || 0) !== 1
    ) {
      const raced = await findTurn(db, userId, chatId, clientMessageId);
      if (!raced) repositoryError("conflict", "Turn cancellation could not be persisted.");
      return { state: "existing", ...raced } satisfies AiChatTurn;
    }
    return {
      state: "existing",
      user: existing.user,
      assistant: {
        ...existing.assistant,
        content: "",
        status: "failed",
        provider: null,
        model: null,
        usage: null,
        errorCode: "generation_cancelled",
        terminal: null,
        updatedAt: timestamp,
      },
      attempt: {
        ...attempt,
        status: "failed",
        errorCode: "generation_cancelled",
        terminal: null,
        updatedAt: timestamp,
      },
    } satisfies AiChatTurn;
  }

  return {
    beginTurn,
    cancelTurn,
    createChat,
    deleteChat,
    failTurn,
    finishTurn,
    getCanonicalHistory: getCanonicalHistory.bind(null, db),
    getChat: getChatAfterRecovery.bind(null, context),
    getChatSummary: getChatSummary.bind(null, db),
    getGenerationSettings: getGenerationSettings.bind(null, db),
    getCurrentPracticeItems: getCurrentPracticeItems.bind(null, context),
    listChats: listChats.bind(null, db),
    renameChat,
    replacePracticeItems,
  };
}
