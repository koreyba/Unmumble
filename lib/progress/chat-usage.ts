import { languageFilter, learningLanguage } from "../learning-context.ts";
import { isExerciseAnswer } from "../ai-chat/exercise/protocol.ts";
import { matchChatMessage, matchVocabulary } from "./chat.ts";
import { milestone } from "./milestones.ts";
import { awardsQuery } from "./award-claims.ts";
import { chatVocabulary, chatWindow } from "./chat-window.ts";
import { isSharedDemo } from "./settings.ts";

type Turn = { id: string; clientMessageId: string; content: string; createdAt: string };

async function fingerprints(userId: string, day: string, terms: Set<string>) {
  const keys = await Promise.all([...terms].map(async term => {
    const input = new TextEncoder().encode(JSON.stringify([userId, day, term]));
    const digest = await crypto.subtle.digest("SHA-256", input);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }));
  return JSON.stringify(keys);
}

// Freeze the old window BEFORE publishing the first turn. Otherwise a simultaneous
// claim could count the same message in both the baseline and today's credits.
async function startTracking(db: D1Database, userId: string, day: string, match: ReturnType<typeof matchVocabulary>) {
  const [window, awards] = await db.batch<Record<string, unknown>>([
    chatWindow(db, userId),
    awardsQuery(db, userId),
  ]);
  const previous = new Set<string>();
  const earlierToday = new Set<string>();
  for (const { content, sentAt } of window.results as { content: string; sentAt: string }[]) {
    for (const term of match(content)) {
      previous.add(term);
      if (sentAt.startsWith(day)) earlierToday.add(term);
    }
  }
  const earned = Number(awards.results.find(row => row.track === "words")?.stars ?? 0);
  const prior = Math.max(previous.size, milestone("words", earned)) - earlierToday.size;
  await db.batch([
    db.prepare(`
      INSERT INTO progress_chat_start (user_id, learning_language, prior_uses) VALUES (?, '${learningLanguage()}', ?)
      ON CONFLICT(user_id, learning_language) DO NOTHING
    `).bind(userId, prior),
    db.prepare(`
      INSERT OR IGNORE INTO progress_chat_words (user_id, learning_language, day, fingerprint)
      SELECT ?1, '${learningLanguage()}', ?2, value FROM json_each(?3)
    `).bind(userId, day, await fingerprints(userId, day, earlierToday)),
  ]);
}

// Match the vocabulary at send time. Only credit a successfully persisted user turn.
// The separate challenge always reads the latest 50 messages.
export async function prepareChatUsage(db: D1Database, userId: string, turn: Turn) {
  if (isSharedDemo(userId) || isExerciseAnswer(turn.clientMessageId)) return;
  const day = turn.createdAt.slice(0, 10); // Server UTC, independent of the viewing device.
  const [start, cards] = await db.batch<Record<string, unknown>>([
    db.prepare(`
      SELECT (SELECT min(day) FROM progress_chat_words WHERE user_id = ?1 AND ${languageFilter()}) AS oldest
      FROM progress_chat_start WHERE user_id = ?1 AND ${languageFilter()}
    `).bind(userId),
    chatVocabulary(db, userId, true),
  ]);
  const saved = cards.results as { text: string }[];
  const history = start.results.length ? null : matchVocabulary(saved);
  if (history) await startTracking(db, userId, day, history);

  const writes: D1PreparedStatement[] = [];
  // Allow a full day for concurrent turns across midnight. Counting and clearing
  // old keys run in one transaction, even if two tabs start the same cleanup.
  const yesterday = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
  const oldest = start.results[0]?.oldest;
  if (typeof oldest === "string" && oldest < yesterday) {
    writes.push(
      db.prepare(`
        UPDATE progress_chat_start SET prior_uses = prior_uses + (
          SELECT count(*) FROM progress_chat_words WHERE user_id = ?1 AND ${languageFilter()} AND day < ?2
        ) WHERE user_id = ?1 AND ${languageFilter()}
      `).bind(userId, yesterday),
      db.prepare(`DELETE FROM progress_chat_words WHERE user_id = ? AND ${languageFilter()} AND day < ?`).bind(userId, yesterday),
    );
  }

  const today = new Set(history ? history(turn.content) : matchChatMessage(saved, turn.content));
  if (today.size) {
    writes.push(db.prepare(`
      INSERT INTO progress_chat_words (user_id, learning_language, day, fingerprint)
      SELECT ?1, '${learningLanguage()}', ?2, value FROM json_each(?3)
      WHERE EXISTS (
        SELECT 1 FROM ai_chat_messages m JOIN ai_chats c ON c.id = m.chat_id
        WHERE m.id = ?4 AND c.user_id = ?1 AND ${languageFilter("c")} AND m.role = 'user' AND m.status = 'complete'
      )
      ON CONFLICT(user_id, learning_language, day, fingerprint) DO NOTHING
    `).bind(userId, day, await fingerprints(userId, day, today), turn.id));
  }
  if (writes.length) return () => db.batch(writes);
}
