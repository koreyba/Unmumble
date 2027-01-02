import { pathToFileURL } from "node:url";
import { sqlLiteral } from "./generate-connected-speech-migration.mjs";
import { GERMAN_CARDS } from "../lib/catalog/german.ts";

// Simple phrase collections use the shared catalog without phonetic annotations.
// Generate a new, append-only D1 migration for each new collection.
export function phraseCatalogSql(language, cards) {
  const values = cards.map(({ id, text, rank }) =>
    `(${sqlLiteral(id)}, ${sqlLiteral(text)}, ${rank})`).join(",\n  ");
  return `-- Generated course presets. The source list also supplies the home examples.
WITH collection(id, text, rank) AS (VALUES
  ${values}
)
INSERT INTO phrases (id, learning_language, text, pattern, source_type, catalog_order, created_at, updated_at)
SELECT id, ${sqlLiteral(language)}, text, text, 'preset', rank, datetime('now'), datetime('now')
FROM collection;
--> statement-breakpoint
INSERT INTO catalog_phrase_analysis (phrase_id, kind, rank, pattern, ipa, search_query)
SELECT id, 'lexicon', catalog_order, text, '', text FROM phrases
WHERE source_type = 'preset' AND learning_language = ${sqlLiteral(language)}
  AND id IN (${cards.map(card => sqlLiteral(card.id)).join(", ")});`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(phraseCatalogSql("de", GERMAN_CARDS));
}
