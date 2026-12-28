CREATE TABLE billing_sources (
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('chrome','core','pro')),
  status TEXT NOT NULL CHECK (status IN ('active','canceling','grace','revoked')),
  period_end INTEGER NOT NULL,
  next_plan TEXT CHECK (next_plan IN ('chrome','core','pro')),
  PRIMARY KEY (provider, external_id)
);
--> statement-breakpoint
CREATE INDEX idx_billing_sources_user ON billing_sources(user_id);
--> statement-breakpoint
CREATE TABLE access_gifts (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL CHECK (plan IN ('chrome','core','pro')),
  until INTEGER
);
--> statement-breakpoint
CREATE TABLE usage_limits (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  metric TEXT NOT NULL,
  allowance INTEGER NOT NULL CHECK (allowance >= 0),
  PRIMARY KEY (user_id, metric)
);
--> statement-breakpoint
CREATE TABLE usage_counters (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  metric TEXT NOT NULL,
  period INTEGER NOT NULL,
  generation TEXT NOT NULL,
  used INTEGER NOT NULL CHECK (used >= 0),
  PRIMARY KEY (user_id, metric, period)
);
--> statement-breakpoint
CREATE TABLE daily_examples (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period INTEGER NOT NULL,
  reference TEXT NOT NULL,
  PRIMARY KEY (user_id, period, reference)
);
--> statement-breakpoint
CREATE TABLE access_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL,
  reason TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_access_audit_user ON access_audit(user_id, id);
