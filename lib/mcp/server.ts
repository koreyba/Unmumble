import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { AuthenticatedUser } from "@/lib/user-context";
import { registerCatalog } from "./catalog";
import { registerExamples } from "./examples";
import { registerPractice } from "./practice";
import { registerPracticeMemory } from "./practice-memory";
import { registerVocabulary } from "./vocabulary";

export async function handleMcp(request: Request, db: D1Database, user: AuthenticatedUser, canUseExamples = false) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const server = new McpServer({ name: "unmumble", version: "1.0.0" });
  registerVocabulary(server, db, user);
  registerPracticeMemory(server, db, user.subject);
  registerCatalog(server, db, user.subject);
  if (canUseExamples) registerExamples(server, db, user.subject);
  registerPractice(server, db, user.subject, new URL(request.url).origin, canUseExamples);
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
