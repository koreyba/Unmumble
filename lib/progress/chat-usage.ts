import { isExerciseAnswer } from "../ai-chat/exercise/protocol.ts";
import { matchVocabulary } from "./chat.ts";
import { milestone } from "./milestones.ts";
import { awardsQuery, chatVocabulary, chatWindow, isSharedDemo } from "./store.ts";

type Turn = { id: string; clientMessageId: string; content: string; createdAt: string };

async function fingerprint(userId: string, day: string, term: string) {
  const input = new TextEncoder().encode(JSON.stringify([userId, day, term]));
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

// Called only after a new user turn commits. Retries reuse their original turn.
// The challenge still uses the latest 50 messages, independently of this medal.
export async function recordChatUsage(db: D1Database, userId: string, turn: Turn) {
  if (isSharedDemo(userId) || isExerciseAnswer(turn.clientMessageId)) return;
  const day = turn.createdAt.slice(0, 10); // Server UTC, independent of the viewing device.
  const [start, cards] = await db.batch<Record<string, unknown>>([
    db.prepare(`
      SELECT (SELECT min(day) FROM progress_chat_words WHERE user_id = ?1) AS oldest
      FROM progress_chat_start WHERE user_id = ?1
    `).bind(userId),
    chatVocabulary(db, userId),
  ]);
  const match = matchVocabulary(cards.results as { text: string }[]);
  const today = new Set(match(turn.content));
  const writes: D1PreparedStatement[] = [];
  // A chat or its account may be deleted between the message and progress writes.
  const owner = `
    SELECT c.user_id FROM ai_chat_messages m JOIN ai_chats c ON c.id = m.chat_id
    WHERE m.id = ?1 AND c.user_id = ?2
  `;

  if (!start.results.length) {
    // At cutover, credit the old window once. Put today's expressions in the
    // normal daily set so repeating one after the update cannot score twice.
    const [window, awards] = await db.batch<Record<string, unknown>>([
      chatWindow(db, userId, turn.id),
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
    for (const term of earlierToday) today.add(term);
    writes.push(db.prepare(`
      INSERT INTO progress_chat_start (user_id, prior_uses)
      SELECT ?2, ?3 WHERE EXISTS (${owner}) ON CONFLICT(user_id) DO NOTHING
    `).bind(turn.id, userId, prior));
  }

  // Keep only recent deduplication keys. Allow a full day for concurrent turns
  // across midnight. Counting and clearing run together, even across tabs.
  const yesterday = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
  const oldest = start.results[0]?.oldest;
  if (typeof oldest === "string" && oldest < yesterday) {
    writes.push(
      db.prepare(`
        UPDATE progress_chat_start SET prior_uses = prior_uses + (
          SELECT count(*) FROM progress_chat_words WHERE user_id = ?1 AND day < ?2
        ) WHERE user_id = ?1
      `).bind(userId, yesterday),
      db.prepare("DELETE FROM progress_chat_words WHERE user_id = ? AND day < ?").bind(userId, yesterday),
    );
  }

  if (today.size) {
    const keys = await Promise.all([...today].map(term => fingerprint(userId, day, term)));
    writes.push(db.prepare(`
      INSERT INTO progress_chat_words (user_id, day, fingerprint)
      SELECT ?2, ?3, value FROM json_each(?4) WHERE EXISTS (${owner})
      ON CONFLICT(user_id, day, fingerprint) DO NOTHING
    `).bind(turn.id, userId, day, JSON.stringify(keys)));
  }
  if (writes.length) await db.batch(writes);
}
