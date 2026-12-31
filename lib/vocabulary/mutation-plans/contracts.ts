import type { VocabularyStatus, VocabularyStateDestination } from "../contracts.ts";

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

export type ChangeVocabularyStatePlan = VocabularyMutationPlan<
  typeof VOCABULARY_MUTATION_OPERATIONS.changeState,
  ChangeVocabularyStateMutationArgs,
  ChangeVocabularyStateMutationResult
> & { conflictGuard: VocabularyMutationReceiptGuard };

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
