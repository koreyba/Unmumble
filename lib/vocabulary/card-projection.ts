import type { VocabularyStatus } from "./contracts.ts";

// The single-meaning views use phrases AS p and phrase_progress AS progress.
// Bind the learner ID at the join, even for a catalog card without progress.
// NULL follows the default meaning. An explicit empty selection must not fall
// back to another saved meaning, the shared preset, or automatic translation.
export const personalMeaningJoin = `
  LEFT JOIN phrase_meanings AS fallback_meaning
    ON fallback_meaning.id = (
      SELECT candidate.id FROM phrase_meanings AS candidate
      WHERE candidate.user_id = ? AND candidate.phrase_id = p.id
        AND (progress.practice_meaning_id IS NULL OR candidate.id = progress.practice_meaning_id)
      ORDER BY candidate.created_at, candidate.id LIMIT 1
    )
`;

const personalFirst = `fallback_meaning.id IS NOT NULL AND (
  progress.practice_meaning_id = fallback_meaning.id OR p.source_type = 'preset' OR p.translation = ''
)`;
export const practiceTranslation = `CASE
  WHEN progress.practice_meaning_id = '' THEN ''
  WHEN ${personalFirst} THEN fallback_meaning.translation
  ELSE p.translation END`;
export const practiceContext = `CASE WHEN ${personalFirst} THEN fallback_meaning.context ELSE p.context END`;
export const practiceMeaningId = `CASE WHEN ${personalFirst} THEN fallback_meaning.id END`;

// get_phrase, selection changes and Practice edits compare the same snapshot.
export const selectionSnapshot = `json_array(
  progress.user_id, p.id, p.source_type, p.text, p.translation, p.context,
  progress.status, progress.updated_at, progress.practice_meaning_id,
  fallback_meaning.id, fallback_meaning.translation, fallback_meaning.context,
  (SELECT COUNT(*) FROM phrase_meanings WHERE user_id = progress.user_id AND phrase_id = p.id)
)`;

// Practice keeps the original example available to the editor after a clear.
export const practiceFields = `${practiceTranslation} AS translation, ${practiceContext} AS context`;

// Review and live tool reads hide both fields after an explicit clear.
export const activeFields = `${practiceTranslation} AS translation,
  CASE WHEN progress.practice_meaning_id = '' THEN '' ELSE ${practiceContext} END AS context`;

// Saved entries use the raw catalog/legacy value plus personal meanings loaded
// separately. The opening summary includes these even when Practice hides them.
export const allSavedFields = `
  phrases.id AS phrase_id, phrases.text, phrases.translation, phrases.context,
  phrases.source_type, phrases.owner_id, progress.status,
  progress.created_at AS added_at, progress.updated_at`;

export type VocabularyEntryRow = {
  phrase_id: string;
  text: string;
  translation: string;
  context: string;
  source_type: "preset" | "custom";
  owner_id: string | null;
  status: VocabularyStatus;
  added_at: string;
  updated_at: string;
};
