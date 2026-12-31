import { VOCABULARY_LIMITS } from "./contracts.ts";

export type VocabularyRepositoryErrorCode =
  | "not_found"
  | "conflict"
  | "invalid_target";

export class VocabularyRepositoryError extends Error {
  readonly code: VocabularyRepositoryErrorCode;

  constructor(code: VocabularyRepositoryErrorCode, message: string) {
    super(message);
    this.name = "VocabularyRepositoryError";
    this.code = code;
  }
}

export function fail(code: VocabularyRepositoryErrorCode, message: string): never {
  throw new VocabularyRepositoryError(code, message);
}

export function cleanSingleLine(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}

export function cleanContext(value: string) {
  return value.normalize("NFC").trim().replace(/\r\n?/gu, "\n");
}

export const VOCABULARY_SEARCH_MAX_QUERY_CHARACTERS = VOCABULARY_LIMITS.entryTextCharacters;

export function cleanVocabularySearchQuery(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const query = cleanSingleLine(value);
  return query && [...query].length <= VOCABULARY_SEARCH_MAX_QUERY_CHARACTERS ? query : null;
}
