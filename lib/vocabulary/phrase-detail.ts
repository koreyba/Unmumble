import { catalogEnabled, connectedSpeechEnabled, visiblePhraseSql } from "./visibility.ts";
import { mapCatalogRows, type CatalogProjectionRow } from "../catalog/catalog-api.ts";
import {
  scopedLegacyMeaningId,
  VOCABULARY_LEGACY_MEANING_ID,
  VOCABULARY_LIMITS,
  vocabularyCategoryFromStatus,
  type VocabularyEntry,
  type VocabularyMeaning,
  type VocabularyStatus,
} from "./contracts.ts";
import {
  activeFields, personalMeaningJoin, practiceFields, practiceMeaningId, selectionSnapshot,
} from "./card-projection.ts";
import { meaningVersion } from "./meaning-selection.ts";

// Inclusive key of the first personal meaning on the next page. A legacy
// meaning is always first and never needs a synthetic creation timestamp.
export type PhraseDetailCursor = {
  phraseId: string;
  createdAt: string;
  meaningId: string;
};

type DetailRow = CatalogProjectionRow & {
  source_type: VocabularyEntry["sourceType"];
  status: VocabularyStatus;
  added_at: string;
  updated_at: string;
  translation: string;
  context: string;
  legacy_translation: string;
  legacy_context: string;
  personal_id: string | null;
  selection_snapshot: string;
  personal_count: number;
  personal_json: string;
  example_count: number;
};

type PersonalRow = { id: string; createdAt: string; translation: string; context: string };

export async function readPhraseDetail(
  db: D1Database,
  userId: string,
  { phraseId, limit = VOCABULARY_LIMITS.readEntries, cursor, activeOnly }: {
    phraseId: string;
    limit?: number;
    cursor?: PhraseDetailCursor | null;
    activeOnly?: boolean;
  },
) {
  if (cursor && cursor.phraseId !== phraseId) return null;
  const pageSize = Number.isSafeInteger(limit) && limit > 0
    ? Math.min(limit, VOCABULARY_LIMITS.readEntries)
    : VOCABULARY_LIMITS.readEntries;

  const catalog = catalogEnabled();
  // Keep the Practice selection, counts and bounded page in one D1 snapshot.
  const row = await db.prepare(`
    SELECT p.id, p.text, p.source_type, progress.status,
           progress.created_at AS added_at, progress.updated_at,
           p.translation AS legacy_translation, p.context AS legacy_context,
           ${activeOnly ? activeFields : practiceFields},
           ${practiceMeaningId} AS personal_id,
           ${selectionSnapshot} AS selection_snapshot,
           ${catalog ? `analysis.kind AS analysis_kind, analysis.rank AS analysis_rank,
           analysis.pattern AS analysis_pattern, analysis.ipa AS analysis_ipa,
           analysis.search_query AS analysis_search_query, analysis.alternate_query AS analysis_alternate_query,` : ""}
           ${connectedSpeechEnabled() ? `(SELECT json_group_array(json_array(mechanism, display_order))
            FROM phrase_mechanisms WHERE phrase_id = p.id)` : "NULL"} AS mechanisms_json,
           (SELECT COUNT(*) FROM phrase_examples
            WHERE user_id = progress.user_id AND phrase_id = p.id
              AND provider IN ('youglish', 'tatoeba') AND id <> '' AND external_id <> '' AND query <> '') AS example_count,
           (SELECT COUNT(*) FROM phrase_meanings
            WHERE user_id = progress.user_id AND phrase_id = p.id) AS personal_count,
           (SELECT json_group_array(json_object(
              'id', id, 'createdAt', created_at, 'translation', translation, 'context', context
            )) FROM (
              SELECT id, created_at, translation, context FROM phrase_meanings
              WHERE user_id = progress.user_id AND phrase_id = p.id
                ${activeOnly ? "AND (nullif(progress.practice_meaning_id, '') IS NULL OR id = progress.practice_meaning_id)" : ""}
                ${cursor ? "AND (created_at, id) >= (?, ?)" : ""}
              ORDER BY created_at, id LIMIT ?
            )) AS personal_json
    FROM phrases AS p
    JOIN phrase_progress AS progress ON progress.phrase_id = p.id AND progress.user_id = ?
    ${personalMeaningJoin}
    ${catalog ? "LEFT JOIN catalog_phrase_analysis AS analysis ON analysis.phrase_id = p.id AND analysis.active = 1" : ""}
    WHERE p.id = ? AND ${visiblePhraseSql("p", "progress.user_id")}
      AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
  `).bind(
    ...(cursor ? [cursor.createdAt, cursor.meaningId] : []),
    pageSize + 1, userId, userId, phraseId,
  ).first<DetailRow>();
  if (!row) return null;
  return detailFromRow(row, pageSize, Boolean(cursor), catalog);
}

async function detailFromRow(row: DetailRow, pageSize: number, continuation: boolean, catalog: boolean) {
  const legacyId = row.source_type === "custom" ? scopedLegacyMeaningId(row.id) : VOCABULARY_LEGACY_MEANING_ID;
  const hasLegacy = Boolean(row.legacy_translation.trim());
  const meanings: (VocabularyMeaning & { id: string })[] = [];
  if (hasLegacy && !continuation) {
    meanings.push({ id: legacyId, source: "legacy", translation: row.legacy_translation, context: row.legacy_context });
  }
  const personal = JSON.parse(row.personal_json) as PersonalRow[];
  const slots = pageSize - meanings.length;
  for (const { id, translation, context } of personal.slice(0, slots)) {
    meanings.push({ id, source: "personal", translation, context });
  }
  const next = personal.at(slots);
  const activeVersion = await meaningVersion(row.selection_snapshot);
  return {
    phraseId: row.id,
    text: row.text,
    category: vocabularyCategoryFromStatus(row.status),
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    sourceType: row.source_type,
    analysis: catalog ? mapCatalogRows([row]).at(0)?.analysis ?? null : null,
    activeMeaningId: row.translation.trim() ? row.personal_id ?? legacyId : null,
    activeVersion,
    translation: row.translation,
    context: row.context,
    meaningCount: row.personal_count + Number(hasLegacy),
    meanings: await Promise.all(meanings.map(async meaning => ({
      ...meaning,
      version: await meaningVersion(row.selection_snapshot, meaning),
    }))),
    nextCursor: next ? { phraseId: row.id, createdAt: next.createdAt, meaningId: next.id } : null,
    exampleCount: row.example_count,
  };
}
