import { AI_CHAT_LIMITS } from "./contracts.ts";
import { createVocabularyPracticeReader } from "../vocabulary/practice-reader.ts";
import { cleanSingleLine } from "./repository/chat-text.ts";
import { touchChat } from "./repository/chat-activity.ts";
import { createChat } from "./repository/create-chat.ts";
import { deleteChat } from "./repository/delete-chat.ts";
import { renameChat } from "./repository/rename-chat.ts";
import { replacePracticeItems } from "./repository/chat-targets.ts";
import { parseAiChatTerminalTelemetry, serializeAiChatTerminalTelemetry } from "./terminal-telemetry.ts";
import { voiceId } from "../dictation/draft.ts";
import { markDictationSent } from "../dictation/usage.ts";
import { prepareChatUsage } from "../progress/chat-usage.ts";
import type { AiChatConfiguredProvenance, AiChatMessage, AiChatAssistantAttempt, AiChatTurn } from "./repository/models.ts";
import type { RepositoryOptions } from "./repository/context.ts";
import { repositoryError } from "./repository/errors.ts";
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
export { AI_CHAT_ACCOUNT_LIMIT } from "./repository/create-chat.ts";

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
        touchChat(db, userId, chatId, timestamp),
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
        touchChat(db, userId, chatId, timestamp),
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
    createChat: createChat.bind(null, context),
    deleteChat: deleteChat.bind(null, context),
    failTurn,
    finishTurn,
    getCanonicalHistory: getCanonicalHistory.bind(null, db),
    getChat: getChatAfterRecovery.bind(null, context),
    getChatSummary: getChatSummary.bind(null, db),
    getGenerationSettings: getGenerationSettings.bind(null, db),
    getCurrentPracticeItems: getCurrentPracticeItems.bind(null, context),
    listChats: listChats.bind(null, db),
    renameChat: renameChat.bind(null, db),
    replacePracticeItems: replacePracticeItems.bind(null, context),
  };
}
