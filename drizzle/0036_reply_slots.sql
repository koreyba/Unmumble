-- An unbound slot expires quickly. Pending slots follow the attempt lease.
-- Completion transfers the slot to the monthly counter in the same batch.
CREATE TABLE ai_reply_slots (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period INTEGER NOT NULL,
  attempt_id TEXT REFERENCES ai_chat_assistant_attempts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_reply_slots_period ON ai_reply_slots(user_id, period);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_reply_slot_attempt ON ai_reply_slots(attempt_id);
--> statement-breakpoint
CREATE VIEW ai_reply_usage AS
  SELECT user_id, period, used, period AS expires_at FROM usage_counters WHERE metric = 'turns'
  UNION ALL
  SELECT s.user_id, s.period, 1, s.expires_at FROM ai_reply_slots s
  LEFT JOIN ai_chat_assistant_attempts a ON a.id = s.attempt_id
  WHERE s.attempt_id IS NULL OR a.status = 'pending';
--> statement-breakpoint
CREATE UNIQUE INDEX idx_access_reset_operation
  ON access_audit(user_id, actor, json_extract(details, '$.operationId'))
  WHERE action = 'reset';
