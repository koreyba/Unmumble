-- Keep existing preferences and change the default only for new accounts.
ALTER TABLE users RENAME COLUMN auto_move_to_learned TO previous_auto_move_to_learned;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN auto_move_to_learned INTEGER NOT NULL DEFAULT 1 CHECK (auto_move_to_learned IN (0, 1));
--> statement-breakpoint
UPDATE users SET auto_move_to_learned = 0 WHERE previous_auto_move_to_learned = 0;
--> statement-breakpoint
ALTER TABLE users DROP COLUMN previous_auto_move_to_learned;
