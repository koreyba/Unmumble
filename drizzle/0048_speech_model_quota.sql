-- One counter per UTC date and model family, e.g. kokoro:2027-01-01.
-- Production and preview use different databases. No account or IP data.
CREATE TABLE speech_model_quota (
  day TEXT PRIMARY KEY NOT NULL,
  reads INTEGER NOT NULL
);
