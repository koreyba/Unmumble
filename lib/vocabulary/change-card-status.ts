import { findCard, storageKey } from "./card-match";
import { normalizeVocabularyMeaning } from "./contracts";
import { cardGroupGuard, readPracticePhrase } from "./edit-practice-phrase";
import { readPracticeCards } from "./practice-cards";
import { reorderPracticeCards } from "./practice-order";
import { optionalTranslationForPhrase } from "./translate-card";

function upsertPhraseProgressStatement(
  db: D1Database,
  userId: string,
  phraseId: string,
  status: string,
  createdAt: string,
  updatedAt: string,
  guard?: ReturnType<typeof cardGroupGuard>,
) {
  return db.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    SELECT ?, ?, ?, ?, ? WHERE ${guard?.sql ?? "1"}
    ON CONFLICT(user_id, phrase_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
  `).bind(userId, phraseId, status, createdAt, updatedAt, ...(guard?.bindings ?? []));
}

type StatusChange = {
  id: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  hasPosition: boolean;
};

export async function changeCardStatus(
  db: D1Database, userId: string, request: Request,
  { id, status, createdAt, updatedAt, hasPosition }: StatusChange,
) {
  const phrase = await readPracticePhrase(db, userId, id);
  if (!phrase) return "missing";

  if (status === phrase.status && hasPosition && status !== "pick") {
    const ok = await reorderPracticeCards(db, userId, [{ id, status, updated_at: updatedAt }]);
    return ok
      ? { ok, status, updated_at: updatedAt, translation: phrase.translation, translationPending: false }
      : "conflict";
  }
  const translation = status === "pick" || phrase.practice_meaning_id === ""
    ? { text: phrase.translation, pending: false }
    : await optionalTranslationForPhrase(phrase.text, phrase.translation, request);
  const filling = !phrase.translation && translation.text && status !== "pick";
  let guard;
  if (filling || (phrase.status === "pick" && status !== "pick")) {
    const siblings = await readPracticeCards(db, userId, [phrase.text]);
    const others = siblings.filter(card => card.id !== id && card.status !== "pick");
    if (!siblings.some(card => card.id === id && card.snapshot === phrase.selection_snapshot)
        || findCard(others, translation.text)) return "conflict";
    guard = cardGroupGuard(userId, phrase.text, siblings);
  }
  const statements = [upsertPhraseProgressStatement(db, userId, id, status, createdAt, updatedAt, guard)];
  if (filling) {
    statements.push(db.prepare(`
      INSERT INTO phrase_meanings (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1
    `).bind(`meaning-${crypto.randomUUID()}`, userId, id, translation.text,
      normalizeVocabularyMeaning(translation.text), phrase.source_type === "custom" ? phrase.context : "", createdAt, createdAt));
    if (phrase.source_type === "custom") {
      statements.push(db.prepare("UPDATE phrases SET card_key = ? WHERE id = ? AND owner_id = ? AND changes() = 1")
        .bind(storageKey(translation.text), id, userId));
    }
  }
  const [progress] = await db.batch(statements);
  if (!progress.meta.changes) return "conflict";
  return {
    ok: true,
    status,
    translation: translation.text,
    updated_at: updatedAt,
    translationPending: translation.pending,
  };
}
