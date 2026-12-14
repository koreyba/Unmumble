import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createVocabularyRepository } from "@/lib/vocabulary/repository";
import { practiceHtml } from "./practice-html";

const resourceUri = "ui://unmumble/practice.html";

export function registerPractice(server: McpServer, db: D1Database, subject: string, origin: string) {
  const ui = { csp: { frameDomains: [origin] } };
  registerAppResource(server, "Unmumble trainer", resourceUri, { _meta: { ui } }, async () => ({
    contents: [{ uri: resourceUri, mimeType: RESOURCE_MIME_TYPE, text: practiceHtml(origin), _meta: { ui } }],
  }));
  registerAppTool(server, "start_practice", {
    description: "Open listening practice by saved phraseId or English text. Always show the learner the direct link.",
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: { phraseId: z.string().min(1).max(120).optional(), text: z.string().trim().min(1).max(240).optional() },
    _meta: { ui: { resourceUri }, "openai/outputTemplate": resourceUri },
  }, async ({ phraseId, text }) => {
    const phrase = phraseId ? (await createVocabularyRepository(db).getEntry(subject, phraseId))?.text : text;
    if (!phrase) return { isError: true, content: [{ type: "text", text: "Supply a saved phrase ID or English text." }] };
    const target = new URL("/trainer", origin);
    target.searchParams.set("phrase", phrase);
    if (phraseId) target.searchParams.set("phraseId", phraseId);
    return {
      structuredContent: { url: target.href, phrase },
      content: [{ type: "text", text: "[Practice in Unmumble](" + target.href + ")" }],
    };
  });
}
