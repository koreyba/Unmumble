import { learningLanguage } from "@/lib/learning-context";
import { languages } from "@/lib/learning-language";
import { visiblePhraseSql, vocabularyKey } from "@/lib/vocabulary/visibility";
import {
  normalizeVocabularyMeaning, vocabularyStatusForCategory,
  type VocabularyCategory, type VocabularyPageCursor, type VocabularyStatus,
} from "@/lib/vocabulary/contracts";
import { activeFields, personalMeaningJoin, practiceMeaningId } from "@/lib/vocabulary/card-projection";
import { pageFilterSql, type PageFilters } from "@/lib/vocabulary/page-filters";

type CardCursor = VocabularyPageCursor & { rank?: number; query?: string; category?: string };
export type CardPage = PageFilters & { query?: string; category?: VocabularyCategory; cursor?: CardCursor; limit?: number };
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
  rank?: number;
};

const fields = `p.id AS phraseId, p.text, p.source_type AS sourceType, progress.status,
    progress.created_at AS addedAt, progress.updated_at AS updatedAt,
    ${activeFields}, ${practiceMeaningId} AS personalId`;

export function cardPageRows(db: D1Database, userId: string, input: CardPage & { limit: number }) {
  const { category, cursor, limit, query, sort } = input;
  const filter = pageFilterSql(input, "p");
  const statuses = !category ? ["to_learn", "learning_now", "learnt", "learned"]
    : category === "learned" ? ["learned", "learnt"] : [vocabularyStatusForCategory(category)];
  const where = `WHERE progress.user_id = ? AND ${visiblePhraseSql("p", "progress.user_id")}
    AND progress.status IN (${statuses.map(() => "?").join(", ")})
    ${filter.where}`;
  const values = [userId, ...statuses, ...filter.values];
  const after = cursor ? [sort ? cursor.updatedAt! : cursor.addedAt, cursor.phraseId] : [];

  if (!query) {
    // All list filters depend only on the phrase and progress. Resolve personal
    // meanings for this page plus the lookahead row, never the entire library.
    const position = sort ? "progress.updated_at" : "progress.created_at";
    const byPosition = `julianday(${position}) ${filter.direction}, progress.phrase_id ${filter.direction}`;
    return db.prepare(`
      WITH page AS (
        SELECT progress.phrase_id, progress.status, progress.created_at, progress.updated_at, progress.practice_meaning_id
        FROM phrase_progress progress JOIN phrases p ON p.id = progress.phrase_id
        ${where}
        ${cursor ? `AND (julianday(${position}), progress.phrase_id) ${filter.comparison} (julianday(?), ?)` : ""}
        ORDER BY ${byPosition}
        LIMIT ?
      )
      SELECT ${fields}
      FROM page progress JOIN phrases p ON p.id = progress.phrase_id
      ${personalMeaningJoin}
      ORDER BY ${byPosition}
    `).bind(...values, ...after, limit + 1, userId).all<CardRow>();
  }

  // Search must inspect the visible meaning before ranking or paging.
  const { connectedSpeech } = languages[learningLanguage()];
  const catalogMatches = connectedSpeech ? `
        OR instr(lower(pattern), needle) OR instr(lower(ipa), needle)
        OR EXISTS (
          SELECT 1 FROM catalog_phrase_analysis a WHERE a.phrase_id = ranked.phraseId AND a.active = 1
            AND (instr(lower(a.pattern), needle) OR instr(lower(a.ipa), needle))
        )` : "";
  const textKey = vocabularyKey(query);
  const order = sort ? "updatedAt" : "addedAt";
  return db.prepare(`
    WITH cards AS (
      SELECT ${fields}, fallback_meaning.normalized_translation AS normalized, p.text_key${connectedSpeech ? ", p.pattern, p.ipa" : ""}
      FROM phrase_progress progress JOIN phrases p ON p.id = progress.phrase_id
      ${personalMeaningJoin}
      ${where}
    ), ranked AS (
      SELECT cards.*, CASE
        WHEN text_key = ? THEN 0
        WHEN translation = ? COLLATE NOCASE OR (personalId IS NOT NULL AND normalized = ?) THEN 1
        ELSE 2 END AS rank FROM cards
    ), matches AS (
      SELECT ranked.* FROM ranked
      CROSS JOIN (SELECT lower(?) AS needle)
      WHERE rank < 2 OR instr(text_key, ?) OR instr(lower(translation), needle)
        OR instr(lower(context), needle)
        ${catalogMatches}
    )
    SELECT phraseId, text, sourceType, status, addedAt, updatedAt, translation, context, personalId, rank
    FROM matches
    ${cursor ? `WHERE rank > ? OR (rank = ? AND (julianday(${order}), phraseId)
      ${filter.comparison} (julianday(?), ?))` : ""}
    ORDER BY rank, julianday(${order}) ${filter.direction}, phraseId ${filter.direction}
    LIMIT ?
  `).bind(userId, ...values, textKey, query, normalizeVocabularyMeaning(query), query, textKey,
    ...(cursor ? [cursor.rank ?? 0, cursor.rank ?? 0, ...after] : []), limit + 1).all<CardRow>();
}
