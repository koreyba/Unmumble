import { env } from "cloudflare:workers";
import { recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";

export const db = env.DB;
export const user = { subject: "state-owner", email: "state@example.org", name: "Learner" };
export const custom = ["state-a", "state-b", "state-c", "state-d", "state-e"];
export const preset = ["state-p", "state-q", "state-r", "state-s", "state-t"];
const at = "2026-12-01T10:00:00.000Z";

export async function seedCards() {
  const [a] = custom;
  await db.batch([
    db.prepare("DELETE FROM phrases WHERE id LIKE 'state-%'"),
    db.prepare("DELETE FROM users WHERE id IN ('state-owner', 'state-other')"),
    db.prepare(`
      INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES
        ('state-owner', 'state@example.org', 'Learner', ?, ?),
        ('state-other', 'other@example.org', 'Other', ?, ?)
    `).bind(at, at, at, at),
    ...[...custom, ...preset].flatMap(id => [
      db.prepare(`
        INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at)
        VALUES (?, ?, '', ?, ?, ?, ?)
      `).bind(id, `word ${id}`, custom.includes(id) ? "custom" : "preset",
        custom.includes(id) ? user.subject : null, at, at),
      db.prepare(`
        INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
        VALUES (?, ?, 'learning_now', ?, ?)
      `).bind(user.subject, id, at, at),
    ]),
    db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('state-other', ?, 'to_learn', ?, ?)
    `).bind(preset[0], at, at),
    db.prepare(`
      INSERT INTO phrase_meanings (id, user_id, phrase_id, translation, normalized_translation, created_at, updated_at)
      VALUES ('state-meaning', ?, ?, 'word', 'word', ?, ?)
    `).bind(user.subject, a, at, at),
    db.prepare(`
      INSERT INTO phrase_examples (id, user_id, phrase_id, provider, external_id, query, created_at)
      VALUES ('state-example', ?, ?, 'test', '1', 'word', ?)
    `).bind(user.subject, a, at),
    db.prepare(`
      INSERT INTO saved_videos (id, user_id, youtube_video_id, origin_phrase_id, restore_query,
        restore_anchor_seconds, created_at, updated_at)
      VALUES ('state-video', ?, 'abc123abc45', ?, 'word', 5, ?, ?)
    `).bind(user.subject, a, at, at),
    db.prepare(`
      INSERT INTO ai_chats (id, user_id, created_at, updated_at) VALUES ('state-chat', ?, ?, ?)
    `).bind(user.subject, at, at),
    db.prepare(`
      INSERT INTO ai_chat_practice_items (id, chat_id, phrase_id, text_snapshot, meaning_mode,
        selected_meaning_id, selected_meaning_snapshot, created_at, updated_at)
      VALUES ('state-item', 'state-chat', ?, 'word', 'selected', 'state-meaning', 'word', ?, ?)
    `).bind(a, at, at),
  ]);
  const review = await recordPracticeReviews(db, user.subject, [{ phraseId: a, rating: "good" }], new Date(at));
  if (review.recorded !== 1) throw new Error("Missing practice event");
}

export async function snapshot() {
  const tables = {
    phrases: "id",
    phrase_progress: "phrase_id",
    phrase_examples: "phrase_id",
    phrase_meanings: "phrase_id",
    phrase_practice_events: "phrase_id",
    phrase_practice_state: "phrase_id",
    // Query by ID so an ON DELETE SET NULL remains visible.
    saved_videos: "id",
    ai_chat_practice_items: "id",
  };
  const rows = await db.batch<Record<string, unknown>>(Object.entries(tables).map(([table, key]) =>
    db.prepare(`SELECT * FROM ${table} WHERE ${key} LIKE 'state-%' ORDER BY rowid`)));
  return Object.fromEntries(Object.keys(tables).map((table, i) => [table, rows[i].results]));
}
