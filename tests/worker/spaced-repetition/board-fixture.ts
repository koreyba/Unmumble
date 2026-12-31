import { recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";

export async function seedBoard() {
  const userId = "board-user";
  await db.batch([
    db.prepare("DELETE FROM phrases WHERE owner_id = ?").bind(userId),
    db.prepare("DELETE FROM users WHERE id = ?").bind(userId),
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'board@example.org', 'Board', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')").bind(userId),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('b-to-learn', 'skip me', 'skip me', 'пропустить', 'custom', 'board-user', 'bk1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-due', 'due word', 'due word', 'просроченное', 'custom', 'board-user', 'bk2', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-problem', 'stubborn word', 'stubborn word', 'трудное', 'custom', 'board-user', 'bk3', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-upcoming', 'future word', 'future word', 'будущее', 'custom', 'board-user', 'bk4', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-unpracticed', 'fresh word', 'fresh word', 'новое', 'custom', 'board-user', 'bk5', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('b-learned', 'known word', 'known word', 'знакомое', 'custom', 'board-user', 'bk6', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('board-user', 'b-to-learn', 'to_learn', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-due', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-problem', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-upcoming', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-learned', 'learnt', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('board-user', 'b-unpracticed', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
  ]);

  // to_learn practiced & overdue must NEVER appear on the board.
  await recordPracticeReviews(db, userId, [{ phraseId: "b-to-learn", rating: "again", errorContext: "hidden" }], new Date("2026-12-01T10:00:00.000Z"));
  // A Learned card is out of review even when it is practiced and overdue.
  await recordPracticeReviews(db, userId, [{ phraseId: "b-learned", rating: "again", errorContext: "hidden" }], new Date("2026-12-01T10:00:00.000Z"));
  // b-due: missed on Dec 1 -> due on Dec 2, problematic=true.
  await recordPracticeReviews(db, userId, [{ phraseId: "b-due", rating: "again", errorContext: "missed prep" }], new Date("2026-12-01T10:00:00.000Z"));
  // b-problem: missed on Dec 1, hard on Dec 10 -> next review > Dec 10, still in problematic!
  await recordPracticeReviews(db, userId, [{ phraseId: "b-problem", rating: "again", errorContext: "confused" }], new Date("2026-12-01T10:00:00.000Z"));
  await recordPracticeReviews(db, userId, [{ phraseId: "b-problem", rating: "hard", errorContext: "still shaky" }], new Date("2026-12-10T10:00:00.000Z"));
  // b-upcoming: first exposure on Dec 8, second review 'easy' on Dec 9 -> due Dec 17 > Dec 10.
  await recordPracticeReviews(db, userId, [{ phraseId: "b-upcoming", rating: "good" }], new Date("2026-12-08T10:00:00.000Z"));
  await recordPracticeReviews(db, userId, [{ phraseId: "b-upcoming", rating: "easy" }], new Date("2026-12-09T10:00:00.000Z"));
  return userId;
}
