import {
  normalizeVocabularyMeaning, scopedLegacyMeaningId, vocabularyCategoryFromStatus, vocabularyStatusForCategory,
  VOCABULARY_LEGACY_MEANING_ID, type VocabularyCategory, type VocabularyPageCursor, type VocabularyStatus,
} from "@/lib/vocabulary/contracts";
import {
  personalMeaningJoin, practiceContext, practiceMeaningId, practiceTranslation,
} from "@/lib/vocabulary/edit-practice-phrase";
import { pageFilterSql, type PageFilters } from "@/lib/vocabulary/page-filters";
import { readPhraseDetail } from "@/lib/vocabulary/phrase-detail";
import { getPracticeSummary } from "@/lib/vocabulary/spaced-repetition";

type CardCursor = VocabularyPageCursor & { rank?: number; query?: string; category?: string };
type CardPage = PageFilters & { query?: string; category?: VocabularyCategory; cursor?: CardCursor; limit?: number };
type CardRow = {
  phraseId: string;
  sourceType: "preset" | "custom";
  text: string;
  translation: string;
  context: string;
  addedAt: string;
  updatedAt: string;
  status: VocabularyStatus;
  personalId: string | null;
  rank: number;
};

// Apply search and pagination to the same visible translation that Practice
// displays. Filtering after pagination would expose hidden matches and skip rows.
export async function readCardPage(db: D1Database, userId: string, input: CardPage) {
  const { category, cursor, limit = 10, sort } = input;
  const query = input.query?.normalize("NFC").replace(/\s+/gu, " ");
  const filter = pageFilterSql(input, "p");
  const statuses = !category ? ["to_learn", "learning_now", "learnt", "learned"]
    : category === "learned" ? ["learned", "learnt"] : [vocabularyStatusForCategory(category)];
  const order = sort ? "updatedAt" : "addedAt";
  const values: (string | number)[] = [userId, userId, ...statuses, ...filter.values];
  if (query) values.push(query, query, normalizeVocabularyMeaning(query), query);
  if (cursor) values.push(cursor.rank ?? 0, cursor.rank ?? 0, sort ? cursor.updatedAt! : cursor.addedAt, cursor.phraseId);
  const { results } = await db.prepare(`
    WITH cards AS (
      SELECT p.id AS phraseId, p.text, p.source_type AS sourceType, progress.status,
             progress.created_at AS addedAt, progress.updated_at AS updatedAt,
             ${practiceTranslation} AS translation,
             CASE WHEN progress.practice_meaning_id = '' THEN '' ELSE ${practiceContext} END AS context,
             ${practiceMeaningId} AS personalId,
             fallback_meaning.normalized_translation AS normalized, p.pattern, p.ipa
      FROM phrase_progress progress JOIN phrases p ON p.id = progress.phrase_id
      ${personalMeaningJoin}
      WHERE progress.user_id = ? AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
        AND progress.status IN (${statuses.map(() => "?").join(", ")})
        ${filter.where}
    ), ranked AS (
      SELECT cards.*, ${query ? `CASE
        WHEN text = ? COLLATE NOCASE THEN 0
        WHEN translation = ? COLLATE NOCASE OR (personalId IS NOT NULL AND normalized = ?) THEN 1
        ELSE 2 END` : "0"} AS rank FROM cards
    ), matches AS (
      SELECT ranked.* FROM ranked
      ${query ? `CROSS JOIN (SELECT lower(?) AS needle)
        WHERE rank < 2 OR instr(lower(text), needle) OR instr(lower(translation), needle)
          OR instr(lower(context), needle) OR instr(lower(pattern), needle) OR instr(lower(ipa), needle)
          OR EXISTS (
            SELECT 1 FROM catalog_phrase_analysis a WHERE a.phrase_id = ranked.phraseId AND a.active = 1
              AND (instr(lower(a.pattern), needle) OR instr(lower(a.ipa), needle))
          )` : ""}
    )
    SELECT * FROM matches
    ${cursor ? `WHERE rank > ? OR (rank = ? AND (julianday(${order}), phraseId)
      ${filter.comparison} (julianday(?), ?))` : ""}
    ORDER BY rank, julianday(${order}) ${filter.direction}, phraseId ${filter.direction}
    LIMIT ?
  `).bind(...values, limit + 1).all<CardRow>();
  const entries = results.slice(0, limit).map(row => ({
    phraseId: row.phraseId, text: row.text, sourceType: row.sourceType, category: vocabularyCategoryFromStatus(row.status),
    translation: row.translation, context: row.context, addedAt: row.addedAt, updatedAt: row.updatedAt,
    activeMeaningId: row.translation ? row.personalId ?? (row.sourceType === "custom"
      ? scopedLegacyMeaningId(row.phraseId) : VOCABULARY_LEGACY_MEANING_ID) : null,
  }));
  const last = results[limit - 1];
  const nextCursor = results.length > limit ? {
    phraseId: last.phraseId, addedAt: last.addedAt, ...(sort && { updatedAt: last.updatedAt }),
    ...(query && { query, category: category ?? "all", rank: last.rank }),
  } : null;
  return { entries, nextCursor, hasMore: nextCursor !== null };
}

export async function readCard(db: D1Database, userId: string, phraseId: string) {
  // At most a legacy value and a personal value are needed to identify the
  // active translation, or an opaque restore target on a hidden card.
  const [row, practice] = await Promise.all([
    readPhraseDetail(db, userId, { phraseId, limit: 2, activeOnly: true }),
    getPracticeSummary(db, userId, phraseId),
  ]);
  if (!row) return null;
  const target = row.activeMeaningId
    ? row.meanings.find(item => item.id === row.activeMeaningId)
    : row.meanings.find(item => item.source === "personal") ?? row.meanings[0];
  return {
    phraseId: row.phraseId, text: row.text, sourceType: row.sourceType, category: row.category,
    translation: row.translation, context: row.context,
    addedAt: row.addedAt, updatedAt: row.updatedAt, analysis: row.analysis, exampleCount: row.exampleCount,
    activeMeaningId: row.activeMeaningId, activeVersion: row.activeVersion,
    meaningTarget: target ? { meaningId: target.id, version: target.version } : null,
    practice,
  };
}
