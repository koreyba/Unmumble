import { learningLanguage, withLearningLanguage } from "@/lib/learning-context";
import { languages } from "@/lib/learning-language";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { agentTools } from "@/lib/agent-tools";
import type { AgentTool } from "@/lib/agent-tools/define";
import { TRAINER_RESOURCE_URI } from "@/lib/agent-tools/listening";
import type { ToolResult } from "@/lib/agent-tools/result";
import type { AuthenticatedUser } from "@/lib/user-context";
import { practiceHtml } from "./practice-html";

function mcpResult(outcome: ToolResult): CallToolResult {
  if (!outcome.ok) return { isError: true, content: [{ type: "text", text: outcome.message }] };
  return {
    structuredContent: outcome.data,
    content: [{ type: "text", text: outcome.text ?? JSON.stringify(outcome.data) }],
  };
}

export function registerTools(server: McpServer, tools: readonly AgentTool[]) {
  const course = learningLanguage();
  for (const { name, description, annotations, inputSchema, mcpMeta, run } of tools) {
    const config = { description, annotations, inputSchema };
    const call = (input: Record<string, unknown>) => withLearningLanguage(course, async () => mcpResult(await run(input)));
    if (mcpMeta) registerAppTool(server, name, { ...config, _meta: mcpMeta }, call);
    else server.registerTool(name, config, call);
  }
}

function registerTrainer(server: McpServer, origin: string) {
  const ui = { csp: { frameDomains: [origin] } };
  registerAppResource(server, "Unmumble trainer", TRAINER_RESOURCE_URI, { _meta: { ui } }, async () => ({
    contents: [{ uri: TRAINER_RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: practiceHtml(origin), _meta: { ui } }],
  }));
}

export async function handleMcp(request: Request, db: D1Database, user: AuthenticatedUser, canUseExamples = false) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const { origin } = new URL(request.url);
  const server = new McpServer({ name: "unmumble", version: "1.0.0" }, {
    instructions: `Use these tools for the ${languages[learningLanguage()].name} vocabulary and practice only.`,
  });
  registerTools(server, agentTools({ db, user, origin, canUseExamples }));
  registerTrainer(server, origin);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
