import { languageFilter } from "../../learning-context.ts";
import type { VocabularyMutationReceiptGuard } from "./contracts.ts";
import { type MeaningChange, ACTIVE_STATUS_SQL, type Planner } from "./input.ts";

export async function planLegacyMeaning(
  { db, createId }: Planner, scopedLegacyPhraseId: string, input: MeaningChange,
) {
  const {
    userId, phraseId, expectedContext, expectedTranslation,
    translation, normalizedTranslation, timestamp, context,
  } = input;
  const nextContext = context === undefined ? expectedContext : context;
  const existingMeaning = await db.prepare(`
    SELECT id
    FROM phrase_meanings
    WHERE user_id = ? AND phrase_id = ? AND normalized_translation = ?
    LIMIT 1
  `).bind(
    userId,
    phraseId,
    normalizedTranslation,
  ).first<{ id: string }>();
  const personalMeaningId = existingMeaning?.id || createId("meaning");
  const statements = [
    db.prepare(`
      INSERT INTO phrase_meanings (
        id, user_id, phrase_id, translation, normalized_translation, context,
        created_at, updated_at
      )
      SELECT ?, ?, phrases.id, ?, ?, ?, ?, ?
      FROM phrases
      JOIN phrase_progress AS progress
        ON progress.phrase_id = phrases.id AND progress.user_id = ?
      WHERE phrases.id = ?
        AND phrases.id = ?
        AND ${languageFilter("phrases")} AND phrases.source_type = 'custom'
        AND phrases.owner_id = ?
        AND phrases.translation = ?
        AND phrases.context = ?
        AND progress.status IN (${ACTIVE_STATUS_SQL})
      ON CONFLICT(user_id, phrase_id, normalized_translation) DO UPDATE SET
        translation = excluded.translation,
        context = excluded.context,
        updated_at = CASE
          WHEN phrase_meanings.translation <> excluded.translation
            OR phrase_meanings.context <> excluded.context
            THEN excluded.updated_at
          ELSE phrase_meanings.updated_at
        END
    `).bind(
      personalMeaningId,
      userId,
      translation,
      normalizedTranslation,
      nextContext,
      timestamp,
      timestamp,
      userId,
      phraseId,
      scopedLegacyPhraseId,
      userId,
      expectedTranslation,
      expectedContext,
    ),
    db.prepare(`
      UPDATE phrases
      SET translation = '', context = '', updated_at = ?
      WHERE id = ?
        AND id = ?
        AND ${languageFilter("phrases")} AND source_type = 'custom'
        AND owner_id = ?
        AND translation = ?
        AND context = ?
        AND EXISTS (
          SELECT 1
          FROM phrase_progress AS progress
          WHERE progress.phrase_id = phrases.id
            AND progress.user_id = ?
            AND progress.status IN (${ACTIVE_STATUS_SQL})
        )
        AND EXISTS (
          SELECT 1
          FROM phrase_meanings AS meanings
          WHERE meanings.id = ?
            AND meanings.user_id = ?
            AND meanings.phrase_id = phrases.id
            AND meanings.translation = ?
            AND meanings.normalized_translation = ?
            AND meanings.context = ?
        )
    `).bind(
      timestamp,
      phraseId,
      scopedLegacyPhraseId,
      userId,
      expectedTranslation,
      expectedContext,
      userId,
      personalMeaningId,
      userId,
      translation,
      normalizedTranslation,
      nextContext,
    ),
  ];
  const receiptGuard: VocabularyMutationReceiptGuard = {
    sql: `changes() = 1 AND EXISTS (
      SELECT 1
      FROM phrases
      JOIN phrase_progress AS progress
        ON progress.phrase_id = phrases.id
      JOIN phrase_meanings AS meanings
        ON meanings.phrase_id = phrases.id
      WHERE phrases.id = ?
        AND ${languageFilter("phrases")} AND phrases.source_type = 'custom'
        AND phrases.owner_id = ?
        AND phrases.translation = ''
        AND phrases.context = ''
        AND progress.user_id = ?
        AND progress.status IN (${ACTIVE_STATUS_SQL})
        AND meanings.id = ?
        AND meanings.user_id = ?
        AND meanings.translation = ?
        AND meanings.normalized_translation = ?
        AND meanings.context = ?
    )`,
    bindings: [
      phraseId,
      userId,
      userId,
      personalMeaningId,
      userId,
      translation,
      normalizedTranslation,
      nextContext,
    ],
  };
  const conflictGuard: VocabularyMutationReceiptGuard = {
    sql: `EXISTS (
      SELECT 1
      FROM phrases
      JOIN phrase_progress AS progress
        ON progress.phrase_id = phrases.id
      WHERE phrases.id = ?
        AND phrases.id = ?
        AND ${languageFilter("phrases")} AND phrases.source_type = 'custom'
        AND phrases.owner_id = ?
        AND phrases.translation = ?
        AND phrases.context = ?
        AND progress.user_id = ?
        AND progress.status IN (${ACTIVE_STATUS_SQL})
        AND NOT EXISTS (
          SELECT 1
          FROM phrase_meanings AS duplicate
          WHERE duplicate.user_id = ?
            AND duplicate.phrase_id = phrases.id
            AND duplicate.normalized_translation = ?
            AND duplicate.id <> ?
        )
    )`,
    bindings: [
      phraseId,
      scopedLegacyPhraseId,
      userId,
      expectedTranslation,
      expectedContext,
      userId,
      userId,
      normalizedTranslation,
      personalMeaningId,
    ],
  };
  return { entityId: personalMeaningId, statements, receiptGuard, conflictGuard };
}
