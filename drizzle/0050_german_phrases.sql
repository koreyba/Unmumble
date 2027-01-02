-- Keep one index for the shared catalog, without indexing each learner's custom cards.
DROP INDEX idx_phrases_source_catalog;
--> statement-breakpoint
DROP INDEX idx_phrases_text_nocase;
--> statement-breakpoint
CREATE INDEX idx_phrases_text_nocase ON phrases(learning_language, text_key)
  WHERE source_type = 'preset';
--> statement-breakpoint
-- Generated course presets. The source list also supplies the home examples.
WITH collection(id, text, rank) AS (VALUES
  ('de-001', 'Guten Morgen', 1),
  ('de-002', 'Vielen Dank', 2),
  ('de-003', 'Ich weiß nicht', 3),
  ('de-004', 'Kein Problem', 4),
  ('de-005', 'Bis später', 5),
  ('de-006', 'Tut mir leid', 6),
  ('de-007', 'Einen Moment', 7),
  ('de-008', 'Sehr gerne', 8),
  ('de-009', 'Wie geht es dir', 9),
  ('de-010', 'Das stimmt', 10),
  ('de-011', 'Ich verstehe', 11),
  ('de-012', 'Keine Ahnung', 12)
)
INSERT INTO phrases (id, learning_language, text, pattern, source_type, catalog_order, created_at, updated_at)
SELECT id, 'de', text, text, 'preset', rank, datetime('now'), datetime('now')
FROM collection;
--> statement-breakpoint
INSERT INTO catalog_phrase_analysis (phrase_id, kind, rank, pattern, ipa, search_query)
SELECT id, 'lexicon', catalog_order, text, '', text FROM phrases
WHERE source_type = 'preset' AND learning_language = 'de'
  AND id IN ('de-001', 'de-002', 'de-003', 'de-004', 'de-005', 'de-006', 'de-007', 'de-008', 'de-009', 'de-010', 'de-011', 'de-012');
