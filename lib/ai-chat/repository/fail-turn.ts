import { serializeAiChatTerminalTelemetry } from "../terminal-telemetry.ts";
import type { RepositoryContext } from "./context.ts";
import { requireTurn } from "./find-turn.ts";
import type { AiChatTurn } from "./models.ts";
import { acceptsProviderResult, providerResultStatements } from "./provider-result.ts";
import { commitTerminalWrite, failedReply } from "./terminal-write.ts";

export async function failTurn(
  { db, now }: RepositoryContext,
  userId: string,
  chatId: string,
  clientMessageId: string,
  errorCode: string,
  attemptId: string,
  terminal?: unknown,
) {
  const existing = await requireTurn(db, userId, chatId, clientMessageId);
  const timestamp = now();
  const reply = failedReply(errorCode, serializeAiChatTerminalTelemetry(terminal));
  if (!acceptsProviderResult(existing, attemptId, timestamp)) {
    return { state: "existing", ...existing } satisfies AiChatTurn;
  }
  const transition = { userId, chatId, clientMessageId, attemptId, timestamp, existing };
  return commitTerminalWrite(db, transition, reply, "failure", () =>
    providerResultStatements(db, transition, reply));
}
