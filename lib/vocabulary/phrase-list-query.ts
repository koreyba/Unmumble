import { catalogAnalysisSql } from "../catalog/analysis-sql.ts";
import { catalogEnabled, connectedSpeechEnabled, visiblePhraseSql, vocabularyKey } from "./visibility.ts";
import type { CatalogJoinedRow } from "@/lib/catalog/catalog-api";
import { personalMeaningJoin, practiceContext, practiceTranslation } from "./card-projection.ts";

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

function phraseProjection(filter = "") {
  const analysis = catalogEnabled() ? catalogAnalysisSql(connectedSpeechEnabled()) : null;
  return `
  SELECT
    p.id, p.text, p.pattern, p.ipa,
    ${practiceTranslation} AS translation,
    ${practiceContext} AS context,
    p.source_type, p.catalog_order,
    COALESCE(progress.status, 'pick') AS status, progress.practice_meaning_id,
    p.created_at, COALESCE(progress.updated_at, p.updated_at) AS updated_at,
    ${analysis?.columns ?? "NULL AS mechanisms_json"}
  FROM phrases AS p
  LEFT JOIN phrase_progress AS progress
    ON progress.phrase_id = p.id AND progress.user_id = ?
  ${personalMeaningJoin}
  ${analysis ? "LEFT JOIN catalog_phrase_analysis AS analysis ON analysis.phrase_id = p.id AND analysis.active = 1" : ""}
  ${analysis?.join ?? ""}
  WHERE ${visiblePhraseSql()} ${filter}
  ${analysis?.group ?? ""}
  `;
}

// A trainer opened with text only needs one card, even for large libraries.
// Prefer saved cards. Keep examples under the same ownership and language
// check as the card, in a single D1 snapshot.
export async function readPhraseDetail(
  db: D1Database, userId: string, match: { id: string } | { text: string },
) {
  const byId = "id" in match;
  const result = await db.prepare(`
    WITH card AS (
      ${phraseProjection(byId ? "AND p.id = ?" : "AND p.text_key = ?")}
      ${byId ? "" : "ORDER BY coalesce(progress.status, 'pick') = 'pick', p.updated_at DESC, p.id"}
      LIMIT 1
    )
    SELECT card.*,
      e.id AS example_id,
      e.phrase_id AS example_phrase_id,
      e.provider AS example_provider,
      e.external_id AS example_external_id,
      e.query AS example_query,
      e.caption AS example_caption,
      e.accent AS example_accent,
      e.metadata AS example_metadata,
      e.created_at AS example_created_at
    FROM card LEFT JOIN phrase_examples AS e ON e.user_id = ? AND e.phrase_id = card.id
    ORDER BY e.created_at DESC
  `).bind(userId, userId, userId, byId ? match.id : vocabularyKey(match.text), userId).all<CatalogJoinedRow & EmbeddedExampleRow>();
  return { rows: result.results.slice(0, 1), examples: result.results };
}

export async function readPhraseList(db: D1Database, userId: string) {
  const result = await db.prepare(`${phraseProjection()}
    ORDER BY
      CASE WHEN COALESCE(progress.status, 'pick') = 'pick' THEN 0 ELSE 1 END,
      CASE WHEN COALESCE(progress.status, 'pick') = 'pick' THEN p.catalog_order END ASC,
      p.updated_at DESC
  `).bind(userId, userId, userId).all<PhraseListRow>();
  return result.results;
}
