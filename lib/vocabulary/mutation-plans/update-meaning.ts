import { normalizeVocabularyMeaning, readScopedLegacyMeaningId, VOCABULARY_LIMITS } from "../contracts.ts";
import {
  VOCABULARY_MUTATION_OPERATIONS, type UpdateVocabularyMeaningMutationArgs,
  type UpdateVocabularyMeaningMutationResult, type VocabularyMutationPlan,
} from "./contracts.ts";
import { assertUserId, cleanSingleLine, cleanOptionalContext, invalid, withOptionalContext, type Planner } from "./input.ts";
import { planLegacyMeaning } from "./legacy-meaning.ts";
import { planPersonalMeaning } from "./personal-meaning.ts";

export function updateMeaning(planner: Planner) {
  return async function planUpdateMeaning(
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
    const timestamp = planner.now();
    const canonicalArgs = withOptionalContext({
      meaningId, phraseId, expectedTranslation, expectedContext, translation,
    }, context);
    const change = { ...canonicalArgs, userId, normalizedTranslation, timestamp };
    const legacy = readScopedLegacyMeaningId(meaningId);
    const writes = legacy
      ? await planLegacyMeaning(planner, legacy, change)
      : planPersonalMeaning(planner.db, change);

    return {
      operation: VOCABULARY_MUTATION_OPERATIONS.updateMeaning,
      targetKey: meaningId,
      canonicalArgs,
      canonicalResult: { ok: true, updated: true, meaningId: writes.entityId, translation },
      entityType: "meaning",
      ...writes,
    };
  };
}
