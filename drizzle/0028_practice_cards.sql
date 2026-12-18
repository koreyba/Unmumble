-- An empty key keeps old inserts compatible. The application compares the
-- displayed values as well, including legacy phrases and shared catalog rows.
ALTER TABLE phrases ADD COLUMN card_key text NOT NULL DEFAULT '';
--> statement-breakpoint
DROP INDEX idx_phrases_custom_owner_text_nocase;
--> statement-breakpoint
CREATE UNIQUE INDEX idx_phrases_custom_card
  ON phrases (owner_id, text COLLATE NOCASE, card_key)
  WHERE source_type = 'custom' AND owner_id IS NOT NULL;
--> statement-breakpoint
-- Keep the currently selected translation and all phrase-level links on the
-- original ID. Move additional personal translations without copying secrets,
-- changing the shared catalog, or revealing deliberately hidden meanings.
CREATE TABLE _card_moves (meaning_id text PRIMARY KEY, target_id text NOT NULL);
--> statement-breakpoint
INSERT INTO _card_moves
SELECT m.id, 'phrase-' || lower(hex(randomblob(16)))
FROM phrase_meanings m
JOIN phrases p ON p.id = m.phrase_id
JOIN phrase_progress g ON g.phrase_id = p.id AND g.user_id = m.user_id
WHERE (p.source_type = 'preset' OR p.owner_id = m.user_id)
  AND g.practice_meaning_id IS NOT ''
  AND m.id <> coalesce(g.practice_meaning_id,
    CASE WHEN p.source_type = 'custom' AND p.translation <> '' THEN ''
         ELSE (SELECT id FROM phrase_meanings WHERE user_id = m.user_id AND phrase_id = m.phrase_id
               ORDER BY created_at, id LIMIT 1) END);
--> statement-breakpoint
INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at, card_key)
SELECT x.target_id, p.text, p.text, 'custom', m.user_id, m.created_at, m.updated_at, 'migrated:' || m.id
FROM _card_moves x JOIN phrase_meanings m ON m.id = x.meaning_id JOIN phrases p ON p.id = m.phrase_id;
--> statement-breakpoint
INSERT INTO phrase_progress (user_id, phrase_id, status, practice_meaning_id, created_at, updated_at)
SELECT g.user_id, x.target_id, g.status, m.id, g.created_at, g.updated_at
FROM _card_moves x JOIN phrase_meanings m ON m.id = x.meaning_id
JOIN phrase_progress g ON g.phrase_id = m.phrase_id AND g.user_id = m.user_id;
--> statement-breakpoint
UPDATE ai_chat_practice_items SET phrase_id = x.target_id
FROM _card_moves x JOIN phrase_meanings m ON m.id = x.meaning_id
WHERE ai_chat_practice_items.selected_meaning_id = m.id AND ai_chat_practice_items.phrase_id = m.phrase_id
  AND ai_chat_practice_items.chat_id IN (SELECT id FROM ai_chats WHERE user_id = m.user_id);
--> statement-breakpoint
UPDATE phrase_meanings SET phrase_id = x.target_id FROM _card_moves x WHERE id = x.meaning_id;
--> statement-breakpoint
DROP TABLE _card_moves;
