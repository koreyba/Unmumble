import { AI_CHAT_LIMITS } from "./contracts.ts";
import { createVocabularyPracticeReader } from "../vocabulary/practice-reader.ts";
import { beginTurn } from "./repository/begin-turn.ts";
import { createChat } from "./repository/create-chat.ts";
import { deleteChat } from "./repository/delete-chat.ts";
import { renameChat } from "./repository/rename-chat.ts";
import { replacePracticeItems } from "./repository/chat-targets.ts";
import { cancelTurn } from "./repository/cancel-turn.ts";
import { failTurn } from "./repository/fail-turn.ts";
import { finishTurn } from "./repository/finish-turn.ts";
import type { RepositoryOptions } from "./repository/context.ts";
import {
  getChatAfterRecovery,
  getChatSummary,
  getCurrentPracticeItems,
  getGenerationSettings,
  listChats,
} from "./repository/chat-queries.ts";
import { getCanonicalHistory } from "./repository/canonical-history.ts";

export { VOCABULARY_LEGACY_MEANING_ID as AI_CHAT_LEGACY_MEANING_ID } from "../vocabulary/contracts.ts";
export { AI_CHAT_PREVIEW_CHARACTERS, toChatPreview } from "./preview.ts";
export { AI_CHAT_PENDING_LEASE_MS } from "./repository/turn-lease.ts";
export { AI_CHAT_LIST_LIMIT } from "./repository/chat-queries.ts";
export { AI_CHAT_MESSAGE_LIST_LIMIT } from "./repository/messages.ts";
export { AiChatRepositoryError, type AiChatRepositoryErrorCode } from "./repository/errors.ts";
export type * from "./repository/models.ts";
export { AI_CHAT_ACCOUNT_LIMIT } from "./repository/create-chat.ts";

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

  return {
    beginTurn: beginTurn.bind(null, context),
    cancelTurn: cancelTurn.bind(null, context),
    createChat: createChat.bind(null, context),
    deleteChat: deleteChat.bind(null, context),
    failTurn: failTurn.bind(null, context),
    finishTurn: finishTurn.bind(null, context),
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
