ALTER TABLE users ADD COLUMN trainer_tour TEXT NOT NULL DEFAULT 'pending'
  CHECK (trainer_tour IN ('pending', 'skipped', 'completed'));
