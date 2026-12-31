import { parseAiChatTerminalTelemetry } from "../terminal-telemetry.ts";
import { findTurn, type StoredTurn } from "./find-turn.ts";
import { repositoryError } from "./errors.ts";
import type { AiChatTurn } from "./models.ts";

export type TurnTransition = {
  userId: string;
  chatId: string;
  clientMessageId: string;
  attemptId: string;
  timestamp: string;
  existing: StoredTurn;
};

export type TerminalReply = {
  status: "complete";
  content: string;
  provider: string;
  model: string;
  usage: unknown;
  errorCode: null;
  terminalJson: string | null;
} | ReturnType<typeof failedReply>;

export function failedReply(errorCode: string, terminalJson: string | null) {
  return {
    status: "failed" as const, content: "", provider: null, model: null, usage: null,
    errorCode, terminalJson,
  };
}

function matchesOutcome(turn: StoredTurn, attemptId: string, reply: TerminalReply) {
  return turn.assistant.status === reply.status
    && turn.attempt?.id === attemptId
    && turn.attempt.status === reply.status
    && (reply.status === "complete" || (
      turn.assistant.errorCode === reply.errorCode && turn.attempt.errorCode === reply.errorCode
    ));
}

// All three commands write the assistant and attempt first. A failed batch may have
// committed, while a zero-row write means another transition won the race.
export async function commitTerminalWrite(
  db: D1Database,
  transition: TurnTransition,
  reply: TerminalReply,
  operation: "completion" | "failure" | "cancellation",
  statements: () => D1PreparedStatement[],
) {
  const { userId, chatId, clientMessageId, attemptId, timestamp, existing } = transition;
  let results: D1Result<unknown>[];
  try {
    results = await db.batch(statements());
  } catch (error) {
    const recovered = await findTurn(db, userId, chatId, clientMessageId);
    if (!recovered || !matchesOutcome(recovered, attemptId, reply)) throw error;
    return { state: "existing", ...recovered } satisfies AiChatTurn;
  }
  if (Number(results[0]?.meta.changes || 0) !== 1 || Number(results[1]?.meta.changes || 0) !== 1) {
    const raced = await findTurn(db, userId, chatId, clientMessageId);
    if (!raced) repositoryError("conflict", `Turn ${operation} could not be persisted.`);
    return { state: "existing", ...raced } satisfies AiChatTurn;
  }

  const { terminalJson, ...message } = reply;
  return {
    state: "existing",
    user: existing.user,
    assistant: {
      ...existing.assistant,
      ...message,
      terminal: parseAiChatTerminalTelemetry(terminalJson),
      updatedAt: timestamp,
    },
    attempt: existing.attempt
      ? {
          ...existing.attempt,
          status: reply.status,
          errorCode: reply.status === "failed" ? reply.errorCode : existing.attempt.errorCode,
          terminal: parseAiChatTerminalTelemetry(terminalJson),
          updatedAt: timestamp,
        }
      : null,
  } satisfies AiChatTurn;
}
