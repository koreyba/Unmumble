-- NULL uses the default meaning, '' keeps the translation empty, otherwise the learner selected a meaning.
ALTER TABLE phrase_progress ADD COLUMN practice_meaning_id TEXT;
