import {
  normalizeVocabularyMeaning,
  normalizeVocabularyTarget,
  isVocabularyStateDestination,
  readScopedLegacyMeaningId,
  vocabularyStatusForCategory,
  VOCABULARY_LIMITS,
  type VocabularyStatus,
  type VocabularyStateDestination,
} from "./contracts.ts";
export const VOCABULARY_MUTATION_OPERATIONS = Object.freeze({
  addEntry: "vocabulary.add-entry/v1",
  changeState: "vocabulary.change-state/v1",
  updateMeaning: "vocabulary.update-meaning/v1",
} as const);

export const VOCABULARY_BULK_ENTRY_LIMIT = 10;

export type VocabularyMutationReceiptGuard = {
  sql: string;
  bindings: unknown[];
};

export type VocabularyMutationPlan<
  Operation extends string,
  Args extends object,
  Result extends object,
> = {
  operation: Operation;
  targetKey: string;
  canonicalArgs: Args;
  canonicalResult: Result;
  entityType: "phrase" | "meaning";
  entityId: string | null;
  candidateEntityId?: string;
  statements: D1PreparedStatement[];
  receiptGuard: VocabularyMutationReceiptGuard;
  conflictGuard?: VocabularyMutationReceiptGuard;
};

export type AddVocabularyEntryMutationArgs = {
  text: string;
  translation?: string;
  context?: string;
};

export type UpdateVocabularyMeaningMutationArgs = {
  meaningId: string;
  phraseId: string;
  expectedTranslation: string;
  expectedContext: string;
  translation: string;
  context?: string;
};

export type ChangeVocabularyStateMutationEntry = {
  phraseId: string;
  text: string;
  sourceType: "preset" | "custom";
  expectedStoredStatus: VocabularyStatus;
};

export type ChangeVocabularyStateMutationInput = {
  entries: ChangeVocabularyStateMutationEntry[];
  destination: VocabularyStateDestination;
};

export type ChangeVocabularyStateMutationArgs = ChangeVocabularyStateMutationInput;

export type AddVocabularyEntryMutationResult = {
  ok: true;
  saved: true;
  text: string;
};

export type UpdateVocabularyMeaningMutationResult = {
  ok: true;
  updated: true;
  meaningId: string;
  translation: string;
};

export type ChangeVocabularyStateMutationResult = {
  ok: true;
  updated: true;
  entries: Array<{
    phraseId: string;
    text: string;
    state: VocabularyStateDestination;
  }>;
};

export type VocabularyMutationPlanReason =
  | "invalid_input"
  | "missing_target"
  | "ambiguous_meaning"
  | "conflicting_changes"
  | "change_limit_exceeded"
  | "unsupported_change";

export class VocabularyMutationPlanError extends Error {
  readonly code = "invalid_input";
  readonly reason: VocabularyMutationPlanReason;

  constructor(message: string, reason: VocabularyMutationPlanReason = "invalid_input") {
    super(message);
    this.name = "VocabularyMutationPlanError";
    this.reason = reason;
  }
}

type PlannerOptions = {
  createId?: (kind: "meaning" | "phrase") => string;
  now?: () => string;
};

type VisiblePhraseRow = {
  id: string;
  translation: string;
  context: string;
  source_type: "preset" | "custom";
  owner_id: string | null;
};

const ACTIVE_STATUS_SQL = "'to_learn', 'learning_now', 'learnt', 'learned'";
const ACTIVE_STATUSES = new Set<VocabularyStatus>([
  "to_learn",
  "learning_now",
  "learnt",
  "learned",
]);

function defaultCreateId(kind: "meaning" | "phrase") {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const random = btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
  return `${kind === "phrase" ? "p" : "m"}-${random}`;
}

function invalid(
  message: string,
  reason: VocabularyMutationPlanReason = "invalid_input",
): never {
  throw new VocabularyMutationPlanError(message, reason);
}

function assertUserId(userId: string) {
  if (typeof userId !== "string" || !userId.trim()) {
    invalid("User identity is invalid.");
  }
}

function cleanSingleLine(value: unknown, maximum: number, label: string) {
  if (typeof value !== "string") invalid(`${label} is invalid.`);
  const cleaned = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (!cleaned || [...cleaned].length > maximum) {
    invalid(`${label} is invalid.`);
  }
  return cleaned;
}

function cleanOptionalSingleLine(value: unknown, maximum: number, label: string) {
  if (value === undefined || value === null || value === "") return undefined;
  return cleanSingleLine(value, maximum, label);
}

function cleanOptionalContext(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== "string") invalid("Vocabulary context is invalid.");
  const cleaned = value.normalize("NFC").trim().replace(/\r\n?/gu, "\n");
  if ([...cleaned].length > VOCABULARY_LIMITS.contextCharacters) {
    invalid("Vocabulary context is invalid.");
  }
  return cleaned;
}

