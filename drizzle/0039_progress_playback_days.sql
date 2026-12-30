CREATE TABLE progress_playback_days (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, day),
  CHECK (user_id NOT GLOB 'demo:*')
);
