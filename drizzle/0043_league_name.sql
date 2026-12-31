-- Earlier participants joined an alias-only leaderboard.
ALTER TABLE progress_settings ADD COLUMN league_share_name INTEGER NOT NULL DEFAULT 0
  CHECK (league_share_name IN (0, 1));
