import { languageFilter, learningLanguage } from "../learning-context.ts";
import { visiblePhraseSql, vocabularyKey } from "./visibility.ts";
import { normalizeVocabularyMeaning } from "./contracts.ts";
import { storageKey, translationKey } from "./card-match.ts";
import {
  personalMeaningJoin, practiceFields, practiceMeaningId, selectionSnapshot,
} from "./card-projection.ts";

// Compatibility exports for callers that build the Practice list.
export {
  personalMeaningJoin, practiceContext, practiceMeaningId, practiceTranslation, selectionSnapshot,
} from "./card-projection.ts";

type CardRow = {
  id: string;
  sourceType: "preset" | "custom";
  text: string;
  translation: string;
  context: string;
  status: string;
  selection: string | null;
  meaningId: string | null;
  snapshot: string;
};

export type PracticeCard = CardRow & { cleared: boolean };

// Drive batch reads from the supplied keys. IN (SELECT ...) can make SQLite
// scan every preset and the entire personal library for a single word.
const cardProjection = (mode: "batch" | "guard") => `
  SELECT p.id, p.text, p.source_type AS sourceType, coalesce(progress.status, 'pick') AS status,
         ${practiceFields},
         ${practiceMeaningId} AS meaningId, progress.practice_meaning_id AS selection,
         ${selectionSnapshot} AS snapshot
  FROM ${mode === "batch" ? "json_each(?) keys CROSS JOIN" : ""} phrases p
  LEFT JOIN phrase_progress progress ON progress.phrase_id = p.id AND progress.user_id = ?
  ${personalMeaningJoin}
  WHERE ${visiblePhraseSql()}
`;

export async function readPracticeCards(db: D1Database, userId: string, texts: string[]): Promise<PracticeCard[]> {
  if (!texts.length) return [];
  const keys = [...new Set(texts.map(vocabularyKey))];
  const { results } = await db.prepare(`${cardProjection("batch")}
    AND p.text_key = keys.value
    ORDER BY coalesce(progress.status, 'pick') = 'pick', p.source_type = 'preset', p.id
  `).bind(JSON.stringify(keys), userId, userId, userId).all<CardRow>();
  return results.map(row => ({ ...row, cleared: row.selection === "" }));
}

// Recheck the whole group inside the write batch. An edit, new sibling, manual
// clear or removal between reading and writing must invalidate the decision.
export function cardGroupGuard(userId: string, text: string, cards: PracticeCard[]) {
  return {
    sql: `(SELECT count(*) = ? AND count(*) FILTER (WHERE snapshot IN (SELECT value FROM json_each(?))) = ?
      FROM (${cardProjection("guard")} AND p.text_key = ?))`,
    bindings: [cards.length, JSON.stringify(cards.map(row => row.snapshot)), cards.length, userId, userId, userId, vocabularyKey(text)],
  };
}

type PracticeEntry = {
  id: string;
  source_type: "preset" | "custom";
  status: string;
  text: string;
  translation: string;
  context: string;
  legacy_translation: string;
  legacy_context: string;
  meaning_id: string | null;
  practice_meaning_id: string | null;
  selection_snapshot: string;
};

export function readPracticePhrase(db: D1Database, userId: string, id: string) {
  return db.prepare(`
    SELECT p.id, p.text, p.source_type, p.translation AS legacy_translation, p.context AS legacy_context,
           COALESCE(progress.status, 'pick') AS status, progress.practice_meaning_id,
           ${selectionSnapshot} AS selection_snapshot,
           ${practiceMeaningId} AS meaning_id, ${practiceFields}
    FROM phrases AS p
    LEFT JOIN phrase_progress AS progress ON progress.phrase_id = p.id AND progress.user_id = ?
    ${personalMeaningJoin}
    WHERE p.id = ? AND ${visiblePhraseSql()}
  `).bind(userId, userId, id, userId).first<PracticeEntry>();
}

