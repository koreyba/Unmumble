-- Keep user ids and every existing foreign key stable during the provider change.
ALTER TABLE users ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX idx_users_google_sub ON users(google_sub);
CREATE INDEX idx_users_login_email ON users(email COLLATE NOCASE);
