-- Existing clients and rows belong to English. Child rows inherit their
-- language from the phrase / chat, including the high-volume event history.
ALTER TABLE phrases ADD COLUMN learning_language TEXT NOT NULL DEFAULT 'en';
--> statement-breakpoint
ALTER TABLE ai_chats ADD COLUMN learning_language TEXT NOT NULL DEFAULT 'en';
--> statement-breakpoint
-- NOCASE folds ASCII only. Preserve the learner's spelling on the card.
-- Store the folded key only in the indexes that previously stored text.
ALTER TABLE phrases ADD COLUMN text_key TEXT GENERATED ALWAYS AS (
  lower(CASE WHEN learning_language = 'de' THEN
    replace(replace(replace(replace(text, 'Ä', 'ä'), 'Ö', 'ö'), 'Ü', 'ü'), 'ẞ', 'ß')
    ELSE text END)
) VIRTUAL;
--> statement-breakpoint
-- Keep the existing keys until all writers have switched to course-aware queries.
ALTER TABLE progress_awards ADD COLUMN learning_language TEXT NOT NULL DEFAULT 'en';
--> statement-breakpoint
ALTER TABLE progress_playback_days ADD COLUMN learning_language TEXT NOT NULL DEFAULT 'en';
--> statement-breakpoint
ALTER TABLE progress_chat_start ADD COLUMN learning_language TEXT NOT NULL DEFAULT 'en';
--> statement-breakpoint
ALTER TABLE progress_chat_words ADD COLUMN learning_language TEXT NOT NULL DEFAULT 'en';
--> statement-breakpoint
ALTER TABLE progress_settings ADD COLUMN learning_language TEXT NOT NULL DEFAULT 'en';
--> statement-breakpoint
-- Temporary exact-match indexes for the new reader. The previous Worker
-- still needs the old NOCASE indexes and its existing uniqueness rules.
CREATE INDEX idx_phrases_bridge_preset ON phrases(learning_language, text_key)
  WHERE source_type = 'preset';
--> statement-breakpoint
CREATE INDEX idx_phrases_bridge_custom ON phrases(owner_id, learning_language, text_key)
  WHERE source_type = 'custom' AND owner_id IS NOT NULL;
