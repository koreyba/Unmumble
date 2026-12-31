import { isVocabularyStateDestination, vocabularyStatusForCategory, VOCABULARY_LIMITS } from "../contracts.ts";
import {
  VOCABULARY_BULK_ENTRY_LIMIT, VOCABULARY_MUTATION_OPERATIONS,
  type ChangeVocabularyStateMutationEntry, type ChangeVocabularyStateMutationInput,
  type ChangeVocabularyStateMutationResult, type ChangeVocabularyStatePlan, type VocabularyMutationReceiptGuard,
} from "./contracts.ts";
import { ACTIVE_STATUSES, ACTIVE_STATUS_SQL, assertUserId, cleanSingleLine, invalid, type Planner } from "./input.ts";
import { planRemoval } from "./remove.ts";

export function changeState({ db, now }: Pick<Planner, "db" | "now">) {
  return async function planChangeState(
    userId: string,
    input: ChangeVocabularyStateMutationInput,
  ): Promise<ChangeVocabularyStatePlan> {
    assertUserId(userId);
    if (
      !input
      || !Array.isArray(input.entries)
      || input.entries.length < 1
      || input.entries.length > VOCABULARY_BULK_ENTRY_LIMIT
      || !isVocabularyStateDestination(input.destination)
    ) {
      invalid("Vocabulary state change is invalid.");
    }
    const entries: ChangeVocabularyStateMutationEntry[] = [];
    const phraseIds = new Set<string>();
    for (const entry of input.entries) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        invalid("Vocabulary state entry is invalid.");
      }
      const phraseId = cleanSingleLine(entry.phraseId, 120, "Phrase identity");
      const text = cleanSingleLine(
        entry.text,
        VOCABULARY_LIMITS.entryTextCharacters,
        "Vocabulary text",
      );
      if (
        (entry.sourceType !== "preset" && entry.sourceType !== "custom")
        || !ACTIVE_STATUSES.has(entry.expectedStoredStatus)
        || phraseIds.has(phraseId)
      ) {
        invalid("Vocabulary state entry is invalid.");
      }
      phraseIds.add(phraseId);
      entries.push({
        phraseId,
        text,
        sourceType: entry.sourceType,
        expectedStoredStatus: entry.expectedStoredStatus,
      });
    }

    const destination = input.destination;
    const timestamp = now();
    const expectedValuesSql = entries.map(() => "(?, ?, ?, ?)").join(", ");
    const expectedBindings = entries.flatMap(entry => [
      entry.phraseId,
      entry.text,
      entry.sourceType,
      entry.expectedStoredStatus,
    ]);
    const expectedCte = `expected (
      phrase_id, text, source_type, expected_status
    ) AS (VALUES ${expectedValuesSql})`;
    const activeSnapshotGuard: VocabularyMutationReceiptGuard = {
      sql: `NOT EXISTS (
        WITH ${expectedCte}
        SELECT 1
        FROM expected
        WHERE NOT EXISTS (
          SELECT 1
          FROM phrase_progress AS progress
          JOIN phrases ON phrases.id = progress.phrase_id
          WHERE progress.user_id = ?
            AND progress.phrase_id = expected.phrase_id
            AND progress.status = expected.expected_status
            AND progress.status IN (${ACTIVE_STATUS_SQL})
            AND phrases.text = expected.text
            AND phrases.source_type = expected.source_type
            AND (phrases.source_type = 'preset' OR phrases.owner_id = ?)
        )
      )`,
      bindings: [...expectedBindings, userId, userId],
    };
    const canonicalResult: ChangeVocabularyStateMutationResult = {
      ok: true,
      updated: true,
      entries: entries.map(({ phraseId, text }) => ({
        phraseId,
        text,
        state: destination,
      })),
    };

    const common = {
      operation: VOCABULARY_MUTATION_OPERATIONS.changeState,
      targetKey: "entries",
      canonicalArgs: { entries, destination },
      canonicalResult,
      entityType: "phrase",
      entityId: null,
    } as const;

    if (destination === "removed") {
      const removal = planRemoval(db, userId, entries, timestamp, expectedCte, expectedBindings);
      return { ...common, ...removal, conflictGuard: activeSnapshotGuard };
    }
    const storedStatus = vocabularyStatusForCategory(destination);
    const statements = [
      db.prepare(`
        WITH ${expectedCte}
        UPDATE phrase_progress
        SET
          status = ?,
          updated_at = CASE WHEN status <> ? THEN ? ELSE updated_at END
        WHERE user_id = ?
          AND EXISTS (
            SELECT 1
            FROM expected
            JOIN phrases ON phrases.id = expected.phrase_id
            WHERE expected.phrase_id = phrase_progress.phrase_id
              AND expected.expected_status = phrase_progress.status
              AND expected.text = phrases.text
              AND expected.source_type = phrases.source_type
              AND (phrases.source_type = 'preset' OR phrases.owner_id = ?)
          )
      `).bind(
        ...expectedBindings,
        storedStatus,
        storedStatus,
        timestamp,
        userId,
        userId,
      ),
    ];
    const receiptGuard: VocabularyMutationReceiptGuard = {
      sql: `changes() = ? AND NOT EXISTS (
        WITH ${expectedCte}
        SELECT 1
        FROM expected
        WHERE NOT EXISTS (
          SELECT 1
          FROM phrase_progress AS progress
          JOIN phrases ON phrases.id = progress.phrase_id
          WHERE progress.user_id = ?
            AND progress.phrase_id = expected.phrase_id
            AND progress.status = ?
            AND phrases.text = expected.text
            AND phrases.source_type = expected.source_type
            AND (phrases.source_type = 'preset' OR phrases.owner_id = ?)
        )
      )`,
      bindings: [entries.length, ...expectedBindings, userId, storedStatus, userId],
    };
    return { ...common, statements, receiptGuard, conflictGuard: activeSnapshotGuard };
  };
}
