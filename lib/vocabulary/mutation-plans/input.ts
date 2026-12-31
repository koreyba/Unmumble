import { VOCABULARY_LIMITS, type VocabularyStatus } from "../contracts.ts";
import { VocabularyMutationPlanError, type VocabularyMutationPlanReason, type UpdateVocabularyMeaningMutationArgs } from "./contracts.ts";

export type Planner = {
  db: D1Database;
  createId: (kind: "meaning" | "phrase") => string;
  now: () => string;
};

export const ACTIVE_STATUSES = new Set<VocabularyStatus>([
  "to_learn",
  "learning_now",
  "learnt",
  "learned",
]);
export const ACTIVE_STATUS_SQL = [...ACTIVE_STATUSES].map(status => `'${status}'`).join(", ");

export function invalid(
  message: string,
  reason: VocabularyMutationPlanReason = "invalid_input",
): never {
  throw new VocabularyMutationPlanError(message, reason);
}

export function assertUserId(userId: string) {
  if (typeof userId !== "string" || !userId.trim()) {
    invalid("User identity is invalid.");
  }
}

export function cleanSingleLine(value: unknown, maximum: number, label: string) {
  if (typeof value !== "string") invalid(`${label} is invalid.`);
  const cleaned = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (!cleaned || [...cleaned].length > maximum) {
    invalid(`${label} is invalid.`);
  }
  return cleaned;
}

export function cleanOptionalSingleLine(value: unknown, maximum: number, label: string) {
  if (value === undefined || value === null || value === "") return undefined;
  return cleanSingleLine(value, maximum, label);
}

export function cleanOptionalContext(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== "string") invalid("Vocabulary context is invalid.");
  const cleaned = value.normalize("NFC").trim().replace(/\r\n?/gu, "\n");
  if ([...cleaned].length > VOCABULARY_LIMITS.contextCharacters) {
    invalid("Vocabulary context is invalid.");
  }
  return cleaned;
}

export function withOptionalContext<Required extends object>(
  required: Required,
  context: string | undefined,
) {
  return {
    ...required,
    ...(context === undefined ? {} : { context }),
  };
}

export type MeaningChange = UpdateVocabularyMeaningMutationArgs & {
  userId: string;
  normalizedTranslation: string;
  timestamp: string;
};
