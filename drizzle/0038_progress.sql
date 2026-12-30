CREATE TABLE progress_settings (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal INTEGER NOT NULL DEFAULT 5 CHECK (goal IN (5, 10, 20)),
  league_alias TEXT,
  CHECK (user_id NOT GLOB 'demo:*')
);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_progress_settings_alias ON progress_settings(league_alias)
  WHERE league_alias IS NOT NULL;
--> statement-breakpoint
CREATE TABLE progress_awards (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track TEXT NOT NULL CHECK (track IN ('saved', 'reviews', 'learned', 'listened', 'videos', 'words')),
  stars INTEGER NOT NULL CHECK (stars IN (1, 2, 3)),
  PRIMARY KEY (user_id, track),
  CHECK (user_id NOT GLOB 'demo:*')
);
--> statement-breakpoint
CREATE TABLE progress_visits (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, day),
  CHECK (user_id NOT GLOB 'demo:*')
);
--> statement-breakpoint
CREATE TABLE progress_listens (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phrase_id TEXT NOT NULL REFERENCES phrases(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, phrase_id),
  CHECK (user_id NOT GLOB 'demo:*')
);
--> statement-breakpoint
CREATE INDEX idx_progress_listens_phrase ON progress_listens(phrase_id);
--> statement-breakpoint
ALTER TABLE saved_videos ADD COLUMN first_played_at TEXT;
--> statement-breakpoint
-- Ordered personal history and the weekly range for each league member.
CREATE INDEX idx_practice_events_progress
  ON phrase_practice_events(user_id, practiced_at, id, phrase_id, rating);
--> statement-breakpoint
-- Find the newest 50 eligible turns without scanning message bodies.
CREATE INDEX idx_chat_progress
  ON ai_chat_messages(chat_id, created_at DESC, sequence DESC, client_message_id)
  WHERE role = 'user' AND status = 'complete';
