import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { practiceMemoryTools } from "@/lib/agent-tools/practice-memory";
import { vocabularyTools } from "@/lib/agent-tools/vocabulary";
import { registerTools } from "@/lib/mcp/server";
import { db } from "./fixtures";

export async function callMcp(name: string, args: object, subject = "alice") {
  const server = new McpServer({ name: "test", version: "1" });
  const user = { subject, email: `${subject}@example.org`, name: subject };
  registerTools(server, [...vocabularyTools({ db, user }), ...practiceMemoryTools({ db, user })]);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(new Request("https://example.org/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/call", params: { name, arguments: args }, id: 1 }),
    }));
    const { result } = await response.json<{
      result: { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { text: string }[] };
    }>();
    return result;
  } finally {
    await server.close();
  }
}