function withOptionalContext<Required extends object>(
  required: Required,
  context: string | undefined,
) {
  return {
    ...required,
    ...(context === undefined ? {} : { context }),
  };
}

export function createVocabularyMutationPlanner(
  db: D1Database,
  options: PlannerOptions = {},
) {
  const createId = options.createId || defaultCreateId;
  const now = options.now || (() => new Date().toISOString());
  async function findVisibleByText(userId: string, text: string) {
    return db.prepare(`
      SELECT id, translation, context, source_type, owner_id
      FROM phrases
      WHERE text = ? COLLATE NOCASE
        AND (source_type = 'preset' OR owner_id = ?)
      ORDER BY CASE WHEN owner_id = ? THEN 0 ELSE 1 END, id
      LIMIT 1
    `).bind(text, userId, userId).first<VisiblePhraseRow>();
  }

  async function planAddEntry(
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
    const normalizedText = normalizeVocabularyTarget(text);
    const normalizedTranslation = normalizeVocabularyMeaning(translation);
    const timestamp = now();
    const existing = await findVisibleByText(userId, text);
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
        owner_id, status, created_at, updated_at
      )
      SELECT ?, ?, ?, '', '', ?, 'custom', NULL, ?, 'pick', ?, ?
      WHERE NOT EXISTS (
        SELECT 1
        FROM phrases
        WHERE text = ? COLLATE NOCASE
          AND (source_type = 'preset' OR owner_id = ?)
      )
    `).bind(
      candidatePhraseId,
      text,
      text,
      translation ? "" : context || "",
      userId,
      timestamp,
      timestamp,
      text,
      userId,
    ));

    statements.push(db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      SELECT ?, phrases.id, 'to_learn', ?, ?
      FROM phrases
      WHERE phrases.text = ? COLLATE NOCASE
        AND (phrases.source_type = 'preset' OR phrases.owner_id = ?)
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
    `).bind(userId, timestamp, timestamp, text, userId, userId));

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
        WHERE phrases.text = ? COLLATE NOCASE
          AND (phrases.source_type = 'preset' OR phrases.owner_id = ?)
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
        text,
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
          WHERE candidate.text = ? COLLATE NOCASE
            AND (candidate.source_type = 'preset' OR candidate.owner_id = ?)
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
        text,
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
  }

  async function planUpdateMeaning(
    userId: string,
    input: UpdateVocabularyMeaningMutationArgs,
  ): Promise<VocabularyMutationPlan<
    typeof VOCABULARY_MUTATION_OPERATIONS.updateMeaning,
    UpdateVocabularyMeaningMutationArgs,
    UpdateVocabularyMeaningMutationResult
  >> {
    assertUserId(userId);
    const meaningId = cleanSingleLine(input.meaningId, 140, "Meaning identity");
    const phraseId = cleanSingleLine(input.phraseId, 120, "Phrase identity");
    const expectedTranslation = cleanSingleLine(
      input.expectedTranslation,
      VOCABULARY_LIMITS.meaningCharacters,
      "Expected vocabulary translation",
    );
    if (typeof input.expectedContext !== "string") {
      invalid("Expected vocabulary context is invalid.");
    }
    const expectedContext = cleanOptionalContext(input.expectedContext);
    if (expectedContext === undefined) {
      invalid("Expected vocabulary context is invalid.");
    }
    const translation = cleanSingleLine(
      input.translation,
      VOCABULARY_LIMITS.meaningCharacters,
      "Vocabulary translation",
    );
    const context = cleanOptionalContext(input.context);
    const normalizedTranslation = normalizeVocabularyMeaning(translation);
    const timestamp = now();
    const contextSupplied = context === undefined ? 0 : 1;

    const scopedLegacyPhraseId = readScopedLegacyMeaningId(meaningId);
    if (scopedLegacyPhraseId) {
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
            AND phrases.source_type = 'custom'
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
            AND source_type = 'custom'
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
            AND phrases.source_type = 'custom'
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
            AND phrases.source_type = 'custom'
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

      return {
        operation: VOCABULARY_MUTATION_OPERATIONS.updateMeaning,
        targetKey: meaningId,
        canonicalArgs: withOptionalContext({
          meaningId,
          phraseId,
          expectedTranslation,
          expectedContext,
          translation,
        }, context),
        canonicalResult: {
          ok: true,
          updated: true,
          meaningId: personalMeaningId,
          translation,
        },
        entityType: "meaning",
        entityId: personalMeaningId,
        statements,
        receiptGuard,
        conflictGuard,
      };
    }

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

    return {
      operation: VOCABULARY_MUTATION_OPERATIONS.updateMeaning,
      targetKey: meaningId,
      canonicalArgs: withOptionalContext({
        meaningId,
        phraseId,
        expectedTranslation,
        expectedContext,
        translation,
      }, context),
      canonicalResult: { ok: true, updated: true, meaningId, translation },
      entityType: "meaning",
      entityId: meaningId,
      statements,
      receiptGuard,
      conflictGuard,
    };
  }

  async function planChangeState(
    userId: string,
    input: ChangeVocabularyStateMutationInput,
  ): Promise<VocabularyMutationPlan<
    typeof VOCABULARY_MUTATION_OPERATIONS.changeState,
    ChangeVocabularyStateMutationArgs,
    ChangeVocabularyStateMutationResult
  >> {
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
    const expectedValuesSql = entries.map(() => "(?, ?, ?, ?, ?)").join(", ");
    const expectedBindings = entries.flatMap((entry, ordinal) => [
      ordinal,
      entry.phraseId,
      entry.text,
      entry.sourceType,
      entry.expectedStoredStatus,
    ]);
    const expectedCte = `expected (
      ordinal, phrase_id, text, source_type, expected_status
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

    if (destination !== "removed") {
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
        db.prepare(`
          UPDATE users SET id = id
          WHERE id = ? AND changes() = ?
        `).bind(userId, entries.length),
      ];
      const receiptGuard: VocabularyMutationReceiptGuard = {
        sql: `changes() = 1 AND NOT EXISTS (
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
        bindings: [...expectedBindings, userId, storedStatus, userId],
      };
      return {
        operation: VOCABULARY_MUTATION_OPERATIONS.changeState,
        targetKey: "entries",
        canonicalArgs: { entries, destination },
        canonicalResult,
        entityType: "phrase",
        entityId: null,
        statements,
        receiptGuard,
        conflictGuard: activeSnapshotGuard,
      };
    }

    const presetCount = entries.filter((entry) => entry.sourceType === "preset").length;
    const customCount = entries.length - presetCount;
    const removedPostconditionSql = `NOT EXISTS (
      WITH ${expectedCte}
      SELECT 1
      FROM expected
      WHERE (
        expected.source_type = 'preset'
        AND NOT EXISTS (
          SELECT 1
          FROM phrases
          JOIN phrase_progress AS progress ON progress.phrase_id = phrases.id
          WHERE phrases.id = expected.phrase_id
            AND phrases.text = expected.text
            AND phrases.source_type = 'preset'
            AND progress.user_id = ?
            AND progress.status = 'pick'
        )
      ) OR (
        expected.source_type = 'custom'
        AND EXISTS (SELECT 1 FROM phrases WHERE phrases.id = expected.phrase_id)
      )
    )`;
    const removedPostconditionBindings = [...expectedBindings, userId];
    const statements = [
      db.prepare(`
        WITH ${expectedCte}
        UPDATE phrase_progress
        SET status = 'pick', updated_at = ?
        WHERE user_id = ?
          AND EXISTS (
            SELECT 1
            FROM expected
            JOIN phrases ON phrases.id = expected.phrase_id
            WHERE expected.source_type = 'preset'
              AND phrases.source_type = 'preset'
              AND expected.phrase_id = phrase_progress.phrase_id
              AND expected.expected_status = phrase_progress.status
              AND expected.text = phrases.text
          )
      `).bind(...expectedBindings, timestamp, userId),
      db.prepare(`
        UPDATE users SET id = id
        WHERE id = ? AND changes() = ?
      `).bind(userId, presetCount),
      db.prepare(`
        WITH ${expectedCte}
        DELETE FROM phrases
        WHERE phrases.source_type = 'custom'
          AND phrases.owner_id = ?
          AND changes() = 1
          AND EXISTS (
            SELECT 1
            FROM expected
            WHERE expected.source_type = 'custom'
              AND expected.phrase_id = phrases.id
              AND expected.text = phrases.text
              AND EXISTS (
                SELECT 1
                FROM phrase_progress AS progress
                WHERE progress.user_id = ?
                  AND progress.phrase_id = phrases.id
                  AND progress.status = expected.expected_status
                  AND progress.status IN (${ACTIVE_STATUS_SQL})
              )
          )
      `).bind(...expectedBindings, userId, userId),
      db.prepare(`
        UPDATE users SET id = id
        WHERE id = ?
          AND changes() = ?
          AND (${removedPostconditionSql})
      `).bind(
        userId,
        customCount,
        ...removedPostconditionBindings,
      ),
    ];
    return {
      operation: VOCABULARY_MUTATION_OPERATIONS.changeState,
      targetKey: "entries",
      canonicalArgs: { entries, destination },
      canonicalResult,
      entityType: "phrase",
      entityId: null,
      statements,
      receiptGuard: {
        sql: `changes() = 1 AND (${removedPostconditionSql})`,
        bindings: removedPostconditionBindings,
      },
      conflictGuard: activeSnapshotGuard,
    };
  }

  return {
    planAddEntry,
    planChangeState,
    planUpdateMeaning,
  };
}
