-- Branch preview already created this journal before the two name migrations landed.
-- Each action is its own durable award/correction event and private audit record.
-- Only the delivery fields change. Revocations leave the original occurrence consumed.
CREATE TABLE IF NOT EXISTS special_badge_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('badge.awarded.v1', 'badge.revoked.v1')),
  created_at TEXT NOT NULL,
  count_after INTEGER NOT NULL CHECK (count_after >= 0),
  occurrence TEXT,
  reference_id TEXT,
  operation_id TEXT UNIQUE,
  actor TEXT,
  reason TEXT,
  lease_id TEXT,
  lease_until INTEGER,
  acknowledged_at TEXT,
  CHECK (user_id NOT GLOB 'demo:*'),
  CHECK ((actor IS NULL) = (operation_id IS NULL) AND (reason IS NULL) = (operation_id IS NULL)),
  CHECK ((occurrence IS NOT NULL AND reference_id IS NULL AND event_type = 'badge.awarded.v1')
      OR (occurrence IS NULL AND reference_id IS NOT NULL AND operation_id IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_badge_occurrence ON special_badge_events(user_id, badge_id, occurrence);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_badge_correction ON special_badge_events(reference_id, event_type);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_special_badge_holders ON special_badge_events(badge_id, user_id, sequence);
