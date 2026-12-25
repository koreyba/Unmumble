export const TRACE_LIMITS = {
  argsJsonCharacters: 4_096,
  resultJsonCharacters: 8_192,
  toolCallIdCharacters: 240,
  toolNameCharacters: 120,
} as const;

export type AiChatToolTraceContext = {
  userId: string;
  chatId: string;
  userMessageId: string;
  assistantMessageId: string;
  attemptId: string;
};

export type AiChatListContinuation = {
  tool: string;
  input: Record<string, unknown>;
};

/** A change that ran, or may have run, before its reply failed. */
export type AiChatEarlierWrite = {
  /** True when the learner is retrying the message that started the change. */
  currentMessage: boolean;
  tool: string;
  input: unknown;
  /** Null when the outcome is unknown. */
  result: unknown;
};

export type AiChatToolCall = {
  id: string;
  providerToolCallId: string;
  toolName: string;
  argsSha256: string;
  status: "received" | "succeeded" | "committed" | "replayed" | "rejected" | "failed";
  result: unknown;
  errorCode: string | null;
  receiptId: string | null;
};

export type ToolExecutionError = {
  ok: false;
  error:
    | "invalid_trace_context"
    | "operation_failed"
    | "result_too_large"
    | "stale_attempt"
    | "tool_call_conflict"
    | "tool_execution_in_progress";
};

type TraceRepositoryOptions = {
  createId?: (kind: "tool-call") => string;
  now?: () => string;
};

type ToolCallRow = {
  id: string;
  provider_tool_call_id: string;
  tool_name: string;
  args_sha256: string;
  status: AiChatToolCall["status"];
  result_json: string | null;
  error_code: string | null;
  receipt_id: string | null;
};

export class AiChatToolTraceError extends Error {
  readonly code: ToolExecutionError["error"];

  constructor(code: ToolExecutionError["error"], message: string) {
    super(message);
    this.name = "AiChatToolTraceError";
    this.code = code;
  }
}

function defaultCreateId(kind: "tool-call") {
  return `${kind}-${crypto.randomUUID()}`;
}

function parseJson(value: string | null) {
  if (value === null) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Trace JSON contains a non-finite number.");
    return value;
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort((left, right) => left.localeCompare(right, "en"))
        .map((key) => [key, canonicalize(record[key])]),
    );
  }
  throw new TypeError("Trace JSON contains an unsupported value.");
}

export function canonicalTraceJson(value: unknown) {
  return JSON.stringify(canonicalize(value));
}

export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function cleanIdentifier(value: string, maximum: number) {
  const cleaned = value.normalize("NFKC").trim();
  return cleaned && [...cleaned].length <= maximum ? cleaned : null;
}

function mapToolCall(row: ToolCallRow): AiChatToolCall {
  return {
    id: row.id,
    providerToolCallId: row.provider_tool_call_id,
    toolName: row.tool_name,
    argsSha256: row.args_sha256,
    status: row.status,
    result: parseJson(row.result_json),
    errorCode: row.error_code,
    receiptId: row.receipt_id,
  };
}

function boundedResult(value: unknown) {
  const json = canonicalTraceJson(value);
  if (json.length <= TRACE_LIMITS.resultJsonCharacters) return { value, json };
  const fallback: ToolExecutionError = { ok: false, error: "result_too_large" };
  return { value: fallback, json: canonicalTraceJson(fallback) };
}

function stableFailure(error: ToolExecutionError["error"]): ToolExecutionError {
  return { ok: false, error };
}

