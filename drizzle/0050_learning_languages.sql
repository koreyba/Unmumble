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
DROP INDEX idx_phrases_text_nocase;
--> statement-breakpoint
-- Custom cards already have a covering key by owner. Keep this index small
-- and independent of how many learners have saved a common word.
CREATE INDEX idx_phrases_text_nocase ON phrases(text_key) WHERE source_type = 'preset';
--> statement-breakpoint
DROP INDEX idx_phrases_custom_card;
--> statement-breakpoint
CREATE UNIQUE INDEX idx_phrases_custom_card ON phrases(owner_id, learning_language, text_key, card_key)
  WHERE source_type = 'custom' AND owner_id IS NOT NULL;
--> statement-breakpoint
DROP INDEX idx_phrases_owner_updated;
--> statement-breakpoint
CREATE INDEX idx_phrases_owner_updated ON phrases(owner_id, learning_language, updated_at);
--> statement-breakpoint
DROP INDEX idx_ai_chats_user_updated;
--> statement-breakpoint
CREATE INDEX idx_ai_chats_user_updated ON ai_chats(user_id, learning_language, updated_at DESC, id DESC);
--> statement-breakpoint
DROP INDEX idx_saved_videos_user_youtube;
--> statement-breakpoint
CREATE UNIQUE INDEX idx_saved_videos_user_youtube ON saved_videos(user_id, language, youtube_video_id);
--> statement-breakpoint
DROP INDEX idx_saved_videos_user_updated_id;
--> statement-breakpoint
CREATE INDEX idx_saved_videos_user_updated_id ON saved_videos(user_id, language, updated_at DESC, id ASC);
--> statement-breakpoint
-- Only small per-learner aggregates lack a parent carrying the course.
-- Use a single clustered composite key instead of a second rowid B-tree.
CREATE TABLE next_awards (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learning_language TEXT NOT NULL DEFAULT 'en',
  track TEXT NOT NULL CHECK (track IN ('saved', 'reviews', 'learned', 'listened', 'videos', 'words')),
  stars INTEGER NOT NULL CHECK (stars IN (1, 2, 3)),
  level INTEGER NOT NULL DEFAULT 0 CHECK (typeof(level) = 'integer' AND level >= 0),
  PRIMARY KEY (user_id, learning_language, track),
  CHECK (user_id NOT GLOB 'demo:*')
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO next_awards(user_id, track, stars, level) SELECT user_id, track, stars, level FROM progress_awards;
--> statement-breakpoint
DROP TABLE progress_awards;
--> statement-breakpoint
ALTER TABLE next_awards RENAME TO progress_awards;
--> statement-breakpoint
CREATE TABLE next_playback_days (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learning_language TEXT NOT NULL DEFAULT 'en',
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, learning_language, day),
  CHECK (user_id NOT GLOB 'demo:*')
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO next_playback_days(user_id, day) SELECT user_id, day FROM progress_playback_days;
--> statement-breakpoint
DROP TABLE progress_playback_days;
--> statement-breakpoint
ALTER TABLE next_playback_days RENAME TO progress_playback_days;
--> statement-breakpoint
CREATE TABLE next_chat_start (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learning_language TEXT NOT NULL DEFAULT 'en',
  prior_uses INTEGER NOT NULL CHECK (prior_uses >= 0),
  PRIMARY KEY (user_id, learning_language),
  CHECK (user_id NOT GLOB 'demo:*')
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO next_chat_start(user_id, prior_uses) SELECT user_id, prior_uses FROM progress_chat_start;
--> statement-breakpoint
CREATE TABLE next_chat_words (
  user_id TEXT NOT NULL,
  learning_language TEXT NOT NULL DEFAULT 'en',
  day TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (user_id, learning_language, day, fingerprint),
  FOREIGN KEY (user_id, learning_language) REFERENCES next_chat_start(user_id, learning_language) ON DELETE CASCADE
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO next_chat_words(user_id, day, fingerprint) SELECT user_id, day, fingerprint FROM progress_chat_words;
--> statement-breakpoint
DROP TABLE progress_chat_words;
--> statement-breakpoint
DROP TABLE progress_chat_start;
--> statement-breakpoint
ALTER TABLE next_chat_start RENAME TO progress_chat_start;
--> statement-breakpoint
ALTER TABLE next_chat_words RENAME TO progress_chat_words;
--> statement-breakpoint
-- League opt-in and name sharing must never carry over to another course.
CREATE TABLE next_settings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learning_language TEXT NOT NULL DEFAULT 'en',
  goal INTEGER NOT NULL DEFAULT 5 CHECK (goal IN (5, 10, 20)),
  league_alias TEXT,
  league_share_name INTEGER NOT NULL DEFAULT 0 CHECK (league_share_name IN (0, 1)),
  PRIMARY KEY (user_id, learning_language),
  CHECK (user_id NOT GLOB 'demo:*')
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO next_settings(user_id, goal, league_alias, league_share_name)
  SELECT user_id, goal, league_alias, league_share_name FROM progress_settings;
--> statement-breakpoint
DROP TABLE progress_settings;
--> statement-breakpoint
ALTER TABLE next_settings RENAME TO progress_settings;
--> statement-breakpoint
CREATE UNIQUE INDEX idx_progress_settings_alias ON progress_settings(league_alias) WHERE league_alias IS NOT NULL;
--> statement-breakpoint
CREATE INDEX idx_progress_settings_members ON progress_settings(learning_language, league_alias) WHERE league_alias IS NOT NULL;
