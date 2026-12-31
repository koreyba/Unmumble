import type { VocabularyMutationReceiptGuard } from "./contracts.ts";
import { type MeaningChange, ACTIVE_STATUS_SQL } from "./input.ts";

export function planPersonalMeaning(db: D1Database, input: MeaningChange) {
  const {
    userId, phraseId, meaningId, expectedContext, expectedTranslation,
    translation, normalizedTranslation, timestamp, context,
  } = input;
  const contextSupplied = context === undefined ? 0 : 1;
  const statements = [db.prepare(`
    UPDATE phrase_meanings
    SET
      updated_at = CASE
        WHEN translation <> ?
          OR normalized_translation <> ?
          OR (? = 1 AND context <> ?)
          THEN ?
        ELSE updated_at
      END,
      translation = ?,
      normalized_translation = ?,
      context = CASE WHEN ? = 1 THEN ? ELSE context END
    WHERE id = ?
      AND user_id = ?
      AND phrase_id = ?
      AND translation = ?
      AND context = ?
      AND EXISTS (
        SELECT 1
        FROM phrases
        JOIN phrase_progress AS progress
          ON progress.phrase_id = phrases.id
        WHERE phrases.id = phrase_meanings.phrase_id
          AND (phrases.source_type = 'preset' OR phrases.owner_id = ?)
          AND progress.user_id = ?
          AND progress.status IN (${ACTIVE_STATUS_SQL})
      )
      AND NOT EXISTS (
        SELECT 1
        FROM phrase_meanings AS duplicate
        WHERE duplicate.user_id = ?
          AND duplicate.phrase_id = phrase_meanings.phrase_id
          AND duplicate.normalized_translation = ?
          AND duplicate.id <> ?
      )
  `).bind(
    translation,
    normalizedTranslation,
    contextSupplied,
    context || "",
    timestamp,
    translation,
    normalizedTranslation,
    contextSupplied,
    context || "",
    meaningId,
    userId,
    phraseId,
    expectedTranslation,
    expectedContext,
    userId,
    userId,
    userId,
    normalizedTranslation,
    meaningId,
  )];
  const receiptGuard: VocabularyMutationReceiptGuard = {
    sql: `changes() = 1 AND EXISTS (
      SELECT 1
      FROM phrase_meanings AS meanings
      JOIN phrases ON phrases.id = meanings.phrase_id
      JOIN phrase_progress AS progress
        ON progress.phrase_id = phrases.id AND progress.user_id = meanings.user_id
      WHERE meanings.id = ?
        AND meanings.user_id = ?
        AND meanings.phrase_id = ?
        AND meanings.translation = ?
        AND meanings.normalized_translation = ?
        AND (phrases.source_type = 'preset' OR phrases.owner_id = ?)
        AND progress.user_id = ?
        AND progress.status IN (${ACTIVE_STATUS_SQL})
        AND (? = 0 OR meanings.context = ?)
    )`,
    bindings: [
      meaningId,
      userId,
      phraseId,
      translation,
      normalizedTranslation,
      userId,
      userId,
      contextSupplied,
      context || "",
    ],
  };
  const conflictGuard: VocabularyMutationReceiptGuard = {
    sql: `EXISTS (
      SELECT 1
      FROM phrase_meanings AS meanings
      JOIN phrases ON phrases.id = meanings.phrase_id
      JOIN phrase_progress AS progress
        ON progress.phrase_id = phrases.id AND progress.user_id = meanings.user_id
      WHERE meanings.id = ?
        AND meanings.user_id = ?
        AND meanings.phrase_id = ?
        AND meanings.translation = ?
        AND meanings.context = ?
        AND (phrases.source_type = 'preset' OR phrases.owner_id = ?)
        AND progress.user_id = ?
        AND progress.status IN (${ACTIVE_STATUS_SQL})
        AND NOT EXISTS (
          SELECT 1
          FROM phrase_meanings AS duplicate
          WHERE duplicate.user_id = ?
            AND duplicate.phrase_id = meanings.phrase_id
            AND duplicate.normalized_translation = ?
            AND duplicate.id <> ?
        )
    )`,
    bindings: [
      meaningId,
      userId,
      phraseId,
      expectedTranslation,
      expectedContext,
      userId,
      userId,
      userId,
      normalizedTranslation,
      meaningId,
    ],
  };
  return { entityId: meaningId, statements, receiptGuard, conflictGuard };
}