export function createAiChatToolTraceRepository(
  db: D1Database,
  options: TraceRepositoryOptions = {},
) {
  const createId = options.createId || defaultCreateId;
  const now = options.now || (() => new Date().toISOString());

  async function readCall(attemptId: string, providerToolCallId: string) {
    const row = await db.prepare(`
      SELECT
        id, provider_tool_call_id, tool_name, args_sha256, status,
        result_json, error_code, receipt_id
      FROM ai_chat_tool_calls
      WHERE assistant_attempt_id = ? AND provider_tool_call_id = ?
      LIMIT 1
    `).bind(attemptId, providerToolCallId).first<ToolCallRow>();
    return row ? mapToolCall(row) : null;
  }

  async function readCallById(
    context: AiChatToolTraceContext,
    callId: string,
  ) {
    const row = await db.prepare(`
      SELECT
        id, provider_tool_call_id, tool_name, args_sha256, status,
        result_json, error_code, receipt_id
      FROM ai_chat_tool_calls
      WHERE id = ? AND user_id = ? AND chat_id = ? AND user_message_id = ?
        AND assistant_attempt_id = ?
      LIMIT 1
    `).bind(
      callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
    ).first<ToolCallRow>();
    return row ? mapToolCall(row) : null;
  }

  async function readCreatedCallByIdentity(
    context: AiChatToolTraceContext,
    input: {
      callId: string;
      providerToolCallId: string;
      toolName: string;
      argsJson: string;
      argsSha256: string;
    },
  ) {
    const row = await db.prepare(`
      SELECT
        id, provider_tool_call_id, tool_name, args_sha256, status,
        result_json, error_code, receipt_id
      FROM ai_chat_tool_calls
      WHERE id = ? AND user_id = ? AND chat_id = ? AND user_message_id = ?
        AND assistant_attempt_id = ? AND provider_tool_call_id = ?
        AND tool_name = ? AND args_json = ? AND args_sha256 = ?
      LIMIT 1
    `).bind(
      input.callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
      input.providerToolCallId,
      input.toolName,
      input.argsJson,
      input.argsSha256,
    ).first<ToolCallRow>();
    return row ? mapToolCall(row) : null;
  }

  async function attemptIsActive(
    context: AiChatToolTraceContext,
    referenceTime: string,
  ) {
    const row = await db.prepare(`
      SELECT 1 AS active
      FROM ai_chat_assistant_attempts AS attempts
      JOIN ai_chats AS chats ON chats.id = attempts.chat_id
      JOIN ai_chat_messages AS user_messages
        ON user_messages.id = attempts.user_message_id
      JOIN ai_chat_messages AS assistant_messages
        ON assistant_messages.id = attempts.assistant_message_id
      WHERE attempts.id = ?
        AND attempts.user_id = ?
        AND attempts.chat_id = ?
        AND attempts.user_message_id = ?
        AND attempts.assistant_message_id = ?
        AND attempts.status = 'pending'
        AND attempts.lease_expires_at > ?
        AND chats.user_id = ?
        AND user_messages.chat_id = ?
        AND user_messages.role = 'user'
        AND user_messages.status = 'complete'
        AND assistant_messages.chat_id = ?
        AND assistant_messages.role = 'assistant'
        AND assistant_messages.status = 'pending'
      LIMIT 1
    `).bind(
      context.attemptId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.assistantMessageId,
      referenceTime,
      context.userId,
      context.chatId,
      context.chatId,
    ).first<{ active: number }>();
    return Number(row?.active || 0) === 1;
  }

  async function rejectStaleCall(
    context: AiChatToolTraceContext,
    callId: string,
    timestamp: string,
  ) {
    const stale = stableFailure("stale_attempt");
    await db.prepare(`
      UPDATE ai_chat_tool_calls
      SET status = 'rejected', result_json = ?, error_code = 'stale_attempt',
          completed_at = ?
      WHERE id = ? AND user_id = ? AND chat_id = ? AND user_message_id = ?
        AND assistant_attempt_id = ? AND status = 'received'
    `).bind(
      canonicalTraceJson(stale),
      timestamp,
      callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
    ).run();
    return stale;
  }

  async function beginCall(
    context: AiChatToolTraceContext,
    input: { providerToolCallId: string; toolName: string; args: unknown },
  ) {
    const providerToolCallId = cleanIdentifier(
      input.providerToolCallId,
      TRACE_LIMITS.toolCallIdCharacters,
    );
    const toolName = cleanIdentifier(input.toolName, TRACE_LIMITS.toolNameCharacters);
    if (!providerToolCallId || !toolName) {
      throw new AiChatToolTraceError("invalid_trace_context", "Tool trace metadata is invalid.");
    }
    const argsJson = canonicalTraceJson(input.args);
    if (argsJson.length > TRACE_LIMITS.argsJsonCharacters) {
      throw new AiChatToolTraceError("invalid_trace_context", "Tool arguments exceed the trace limit.");
    }
    const argsSha256 = await sha256Hex(argsJson);
    const timestamp = now();
    const callId = createId("tool-call");
    const insertStatement = db.prepare(`
      INSERT OR IGNORE INTO ai_chat_tool_calls (
        id, user_id, chat_id, user_message_id, assistant_attempt_id,
        provider_tool_call_id, tool_name, args_json, args_sha256, status, created_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?
      WHERE EXISTS (
        SELECT 1
        FROM ai_chat_assistant_attempts AS attempts
        JOIN ai_chats AS chats ON chats.id = attempts.chat_id
        JOIN ai_chat_messages AS user_messages
          ON user_messages.id = attempts.user_message_id
        JOIN ai_chat_messages AS assistant_messages
          ON assistant_messages.id = attempts.assistant_message_id
        WHERE attempts.id = ?
          AND attempts.user_id = ?
          AND attempts.chat_id = ?
          AND attempts.user_message_id = ?
          AND attempts.assistant_message_id = ?
          AND attempts.status = 'pending'
          AND attempts.lease_expires_at > ?
          AND chats.user_id = ?
          AND user_messages.chat_id = ?
          AND user_messages.role = 'user'
          AND user_messages.status = 'complete'
          AND assistant_messages.chat_id = ?
          AND assistant_messages.role = 'assistant'
          AND assistant_messages.status = 'pending'
      )
    `).bind(
      callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
      providerToolCallId,
      toolName,
      argsJson,
      argsSha256,
      timestamp,
      context.attemptId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.assistantMessageId,
      timestamp,
      context.userId,
      context.chatId,
      context.chatId,
    );
    let call: AiChatToolCall | null = null;
    let created = false;
    let activeReferenceTime = timestamp;
    try {
      const inserted = await insertStatement.run();
      created = Number(inserted.meta.changes || 0) === 1;
      call = await readCall(context.attemptId, providerToolCallId);
    } catch (error) {
      activeReferenceTime = now();
      const recoveredCreatedCall = await readCreatedCallByIdentity(context, {
        callId,
        providerToolCallId,
        toolName,
        argsJson,
        argsSha256,
      });
      if (recoveredCreatedCall) {
        call = recoveredCreatedCall;
        created = true;
      } else {
        if (await readCallById(context, callId)) {
          throw new AiChatToolTraceError(
            "tool_call_conflict",
            "Generated tool-call identity collided with an existing invocation.",
          );
        }
        call = await readCall(context.attemptId, providerToolCallId);
        if (!call) {
          if (!await attemptIsActive(context, activeReferenceTime)) {
            throw new AiChatToolTraceError(
              "stale_attempt",
              "Assistant attempt is no longer active.",
            );
          }
          throw error;
        }
      }
    }
    if (!call) {
      throw new AiChatToolTraceError("stale_attempt", "Assistant attempt is no longer active.");
    }
    if (!await attemptIsActive(context, activeReferenceTime)) {
      await rejectStaleCall(context, call.id, activeReferenceTime);
      throw new AiChatToolTraceError("stale_attempt", "Assistant attempt lease has expired.");
    }
    if (
      call.providerToolCallId !== providerToolCallId
      || call.toolName !== toolName
      || call.argsSha256 !== argsSha256
    ) {
      throw new AiChatToolTraceError("tool_call_conflict", "Tool-call identity was reused.");
    }
    return {
      state: created ? "created" as const : "existing" as const,
      call,
    };
  }

  async function finishCall(
    context: AiChatToolTraceContext,
    callId: string,
    status: "succeeded" | "rejected" | "failed",
    result: unknown,
    errorCode: string | null = null,
  ) {
    const bounded = boundedResult(result);
    const resultWasTooLarge = bounded.value !== result;
    const timestamp = now();
    const updated = await db.prepare(`
      UPDATE ai_chat_tool_calls
      SET status = ?, result_json = ?, error_code = ?, completed_at = ?
      WHERE id = ? AND user_id = ? AND chat_id = ? AND user_message_id = ?
        AND assistant_attempt_id = ? AND status = 'received'
        AND EXISTS (
          SELECT 1
          FROM ai_chat_assistant_attempts AS attempts
          WHERE attempts.id = ai_chat_tool_calls.assistant_attempt_id
            AND attempts.assistant_message_id = ?
            AND attempts.status = 'pending'
            AND attempts.lease_expires_at > ?
        )
    `).bind(
      resultWasTooLarge ? "failed" : status,
      bounded.json,
      resultWasTooLarge ? "result_too_large" : errorCode,
      timestamp,
      callId,
      context.userId,
      context.chatId,
      context.userMessageId,
      context.attemptId,
      context.assistantMessageId,
      timestamp,
    ).run();
    if (Number(updated.meta.changes || 0) === 1) return bounded.value;
    const stored = await readCallById(context, callId);
    if (stored && stored.status !== "received") return stored.result;
    return rejectStaleCall(context, callId, timestamp);
  }

  /** Input for the next page of the latest list the learner saw, whichever tool returned it. */
  async function readLatestListContinuation(
    userId: string,
    chatId: string,
    options: { beforeSequence?: number } = {},
  ): Promise<AiChatListContinuation | null> {
    const scopedUserId = cleanIdentifier(userId, 240);
    const scopedChatId = cleanIdentifier(chatId, 120);
    if (!scopedUserId || !scopedChatId) return null;
    const beforeSequence = Number.isSafeInteger(options.beforeSequence)
      && Number(options.beforeSequence) > 0
      ? Number(options.beforeSequence)
      : null;
    const sequencePredicate = beforeSequence === null
      ? ""
      : "AND assistant_messages.sequence < ?";
    const bindings: unknown[] = [
      scopedUserId,
      scopedChatId,
      scopedUserId,
    ];
    if (beforeSequence !== null) bindings.push(beforeSequence);
    const row = await db.prepare(`
      SELECT calls.tool_name, calls.args_json, calls.result_json
      FROM ai_chat_tool_calls AS calls
      JOIN ai_chat_assistant_attempts AS attempts
        ON attempts.id = calls.assistant_attempt_id
      JOIN ai_chat_messages AS assistant_messages
        ON assistant_messages.id = attempts.assistant_message_id
      JOIN ai_chats AS chats ON chats.id = calls.chat_id
      WHERE calls.user_id = ? AND calls.chat_id = ?
        AND calls.status = 'succeeded'
        AND json_type(calls.result_json, '$.nextCursor') IS NOT NULL
        AND attempts.status = 'complete'
        AND assistant_messages.status = 'complete'
        AND chats.user_id = ?
        ${sequencePredicate}
      ORDER BY calls.completed_at DESC, calls.id DESC
      LIMIT 1
    `).bind(...bindings).first<{ tool_name: string; args_json: string; result_json: string }>();
    if (!row) return null;
    const input = parseJson(row.args_json) as Record<string, unknown> | null;
    const { nextCursor } = parseJson(row.result_json) as { nextCursor: unknown };
    return input && nextCursor ? { tool: row.tool_name, input: { ...input, cursor: nextCursor } } : null;
  }

  /** Changes of failed replies since the last complete one. The learner may not know about them. */
  async function readEarlierWrites(
    context: Pick<AiChatToolTraceContext, "userId" | "chatId" | "userMessageId">,
    writeTools: readonly string[],
  ): Promise<AiChatEarlierWrite[]> {
    // A refused call changed nothing. Any other unfinished call may have saved its change.
    const { results } = await db.prepare(`
      SELECT calls.tool_name, calls.args_json, calls.user_message_id,
        CASE WHEN calls.status = 'succeeded' THEN calls.result_json END AS result_json
      FROM ai_chat_messages AS current_message
      JOIN ai_chat_messages AS requests
        ON requests.chat_id = current_message.chat_id
        AND requests.sequence <= current_message.sequence
        AND requests.sequence > COALESCE((
          SELECT MAX(replies.sequence)
          FROM ai_chat_messages AS replies
          WHERE replies.chat_id = current_message.chat_id
            AND replies.role = 'assistant' AND replies.status = 'complete'
            AND replies.sequence < current_message.sequence
        ), 0)
      JOIN ai_chat_tool_calls AS calls ON calls.user_message_id = requests.id
      WHERE current_message.id = ? AND current_message.chat_id = ? AND calls.user_id = ?
        AND calls.tool_name IN (SELECT value FROM json_each(?))
        AND NOT (calls.status = 'rejected' AND calls.error_code = 'tool_rejected')
      ORDER BY calls.created_at, calls.id
    `).bind(context.userMessageId, context.chatId, context.userId, JSON.stringify(writeTools))
      .all<{ tool_name: string; args_json: string; user_message_id: string; result_json: string | null }>();
    return results.map((row) => ({
      currentMessage: row.user_message_id === context.userMessageId,
      tool: row.tool_name,
      input: parseJson(row.args_json),
      result: parseJson(row.result_json),
    }));
  }

  return {
    beginCall,
    finishCall,
    readEarlierWrites,
    readCall,
    readLatestListContinuation,
  };
}

