-- Browser approval expires in two minutes and can be redeemed only once.
CREATE TABLE mobile_login_codes (
  code_hash TEXT PRIMARY KEY NOT NULL,
  challenge TEXT NOT NULL,
  session_hash TEXT NOT NULL REFERENCES app_sessions(token_hash) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_mobile_login_expires ON mobile_login_codes(expires_at);
--> statement-breakpoint
CREATE INDEX idx_mobile_login_session ON mobile_login_codes(session_hash);
