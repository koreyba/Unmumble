import { learningLanguage } from "../../learning-context.ts";
import { visiblePhraseSql, vocabularyKey } from "../visibility.ts";
import { normalizeVocabularyMeaning, VOCABULARY_LIMITS } from "../contracts.ts";
import {
  VOCABULARY_MUTATION_OPERATIONS, type AddVocabularyEntryMutationArgs, type AddVocabularyEntryMutationResult,
  type VocabularyMutationPlan, type VocabularyMutationReceiptGuard,
} from "./contracts.ts";
import {
  ACTIVE_STATUS_SQL, assertUserId, cleanSingleLine, cleanOptionalSingleLine, cleanOptionalContext, type Planner,
} from "./input.ts";

type VisiblePhraseRow = {
  id: string;
  translation: string;
  context: string;
  source_type: "preset" | "custom";
  owner_id: string | null;
};

export function addEntry({ db, createId, now }: Planner) {
  async function findVisibleByText(userId: string, textKey: string) {
    return db.prepare(`
      SELECT id, translation, context, source_type, owner_id
      FROM phrases
      WHERE text_key = ?
        AND ${visiblePhraseSql("phrases")}
      ORDER BY CASE WHEN owner_id = ? THEN 0 ELSE 1 END, id
      LIMIT 1
    `).bind(textKey, userId, userId).first<VisiblePhraseRow>();
  }

  return async function planAddEntry(
    userId: string,
    input: AddVocabularyEntryMutationArgs,
  ): Promise<VocabularyMutationPlan<
    typeof VOCABULARY_MUTATION_OPERATIONS.addEntry,
    AddVocabularyEntryMutationArgs,
    AddVocabularyEntryMutationResult
  >> {
    assertUserId(userId);
    const text = cleanSingleLine(
      input.text,
      VOCABULARY_LIMITS.entryTextCharacters,
      "Vocabulary text",
    );
    const translation = cleanOptionalSingleLine(
      input.translation,
      VOCABULARY_LIMITS.meaningCharacters,
      "Vocabulary translation",
    );
    const context = cleanOptionalContext(input.context);
    const normalizedText = vocabularyKey(text);
    const normalizedTranslation = normalizeVocabularyMeaning(translation);
    const timestamp = now();
    const existing = await findVisibleByText(userId, normalizedText);
    const contextSupplied = context === undefined ? 0 : 1;
    const personalContext = context === undefined
      ? existing?.source_type === "custom" && !existing.translation.trim()
        ? existing.context
        : ""
      : context;
    const statements: D1PreparedStatement[] = [];
    const candidatePhraseId = createId("phrase");

    statements.push(db.prepare(`
      INSERT OR IGNORE INTO phrases (
        id, text, pattern, ipa, translation, context, source_type, catalog_order,
        owner_id, status, created_at, updated_at, learning_language
      )
      SELECT ?, ?, ?, '', '', ?, 'custom', NULL, ?, 'pick', ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1
        FROM phrases
        WHERE text_key = ?
          AND ${visiblePhraseSql("phrases")}
      )
    `).bind(
      candidatePhraseId,
      text,
      text,
      translation ? "" : context || "",
      userId,
      timestamp,
      timestamp,
      learningLanguage(),
      normalizedText,
      userId,
    ));

    statements.push(db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      SELECT ?, phrases.id, 'to_learn', ?, ?
      FROM phrases
      WHERE phrases.text_key = ?
        AND ${visiblePhraseSql("phrases")}
      ORDER BY CASE WHEN phrases.owner_id = ? THEN 0 ELSE 1 END, phrases.id
      LIMIT 1
      ON CONFLICT(user_id, phrase_id) DO UPDATE SET
        status = CASE
          WHEN phrase_progress.status = 'pick' THEN 'to_learn'
          ELSE phrase_progress.status
        END,
        created_at = CASE
          WHEN phrase_progress.status = 'pick' THEN excluded.created_at
          ELSE phrase_progress.created_at
        END,
        updated_at = CASE
          WHEN phrase_progress.status = 'pick' THEN excluded.updated_at
          ELSE phrase_progress.updated_at
        END
    `).bind(userId, timestamp, timestamp, normalizedText, userId, userId));

    if (translation) {
      statements.push(db.prepare(`
        INSERT INTO phrase_meanings (
          id, user_id, phrase_id, translation, normalized_translation, context,
          created_at, updated_at
        )
        SELECT ?, ?, phrases.id, ?, ?, ?, ?, ?
        FROM phrases
        JOIN phrase_progress AS progress
          ON progress.phrase_id = phrases.id AND progress.user_id = ?
        WHERE phrases.text_key = ?
          AND ${visiblePhraseSql("phrases")}
          AND progress.status IN (${ACTIVE_STATUS_SQL})
        ORDER BY CASE WHEN phrases.owner_id = ? THEN 0 ELSE 1 END, phrases.id
        LIMIT 1
        ON CONFLICT(user_id, phrase_id, normalized_translation) DO UPDATE SET
          updated_at = CASE
            WHEN phrase_meanings.translation <> excluded.translation
              OR (? = 1 AND phrase_meanings.context <> excluded.context)
              THEN excluded.updated_at
            ELSE phrase_meanings.updated_at
          END,
          translation = excluded.translation,
          context = CASE
            WHEN ? = 1 THEN excluded.context
            ELSE phrase_meanings.context
          END
      `).bind(
        createId("meaning"),
        userId,
        translation,
        normalizedTranslation,
        personalContext,
        timestamp,
        timestamp,
        userId,
        normalizedText,
        userId,
        userId,
        contextSupplied,
        contextSupplied,
      ));
    }

    const receiptGuard: VocabularyMutationReceiptGuard = {
      sql: `EXISTS (
        SELECT 1
        FROM phrases
        JOIN phrase_progress AS progress ON progress.phrase_id = phrases.id
        WHERE phrases.id = (
          SELECT candidate.id
          FROM phrases AS candidate
          WHERE candidate.text_key = ?
            AND ${visiblePhraseSql("candidate")}
          ORDER BY CASE WHEN candidate.owner_id = ? THEN 0 ELSE 1 END, candidate.id
          LIMIT 1
        )
          AND progress.user_id = ?
          AND progress.status IN (${ACTIVE_STATUS_SQL})
          AND (
            ? = 0
            OR EXISTS (
              SELECT 1
              FROM phrase_meanings
              WHERE ? = 1
                AND phrase_meanings.user_id = ?
                AND phrase_meanings.phrase_id = phrases.id
                AND phrase_meanings.normalized_translation = ?
                AND phrase_meanings.translation = ?
                AND (? = 0 OR phrase_meanings.context = ?)
            )
          )
      )`,
      bindings: [
        normalizedText,
        userId,
        userId,
        userId,
        translation ? 1 : 0,
        translation ? 1 : 0,
        userId,
        normalizedTranslation,
        translation || "",
        contextSupplied,
        personalContext,
      ],
    };

    return {
      operation: VOCABULARY_MUTATION_OPERATIONS.addEntry,
      targetKey: normalizedText,
      canonicalArgs: {
        text,
        ...(translation === undefined ? {} : { translation }),
        ...(context === undefined ? {} : { context }),
      },
      canonicalResult: { ok: true, saved: true, text },
      entityType: "phrase",
      entityId: null,
      candidateEntityId: candidatePhraseId,
      statements,
      receiptGuard,
    };
  };
}
