import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";
import type { AuthenticatedUser } from "@/lib/user-context";
import type { ToolResult } from "./result";

export type ToolContext = {
  db: D1Database;
  user: AuthenticatedUser;
  /** Site origin for links returned to the learner. */
  origin: string;
  /** Saved examples need a separate grant from MCP clients. */
  canUseExamples: boolean;
};

/**
 * One capability shared by external MCP clients and the built-in AI chat.
 * Adapters live in lib/mcp/server.ts and lib/ai-chat/tools/shared.ts.
 */
export type AgentTool<Schema extends z.ZodObject = z.ZodObject> = {
  name: string;
  description: string;
  inputSchema: Schema;
  /** Read-only tools run in the chat directly. Every other tool needs the learner's confirmation there. */
  annotations: ToolAnnotations;
  /** Set to false only for a write that is safe to run in the chat without asking. */
  confirmInChat?: false;
  /** MCP Apps metadata. The chat ignores it. */
  mcpMeta?: { ui: { resourceUri: string } } & Record<string, unknown>;
  run(input: z.output<Schema>): ToolResult | Promise<ToolResult>;
};

/** Infers the input of `run` from `inputSchema`. */
export function defineTool<Schema extends z.ZodObject>(tool: AgentTool<Schema>): AgentTool {
  return tool;
}
