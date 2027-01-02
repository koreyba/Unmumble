import { visiblePhraseSql, vocabularyKey } from "./visibility.ts";
import {
  normalizeVocabularyMeaning, VOCABULARY_LIMITS, type VocabularyEntry, type VocabularyMeaning, type VocabularyStatus,
} from "./contracts.ts";
import type { VocabularyEntryRow } from "./card-projection.ts";
import { createVocabularyMutationPlanner } from "./mutations.ts";
import { cleanContext, cleanSingleLine, fail } from "./repository-validation.ts";
import { getEntry, getEntryForMeaning } from "./saved-entries.ts";
import { mapMeaning, visiblePhrase, type MeaningRow } from "./saved-meanings.ts";

export type RepositoryOptions = {
  createId?: (kind: "meaning" | "phrase") => string;
  now?: () => string;
};

type VisibleVocabularyRow = Omit<VocabularyEntryRow, "status" | "added_at"> & {
  status: VocabularyStatus | "pick";
  added_at: string | null;
};

function defaultCreateId(kind: "meaning" | "phrase") {
  return `${kind}-${crypto.randomUUID()}`;
}

export function createVocabularyCommands(
  db: D1Database,
  options: RepositoryOptions = {},
) {
  const createId = options.createId || defaultCreateId;
  const now = options.now || (() => new Date().toISOString());

  async function addMeaning(
    userId: string,
    input: { phraseId: string; translation: string; context?: string },
  ): Promise<VocabularyMeaning> {
    if (!await visiblePhrase(db, userId, input.phraseId)) {
      fail("not_found", "Phrase not found.");
    }
    const translation = cleanSingleLine(input.translation);
    const normalizedTranslation = normalizeVocabularyMeaning(translation);
    if (
      !normalizedTranslation
      || [...translation].length > VOCABULARY_LIMITS.meaningCharacters
    ) {
      fail("invalid_target", "Meaning is invalid.");
    }
    const contextSupplied = input.context !== undefined;
    const context = contextSupplied ? cleanContext(input.context || "") : "";
    if ([...context].length > VOCABULARY_LIMITS.contextCharacters) {
      fail("invalid_target", "Meaning context is too long.");
    }
    const timestamp = now();
    await db.prepare(`
      INSERT INTO phrase_meanings (
        id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, phrase_id, normalized_translation) DO UPDATE SET
        translation = excluded.translation,
        context = CASE
          WHEN ? = 1 THEN excluded.context
          ELSE phrase_meanings.context
        END,
        updated_at = excluded.updated_at
    `).bind(
      createId("meaning"),
      userId,
      input.phraseId,
      translation,
      normalizedTranslation,
      context,
      timestamp,
      timestamp,
      contextSupplied ? 1 : 0,
    ).run();
    const row = await db.prepare(`
      SELECT id, translation, context
      FROM phrase_meanings
      WHERE user_id = ? AND phrase_id = ? AND normalized_translation = ?
      LIMIT 1
    `).bind(userId, input.phraseId, normalizedTranslation).first<MeaningRow>();
    if (!row) fail("conflict", "Meaning could not be persisted.");
    return mapMeaning(row);
  }

  async function findVisibleByText(userId: string, text: string) {
    return db.prepare(`
      SELECT
        phrases.id AS phrase_id,
        phrases.text,
        phrases.translation,
        phrases.context,
        phrases.source_type,
        phrases.owner_id,
        COALESCE(progress.status, 'pick') AS status,
        progress.created_at AS added_at,
        COALESCE(progress.updated_at, phrases.updated_at) AS updated_at
      FROM phrases
      LEFT JOIN phrase_progress AS progress
        ON progress.phrase_id = phrases.id AND progress.user_id = ?
      WHERE phrases.text_key = ?
        AND ${visiblePhraseSql("phrases")}
      ORDER BY CASE WHEN phrases.owner_id = ? THEN 0 ELSE 1 END, phrases.id
      LIMIT 1
    `).bind(userId, vocabularyKey(text), userId, userId).first<VisibleVocabularyRow>();
  }

  async function addEntry(
    userId: string,
    input: { text: string; translation?: string; context?: string },
  ): Promise<{ entry: VocabularyEntry; created: boolean }> {
    const text = cleanSingleLine(input.text);
    const translation = cleanSingleLine(input.translation || "");
    const context = input.context === undefined ? undefined : cleanContext(input.context);
    if (!text || [...text].length > VOCABULARY_LIMITS.entryTextCharacters) {
      fail("invalid_target", "Vocabulary text is invalid.");
    }
    if ([...translation].length > VOCABULARY_LIMITS.meaningCharacters) {
      fail("invalid_target", "Vocabulary translation is too long.");
    }
    if (context !== undefined && [...context].length > VOCABULARY_LIMITS.contextCharacters) {
      fail("invalid_target", "Vocabulary context is too long.");
    }

    const plan = await createVocabularyMutationPlanner(db, { createId, now }).planAddEntry(
      userId,
      {
        text,
        ...(translation ? { translation } : {}),
        ...(context === undefined ? {} : { context }),
      },
    );
    await db.batch(plan.statements);
    const persisted = await findVisibleByText(userId, text);
    if (!persisted) fail("conflict", "Vocabulary entry could not be persisted.");
    const entry = await getEntry(db, userId, persisted.phrase_id);
    if (!entry) fail("conflict", "Vocabulary entry could not be persisted.");
    return {
      entry,
      created: persisted.phrase_id === plan.candidateEntityId,
    };
  }

  async function updateMeaning(
    userId: string,
    input: {
      meaningId: string;
      phraseId: string;
      expectedTranslation: string;
      expectedContext: string;
      translation: string;
      context?: string;
    },
  ): Promise<VocabularyMeaning> {
    const meaningId = cleanSingleLine(input.meaningId);
    const phraseId = cleanSingleLine(input.phraseId);
    const expectedTranslation = cleanSingleLine(input.expectedTranslation);
    const expectedContext = cleanContext(input.expectedContext);
    const translation = cleanSingleLine(input.translation);
    const normalizedTranslation = normalizeVocabularyMeaning(translation);
    const suppliedContext = input.context === undefined ? undefined : cleanContext(input.context);
    if (
      !meaningId
      || !phraseId
      || !expectedTranslation
      || !normalizedTranslation
      || [...meaningId].length > 120
      || [...phraseId].length > 120
      || [...expectedTranslation].length > VOCABULARY_LIMITS.meaningCharacters
      || [...expectedContext].length > VOCABULARY_LIMITS.contextCharacters
      || [...translation].length > VOCABULARY_LIMITS.meaningCharacters
      || (suppliedContext !== undefined
        && [...suppliedContext].length > VOCABULARY_LIMITS.contextCharacters)
    ) {
      fail("invalid_target", "Meaning update is invalid.");
    }
    const current = await getEntryForMeaning(db, userId, meaningId);
    if (!current) fail("not_found", "Meaning not found.");
    if (
      current.phraseId !== phraseId
      || current.selectedMeaning.translation !== expectedTranslation
      || current.selectedMeaning.context !== expectedContext
    ) {
      fail("conflict", "Meaning changed before it could be updated.");
    }
    const context = suppliedContext === undefined ? expectedContext : suppliedContext;
    const timestamp = now();
    const result = await db.prepare(`
      UPDATE phrase_meanings
      SET translation = ?, normalized_translation = ?, context = ?, updated_at = ?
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
            AND ${visiblePhraseSql("phrases")}
            AND progress.user_id = ?
            AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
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
      context,
      timestamp,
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
    ).run();
    if (Number(result.meta?.changes || 0) !== 1) {
      fail("conflict", "Meaning changed before it could be updated.");
    }
    const updated = await db.prepare(`
      SELECT id, translation, context
      FROM phrase_meanings
      WHERE id = ? AND user_id = ?
      LIMIT 1
    `).bind(meaningId, userId).first<MeaningRow>();
    if (!updated) fail("conflict", "Meaning could not be updated.");
    return mapMeaning(updated);
  }

  return { addEntry, addMeaning, updateMeaning };
}
