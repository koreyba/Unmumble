import { connectedSpeechEnabled, visiblePhraseSql, vocabularyKey } from "./visibility.ts";
import {
  isVocabularyCategoryFilter, isVocabularyStoredTimestamp, normalizeVocabularyMeaning,
  VOCABULARY_LIMITS, type VocabularyCategoryFilter, type VocabularyPage, type VocabularyPageCursor,
  type VocabularyStatus,
} from "./contracts.ts";
import { allSavedFields, type VocabularyEntryRow } from "./card-projection.ts";
import { pageFilterSql, type PageFilters } from "./page-filters.ts";
import { cleanVocabularySearchQuery, fail } from "./repository-validation.ts";
import { attachMeanings } from "./saved-meanings.ts";

type VocabularySearchCursor = VocabularyPageCursor & {
  query: string;
  category: VocabularyCategoryFilter;
  rank: number;
};

function boundedLimit(value: number, fallback: number) {
  return Number.isSafeInteger(value) && value > 0
    ? Math.min(value, VOCABULARY_LIMITS.readEntries)
    : fallback;
}

const ACTIVE_VOCABULARY_STATUSES = [
  "to_learn",
  "learning_now",
  "learnt",
  "learned",
] as const satisfies readonly VocabularyStatus[];

function statusesForCategory(
  category: VocabularyCategoryFilter,
): readonly VocabularyStatus[] {
  if (category === "to_learn") return ["to_learn"];
  if (category === "learning") return ["learning_now"];
  if (category === "learned") return ["learnt", "learned"];
  return ACTIVE_VOCABULARY_STATUSES;
}

function validPageCursor(value: VocabularyPageCursor | null | undefined, sort?: PageFilters["sort"]) {
  if (value == null) return value === null || value === undefined;
  if (
    typeof value.phraseId !== "string"
    || !value.phraseId
    || [...value.phraseId].length > 120
    || /[\r\n\0]/u.test(value.phraseId)
    || !isVocabularyStoredTimestamp(value.addedAt)
    || (sort && !isVocabularyStoredTimestamp(value.updatedAt))
  ) {
    return false;
  }
  return true;
}

export async function listPage(
  db: D1Database,
  userId: string,
  input: PageFilters & {
    category?: VocabularyCategoryFilter;
    limit?: number;
    cursor?: VocabularyPageCursor | null;
  } = {},
): Promise<VocabularyPage> {
  const category = input.category || "all";
  if (!isVocabularyCategoryFilter(category) || !validPageCursor(input.cursor, input.sort)) {
    fail("invalid_target", "Vocabulary page is invalid.");
  }
  const limit = boundedLimit(input.limit || 0, 10);
  const statuses = statusesForCategory(category);
  const statusPlaceholders = statuses.map(() => "?").join(", ");
  const cursor = input.cursor || null;
  const filter = pageFilterSql(input);
  const orderDate = input.sort ? "progress.updated_at" : "progress.created_at";
  const cursorPredicate = cursor
    ? `AND (julianday(${orderDate}), phrases.id) ${filter.comparison} (julianday(?), ?)`
    : "";
  const bindings: unknown[] = [userId, ...statuses, userId, ...filter.values];
  if (cursor) bindings.push(input.sort ? cursor.updatedAt : cursor.addedAt, cursor.phraseId);
  bindings.push(limit + 1);
  const result = await db.prepare(`
    SELECT ${allSavedFields}
    FROM phrase_progress AS progress
    JOIN phrases ON phrases.id = progress.phrase_id
    WHERE progress.user_id = ?
      AND progress.status IN (${statusPlaceholders})
      AND ${visiblePhraseSql("phrases")}
      ${filter.where}
      ${cursorPredicate}
    ORDER BY julianday(${orderDate}) ${filter.direction}, phrases.id ${filter.direction}
    LIMIT ?
  `).bind(...bindings).all<VocabularyEntryRow>();
  const pageRows = result.results.slice(0, limit);
  const entries = await attachMeanings(db, userId, pageRows);
  const hasMore = result.results.length > limit;
  const last = pageRows.at(-1);
  return {
    entries,
    hasMore,
    nextCursor: hasMore && last
      ? { addedAt: last.added_at, phraseId: last.phrase_id,
        ...(input.sort ? { updatedAt: last.updated_at } : {}) }
      : null,
  };
}

export async function listRecent(db: D1Database, userId: string, requestedLimit = 5) {
  return (await listPage(db, userId, {
    category: "all",
    limit: boundedLimit(requestedLimit, 5),
  })).entries;
}

