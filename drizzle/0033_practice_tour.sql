ALTER TABLE users ADD COLUMN practice_tour TEXT NOT NULL DEFAULT 'pending'
  CHECK (practice_tour IN ('pending', 'skipped', 'completed'));
