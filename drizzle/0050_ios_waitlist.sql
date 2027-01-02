-- Guests can request the iOS launch email without a Unmumble account.
CREATE TABLE ios_waitlist (
  email TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
  locale TEXT NOT NULL,
  created_at TEXT NOT NULL
);