export async function searchPage(db: D1Database, userId: string, input: PageFilters & {
  practice?: boolean;
  query: string;
  category?: VocabularyCategoryFilter;
  cursor?: VocabularySearchCursor | null;
  limit?: number;
}) {
  const query = cleanVocabularySearchQuery(input.query);
  const { category = "all", cursor } = input;
  if (!isVocabularyCategoryFilter(category) || !validPageCursor(cursor, input.sort)
    || (cursor && (cursor.query !== query || cursor.category !== category || ![0, 1, 2].includes(cursor.rank)))) {
    fail("invalid_target", "Search cursor or category is invalid.");
  }
  if (!query) return { entries: [], hasMore: false, nextCursor: null };
  const statuses = statusesForCategory(category);
  const normalizedQuery = normalizeVocabularyMeaning(query);
  const textKey = vocabularyKey(query);
  const matchCatalog = input.practice && connectedSpeechEnabled();
  const limit = boundedLimit(input.limit ?? 10, 10);
  const filter = pageFilterSql(input);
  const orderDate = input.sort ? "updated_at" : "added_at";
  const cursorPredicate = cursor
    ? `WHERE match_rank > ? OR (
        match_rank = ? AND (julianday(${orderDate}), phrase_id) ${filter.comparison} (julianday(?), ?)
      )`
    : "";
  // D1 caps LIKE patterns at 50 bytes. instr searches literal text and lower preserves ASCII case folding.
  const result = await db.prepare(`
    WITH matches AS (
      SELECT ${allSavedFields},
        CASE
          WHEN phrases.text_key = ? THEN 0
          WHEN phrases.translation = ? COLLATE NOCASE THEN 1
          WHEN EXISTS (
            SELECT 1 FROM phrase_meanings AS exact_meanings
            WHERE exact_meanings.user_id = progress.user_id
              AND exact_meanings.phrase_id = phrases.id
              AND exact_meanings.normalized_translation = ?
          ) THEN 1
          ELSE 2
        END AS match_rank
      FROM phrase_progress AS progress
      JOIN phrases ON phrases.id = progress.phrase_id
      WHERE progress.user_id = ?
        AND progress.status IN (${statuses.map(() => "?").join(", ")})
        AND ${visiblePhraseSql("phrases")}
        ${filter.where}
        AND (
          ${input.practice ? `instr(lower(phrases.context), lower(?)) > 0
          OR instr(lower(phrases.pattern), lower(?)) > 0 OR instr(lower(phrases.ipa), lower(?)) > 0
          OR` : ""}
          ${matchCatalog ? `EXISTS (
            SELECT 1 FROM catalog_phrase_analysis a WHERE a.phrase_id = phrases.id AND a.active = 1
              AND (instr(lower(a.pattern), lower(?)) > 0 OR instr(lower(a.ipa), lower(?)) > 0)
          ) OR` : ""}
          instr(phrases.text_key, ?) > 0
          OR instr(lower(phrases.translation), lower(?)) > 0
          OR EXISTS (
            SELECT 1 FROM phrase_meanings AS matching_meanings
            WHERE matching_meanings.user_id = progress.user_id
              AND matching_meanings.phrase_id = phrases.id
              AND (
                instr(lower(matching_meanings.translation), lower(?)) > 0
                OR matching_meanings.normalized_translation = ?
                ${input.practice ? "OR instr(lower(matching_meanings.context), lower(?)) > 0" : ""}
              )
          )
        )
    )
    SELECT * FROM matches
    ${cursorPredicate}
    ORDER BY match_rank, julianday(${orderDate}) ${filter.direction}, phrase_id ${filter.direction}
    LIMIT ?
  `).bind(
    textKey, query, normalizedQuery,
    userId, ...statuses, userId, ...filter.values,
    ...(input.practice ? [query, query, query] : []),
    ...(matchCatalog ? [query, query] : []),
    textKey, query, query, normalizedQuery,
    ...(input.practice ? [query] : []),
    ...(cursor ? [cursor.rank, cursor.rank, input.sort ? cursor.updatedAt : cursor.addedAt, cursor.phraseId] : []),
    limit + 1,
  ).all<VocabularyEntryRow & { match_rank: number }>();
  const rows = result.results.slice(0, limit);
  const last = rows.at(-1);
  const hasMore = result.results.length > limit;
  return {
    entries: await attachMeanings(db, userId, rows, { query, normalizedQuery, practice: input.practice }),
    hasMore,
    nextCursor: hasMore && last
      ? { query, category, rank: last.match_rank, addedAt: last.added_at, phraseId: last.phrase_id,
        ...(input.sort ? { updatedAt: last.updated_at } : {}) }
      : null,
  };
}
