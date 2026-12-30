-- Carry over the old rolling challenge once, keeping only the number earned before today.
CREATE TABLE progress_chat_start (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prior_uses INTEGER NOT NULL CHECK (prior_uses >= 0),
  CHECK (user_id NOT GLOB 'demo:*')
);
--> statement-breakpoint
-- No message text, vocabulary or chat identifiers. Each fingerprint is scoped to one user and day.
CREATE TABLE progress_chat_words (
  user_id TEXT NOT NULL REFERENCES progress_chat_start(user_id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (user_id, day, fingerprint)
);
