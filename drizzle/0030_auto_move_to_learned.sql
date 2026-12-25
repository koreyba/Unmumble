ALTER TABLE users ADD COLUMN auto_move_to_learned INTEGER NOT NULL DEFAULT 0 CHECK (auto_move_to_learned IN (0, 1));
