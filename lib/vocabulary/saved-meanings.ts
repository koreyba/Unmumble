import { visiblePhraseSql } from "./visibility.ts";
import {
  VOCABULARY_LEGACY_MEANING_ID, VOCABULARY_LIMITS,
  type VocabularyEntry, type VocabularyMeaning, type VocabularyMeaningList,
} from "./contracts.ts";
import type { VocabularyEntryRow } from "./card-projection.ts";

type PhraseRow = {
  id: string;
  text: string;
  translation: string;
  context: string;
};

export type MeaningRow = {
  id: string;
  translation: string;
  context: string;
};

type BoundedMeaningRow = MeaningRow & {
  phrase_id: string;
  total_count: number;
};

export function mapMeaning(row: MeaningRow): VocabularyMeaning {
  return {
    id: row.id,
    source: "personal",
    translation: row.translation,
    context: row.context,
  };
}

// Saved lists retain the original value first. Only the personal rows are
// bounded, so the count must come from the query rather than the page length.
function savedMeanings(
  phrase: Pick<PhraseRow, "translation" | "context">,
  personal: readonly (MeaningRow & { total_count: number })[],
) {
  const meanings: VocabularyMeaning[] = [];
  if (phrase.translation.trim()) {
    meanings.push({
      id: VOCABULARY_LEGACY_MEANING_ID,
      source: "legacy",
      translation: phrase.translation,
      context: phrase.context,
    });
  }
  const meaningCount = meanings.length + Number(personal[0]?.total_count || 0);
  meanings.push(...personal.map(mapMeaning));
  return { meanings, meaningCount };
}

export async function visiblePhrase(db: D1Database, userId: string, phraseId: string) {
  return db.prepare(`
    SELECT id, text, translation, context
    FROM phrases
    WHERE id = ? AND ${visiblePhraseSql("phrases")}
    LIMIT 1
  `).bind(phraseId, userId).first<PhraseRow>();
}

export async function listMeanings(
  db: D1Database,
  userId: string,
  phraseId: string,
): Promise<VocabularyMeaningList | null> {
  const phrase = await visiblePhrase(db, userId, phraseId);
  if (!phrase) return null;
  const result = await db.prepare(`
    SELECT id, translation, context, total_count
    FROM (
      SELECT
        id,
        translation,
        context,
        created_at,
        COUNT(*) OVER () AS total_count
      FROM phrase_meanings
      WHERE user_id = ? AND phrase_id = ?
    ) AS owned_meanings
    ORDER BY created_at, id
    LIMIT ?
  `).bind(
    userId,
    phraseId,
    VOCABULARY_LIMITS.meaningList,
  ).all<MeaningRow & { total_count: number }>();
  const saved = savedMeanings(phrase, result.results);
  return {
    phraseId: phrase.id,
    text: phrase.text,
    ...saved,
    meaningsTruncated: saved.meaningCount > saved.meanings.length,
  };
}

export async function attachMeanings(
  db: D1Database,
  userId: string,
  rows: readonly VocabularyEntryRow[],
  search?: { query: string; normalizedQuery: string; practice?: boolean },
): Promise<VocabularyEntry[]> {
  if (!rows.length) return [];
  const phraseIds = [...new Set(rows.map((row) => row.phrase_id))];
  const placeholders = phraseIds.map(() => "?").join(", ");
  const matchOrder = search
    ? `CASE
        WHEN normalized_translation = ? THEN 0
        WHEN instr(lower(translation), lower(?)) > 0 THEN 1
        ${search.practice ? "WHEN instr(lower(context), lower(?)) > 0 THEN 2" : ""}
        ELSE 3
      END,`
    : "";
  const personalResult = await db.prepare(`
    SELECT phrase_id, id, translation, context, total_count
    FROM (
      SELECT
        phrase_id,
        id,
        translation,
        context,
        ROW_NUMBER() OVER (
          PARTITION BY phrase_id ORDER BY ${matchOrder} created_at, id
        ) AS meaning_rank,
        COUNT(*) OVER (PARTITION BY phrase_id) AS total_count
      FROM phrase_meanings
      WHERE user_id = ? AND phrase_id IN (${placeholders})
    ) AS ranked_meanings
    WHERE meaning_rank <= ?
    ORDER BY phrase_id, meaning_rank
  `).bind(
    ...(search ? [search.normalizedQuery, search.query] : []),
    ...(search?.practice ? [search.query] : []),
    userId,
    ...phraseIds,
    VOCABULARY_LIMITS.repositoryPersonalMeanings,
  ).all<BoundedMeaningRow>();
  const personalMeanings = new Map<string, BoundedMeaningRow[]>();
  for (const meaning of personalResult.results) {
    const current = personalMeanings.get(meaning.phrase_id) || [];
    current.push(meaning);
    personalMeanings.set(meaning.phrase_id, current);
  }
  return rows.map(row => ({
    phraseId: row.phrase_id,
    text: row.text,
    status: row.status,
    sourceType: row.source_type,
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    ...savedMeanings(row, personalMeanings.get(row.phrase_id) ?? []),
  }));
}