export async function editPracticePhrase(
  db: D1Database,
  userId: string,
  entry: PracticeEntry,
  edit: { text: string; translation: string; context?: string },
) {
  const { id, meaning_id: meaningId } = entry;
  const legacy = entry.source_type === "custom" && !meaningId && Boolean(entry.translation);
  const fork = entry.source_type === "preset" && edit.text !== entry.text;
  const target = fork ? `phrase-${crypto.randomUUID()}` : id;
  const timestamp = new Date().toISOString();
  const normalized = normalizeVocabularyMeaning(edit.translation);
  const context = edit.context ?? entry.context;
  const meaningChanged = edit.translation !== entry.translation || context !== entry.context;
  if (!fork && !meaningChanged && edit.text === entry.text) return id;
  const cards = await readPracticeCards(db, userId, [edit.text]);
  const key = translationKey(edit.translation);
  if (edit.translation && !key) return null;
  const cardKey = key ? storageKey(edit.translation) : "hidden:" + target;
  if (key && cards.some(card => card.id !== id && (card.status !== "pick" || card.sourceType === "custom")
      && translationKey(card.translation) === key)) return null;
  const guard = cardGroupGuard(userId, edit.text, cards);
  // The legacy translation is stored outside the unique index on phrase_meanings.
  if (normalized && normalized !== normalizeVocabularyMeaning(entry.translation)
      && normalized === normalizeVocabularyMeaning(entry.legacy_translation)) return null;
  const clearing = Boolean(entry.translation) && !edit.translation;
  let nextMeaning = entry.practice_meaning_id;
  if (clearing) nextMeaning = "";
  else if (edit.translation && (meaningChanged || fork)) {
    nextMeaning = legacy ? null : meaningId ?? `meaning-${crypto.randomUUID()}`;
  }

  // Check the snapshot inside the batch. Keep updated_at unchanged: it sorts the queue.
  const statements = [db.prepare(`
    UPDATE phrase_progress SET practice_meaning_id = ?
    WHERE user_id = ? AND phrase_id = ? AND status IN ('to_learn', 'learning_now', 'learnt', 'learned')
      AND EXISTS (
        SELECT 1 FROM phrases AS p
        JOIN phrase_progress AS progress ON progress.phrase_id = p.id AND progress.user_id = ?
        ${personalMeaningJoin}
        WHERE p.id = ? AND ${visiblePhraseSql()}
          AND ${selectionSnapshot} = ?
          AND ${guard.sql}
          AND NOT EXISTS (
            SELECT 1 FROM phrase_meanings AS other
            WHERE other.phrase_id = p.id AND other.user_id = ?
              AND other.normalized_translation = ? AND other.id IS NOT ?
          )
      )
  `).bind(nextMeaning, userId, id, userId, userId, id, userId, entry.selection_snapshot,
    ...guard.bindings, userId, normalized, meaningId)];

  // Each dependent write runs only if the previous one matched this learner's row.
  if (fork) {
    statements.push(db.prepare(`
      INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at, card_key, learning_language)
      SELECT ?, ?, ?, 'custom', ?, ?, ?, ?, ? WHERE changes() = 1
    `).bind(target, edit.text, edit.text, userId, timestamp, timestamp, cardKey, learningLanguage()));
  } else if (entry.source_type === "custom") {
    statements.push(db.prepare(`
      UPDATE phrases SET text = ?, pattern = ?, updated_at = ?, card_key = ?,
        translation = CASE WHEN ? = 1 THEN ? ELSE translation END,
        context = CASE WHEN ? = 1 THEN ? ELSE context END
      WHERE id = ? AND owner_id = ? AND source_type = 'custom' AND changes() = 1
    `).bind(edit.text, edit.text, timestamp, cardKey, Number(legacy), edit.translation, Number(legacy), context, id, userId));
  }

  if (clearing && meaningId) {
    statements.push(db.prepare(`
      DELETE FROM phrase_meanings
      WHERE id = ? AND user_id = ? AND phrase_id = ? AND changes() = 1
    `).bind(meaningId, userId, id));
  } else if (nextMeaning && edit.translation && (meaningChanged || (fork && !meaningId))) {
    statements.push(meaningId ? db.prepare(`
      UPDATE phrase_meanings SET translation = ?, normalized_translation = ?, context = ?, updated_at = ?
      WHERE id = ? AND user_id = ? AND phrase_id = ? AND changes() = 1
    `).bind(edit.translation, normalized, context, timestamp, meaningId, userId, id) : db.prepare(`
      INSERT INTO phrase_meanings (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1
    `).bind(nextMeaning, userId, id, edit.translation, normalized, context, timestamp, timestamp));
  }
  if (fork) {
    // Never change a shared catalog row. Only this learner's links move to the new ID.
    const created = "EXISTS (SELECT 1 FROM phrases WHERE id = ? AND owner_id = ?)";
    for (const [table, column] of [
      ["phrase_progress", "phrase_id"], ["phrase_meanings", "phrase_id"],
      ["phrase_examples", "phrase_id"], ["saved_videos", "origin_phrase_id"],
      ["phrase_practice_state", "phrase_id"], ["phrase_practice_events", "phrase_id"],
    ]) {
      statements.push(db.prepare(`
        UPDATE ${table} SET ${column} = ? WHERE user_id = ? AND ${column} = ? AND ${created}
      `).bind(target, userId, id, target, userId));
    }
    statements.push(db.prepare(`
      UPDATE ai_chat_practice_items SET phrase_id = ?
      WHERE phrase_id = ? AND chat_id IN (SELECT id FROM ai_chats WHERE user_id = ? AND ${languageFilter("ai_chats")}) AND ${created}
    `).bind(target, id, userId, target, userId));
    // A hidden or unselected catalog translation lives on the shared row,
    // outside the personal meanings that just moved to the copy.
    if (!clearing && entry.legacy_translation.trim() && (meaningId || entry.practice_meaning_id === "")) {
      statements.push(db.prepare(`
        INSERT INTO phrase_meanings (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${created}
        ON CONFLICT(user_id, phrase_id, normalized_translation) DO NOTHING
      `).bind(`meaning-${crypto.randomUUID()}`, userId, target, entry.legacy_translation,
        normalizeVocabularyMeaning(entry.legacy_translation), entry.legacy_context, timestamp, timestamp, target, userId));
    }
  }
  const [first] = await db.batch(statements);
  return first.meta.changes === 1 ? target : null;
}
