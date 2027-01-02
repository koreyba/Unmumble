import { visiblePhraseSql } from "../vocabulary/visibility.ts";
import { languageFilter } from "../learning-context.ts";
import { ANSWER_PREFIX } from "../ai-chat/exercise/protocol.ts";
import { SAVED_CARDS } from "./activity-query.ts";

const sentMessages = () => `
  FROM ai_chats c JOIN ai_chat_messages m ON m.chat_id = c.id
  WHERE c.user_id = ?1 AND ${languageFilter("c")} AND m.role = 'user' AND m.status = 'complete'
`;
const freeChat = () => `${sentMessages()} AND m.client_message_id NOT GLOB ?2`;

// Streaks include exercises and use every sent timestamp, without the message body.
export function sentMessageTimes(db: D1Database, userId: string) {
  return db.prepare(`SELECT m.created_at AS sentAt ${sentMessages()}`).bind(userId);
}

// The initial carry uses the same window as the challenge, right before the first tracked turn.
export function chatWindow(db: D1Database, userId: string) {
  // Restrict the window before reading message bodies. Retries reuse their user message.
  return db.prepare(`
    SELECT content, client_message_id AS clientMessageId, created_at AS sentAt FROM ai_chat_messages
    WHERE rowid IN (
      SELECT m.rowid ${freeChat()}
      ORDER BY m.created_at DESC, m.chat_id, m.sequence DESC LIMIT 50
    )
  `).bind(userId, ANSWER_PREFIX + "*");
}

export function chatVocabulary(db: D1Database, userId: string, sending = false) {
  return db.prepare(`
    SELECT p.text FROM phrase_progress progress JOIN phrases p ON p.id = progress.phrase_id
    WHERE ${SAVED_CARDS} AND ${visiblePhraseSql("p", "progress.user_id")}
      AND (?3 OR EXISTS (SELECT 1 ${freeChat()}))
  `).bind(userId, ANSWER_PREFIX + "*", Number(sending));
}