export function createAiChatToolExecutor(
  repository: ReturnType<typeof createAiChatToolTraceRepository>,
  context: AiChatToolTraceContext,
) {
  return {
    async execute<Result>(input: {
      providerToolCallId: string;
      toolName: string;
      args: unknown;
      run(): Promise<Result>;
    }): Promise<Result | ToolExecutionError> {
      let call: AiChatToolCall;
      try {
        const begun = await repository.beginCall(context, input);
        call = begun.call;
        if (begun.state === "existing") {
          if (call.status !== "received") return call.result as Result | ToolExecutionError;
          return stableFailure("tool_execution_in_progress");
        }
      } catch (error) {
        const code = error instanceof AiChatToolTraceError
          ? error.code
          : "operation_failed";
        return stableFailure(code);
      }

      try {
        const result = await input.run();
        const rejected = Boolean(
          result
          && typeof result === "object"
          && (result as { ok?: unknown }).ok === false,
        );
        return await repository.finishCall(
          context,
          call.id,
          rejected ? "rejected" : "succeeded",
          result,
          rejected && typeof (result as { error?: unknown }).error === "string"
            ? String((result as { error: string }).error)
            : null,
        ) as Result | ToolExecutionError;
      } catch {
        return await repository.finishCall(
          context,
          call.id,
          "failed",
          stableFailure("operation_failed"),
          "operation_failed",
        ) as ToolExecutionError;
      }
    },
  };
}
