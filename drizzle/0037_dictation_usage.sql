-- One completed recognition. A draft can use several clips, but only one
-- receipt is marked sent. Keep monthly usage independent of chat retention.
CREATE TABLE dictation_usage (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  audio_month TEXT NOT NULL,
  samples INTEGER NOT NULL CHECK (samples > 0),
  micro_usd_per_minute INTEGER NOT NULL CHECK (micro_usd_per_minute >= 0),
  sent_month TEXT,
  sent_characters INTEGER CHECK (sent_characters > 0),
  CHECK ((sent_month IS NULL) = (sent_characters IS NULL))
);
--> statement-breakpoint
CREATE INDEX idx_dictation_usage_user ON dictation_usage(user_id);
