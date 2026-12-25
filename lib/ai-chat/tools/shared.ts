import type { AgentTool } from "../../agent-tools/define.ts";
import { canonicalTraceJson, TRACE_LIMITS } from "../tool-trace.ts";

/** A refusal the model can act on. The turn continues, unlike other tool errors. */
export const TOOL_REJECTED = "tool_rejected";

export type SharedToolRejection = { ok: false; error: typeof TOOL_REJECTED; message: string };
export type SharedToolResult = ({ ok: true } & Record<string, unknown>) | SharedToolRejection;

export function rejectSharedTool(message: string): SharedToolRejection {
  return { ok: false, error: TOOL_REJECTED, message };
}

/** Writes stay out of the chat until the learner can confirm them, unless the tool opts out. */
export function runsInChat({ annotations, confirmInChat }: AgentTool) {
  return annotations.readOnlyHint === true || confirmInChat === false;
}

/** Fill the learner's time zone when a tool accepts one and the model left it out. */
export function withTimeZone(
  tool: AgentTool,
  input: Record<string, unknown>,
  timeZone: string | undefined,
) {
  return timeZone && "timeZone" in tool.inputSchema.shape && input.timeZone === undefined
    ? { ...input, timeZone }
    : input;
}

export function sharedToolInputFits(input: Record<string, unknown>) {
  return canonicalTraceJson(input).length <= TRACE_LIMITS.argsJsonCharacters;
}

export async function runSharedTool(
  tool: AgentTool,
  input: Record<string, unknown>,
): Promise<SharedToolResult> {
  let attempt = input;
  for (;;) {
    const outcome = await tool.run(attempt);
    if (!outcome.ok) return rejectSharedTool(outcome.message);
    const value = { ...outcome.data, ok: true as const };
    if (canonicalTraceJson(value).length <= TRACE_LIMITS.resultJsonCharacters) return value;
    if (!tool.annotations.readOnlyHint) {
      return { ok: true, note: "Done, but the result is too long to show here. Read the affected cards to check it." };
    }
    // Read a shorter page here so that its cursor stays correct.
    const limit = typeof attempt.limit === "number" ? attempt.limit : 20;
    if (!("limit" in tool.inputSchema.shape) || limit <= 1) {
      return rejectSharedTool("The result is too large to show here. Ask for fewer items.");
    }
    attempt = { ...attempt, limit: Math.floor(limit / 2) };
  }
}
