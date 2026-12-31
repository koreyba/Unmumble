import type { CatalogJoinedRow } from "@/lib/catalog/catalog-api";
import { personalMeaningJoin, practiceContext, practiceTranslation } from "./edit-practice-phrase";

export type EmbeddedExampleRow = {
  example_id: string | null;
  example_phrase_id: string | null;
  example_provider: "youglish" | "tatoeba" | null;
  example_external_id: string | null;
  example_query: string | null;
  example_caption: string | null;
  example_accent: string | null;
  example_metadata: string | null;
  example_created_at: string | null;
};

export type PhraseListRow = CatalogJoinedRow & { practice_meaning_id: string | null };

const phraseProjection = `
  SELECT
    p.id, p.text, p.pattern, p.ipa,
    ${practiceTranslation} AS translation,
    ${practiceContext} AS context,
    p.source_type, p.catalog_order,
    COALESCE(progress.status, 'pick') AS status, progress.practice_meaning_id,
    p.created_at, COALESCE(progress.updated_at, p.updated_at) AS updated_at,
    analysis.kind AS analysis_kind,
    analysis.rank AS analysis_rank,
    analysis.pattern AS analysis_pattern,
    analysis.ipa AS analysis_ipa,
    analysis.search_query AS analysis_search_query,
    analysis.alternate_query AS analysis_alternate_query,
    CASE WHEN count(mechanisms.mechanism) > 0
      THEN json_group_array(json_array(mechanisms.mechanism, mechanisms.display_order))
      ELSE '[]'
    END AS mechanisms_json
  FROM phrases AS p
  LEFT JOIN phrase_progress AS progress
    ON progress.phrase_id = p.id AND progress.user_id = ?
  ${personalMeaningJoin}
  LEFT JOIN catalog_phrase_analysis AS analysis
    ON analysis.phrase_id = p.id AND analysis.active = 1
  LEFT JOIN phrase_mechanisms AS mechanisms
    ON mechanisms.phrase_id = p.id
`;

export async function readPhraseDetail(db: D1Database, userId: string, phraseId: string) {
  const result = await db.prepare(`${phraseProjection}
    WHERE p.id = ? AND (p.source_type = 'preset' OR p.owner_id = ?)
    GROUP BY p.id
  `).bind(userId, userId, phraseId, userId).all<CatalogJoinedRow>();
  const examples = await db.prepare(`
    SELECT
      id AS example_id,
      phrase_id AS example_phrase_id,
      provider AS example_provider,
      external_id AS example_external_id,
      query AS example_query,
      caption AS example_caption,
      accent AS example_accent,
      metadata AS example_metadata,
      created_at AS example_created_at
    FROM phrase_examples
    WHERE user_id = ? AND phrase_id = ?
    ORDER BY created_at DESC
  `).bind(userId, phraseId).all<EmbeddedExampleRow>();
  return { rows: result.results, examples: examples.results };
}

export async function readPhraseList(db: D1Database, userId: string) {
  const result = await db.prepare(`${phraseProjection}
    WHERE p.source_type = 'preset' OR p.owner_id = ?
    GROUP BY p.id
    ORDER BY
      CASE WHEN COALESCE(progress.status, 'pick') = 'pick' THEN 0 ELSE 1 END,
      CASE WHEN COALESCE(progress.status, 'pick') = 'pick' THEN p.catalog_order END ASC,
      p.updated_at DESC
  `).bind(userId, userId, userId).all<PhraseListRow>();
  return result.results;
}
