-- Older Workers can still read and write stars on their original three-star scale.
-- Level zero means the row has only been written by an older Worker.
ALTER TABLE progress_awards ADD COLUMN level INTEGER NOT NULL DEFAULT 0
  CHECK (typeof(level) = 'integer' AND level >= 0);
