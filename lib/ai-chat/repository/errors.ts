export type AiChatRepositoryErrorCode =
  | "not_found"
  | "chat_limit_reached"
  | "conflict"
  | "turn_in_progress"
  | "invalid_target"
  | "target_limit";

export class AiChatRepositoryError extends Error {
  readonly code: AiChatRepositoryErrorCode;

  constructor(code: AiChatRepositoryErrorCode, message: string) {
    super(message);
    this.name = "AiChatRepositoryError";
    this.code = code;
  }
}

export function repositoryError(code: AiChatRepositoryErrorCode, message: string): never {
  throw new AiChatRepositoryError(code, message);
}
