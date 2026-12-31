-- NULL follows the Google profile. An explicitly empty preference disables the name in chat.
ALTER TABLE users ADD COLUMN given_name TEXT;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN preferred_name TEXT;
