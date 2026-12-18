import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { createVocabularyRepository } from "@/lib/vocabulary/repository";
import { practiceHtml } from "./practice-html";
import { fail } from "./result";

const resourceUri = "ui://unmumble/practice.html";
const id = z.string().trim().min(1).max(120);
const inputSchema = z.strictObject({
  phraseId: id.optional(), text: z.string().trim().min(1).max(240).optional(),
  provider: z.enum(["youglish", "tatoeba"]).optional(),
  accent: z.enum(["us", "uk", "aus", "all"]).optional(),
  saved: z.boolean().optional(), exampleId: id.optional(),
});

async function savedProvider(db: D1Database, user: string, input: z.infer<typeof inputSchema>) {
  const { phraseId, exampleId, accent, provider } = input;
  return db.prepare(`
    SELECT provider FROM phrase_examples WHERE user_id = ? AND phrase_id = ?
      AND provider IN ('youglish', 'tatoeba') AND id <> '' AND external_id <> '' AND query <> ''
      ${exampleId ? "AND id = ?" : ""}
      ${provider ? "AND provider = ?" : ""}
      ${accent && accent !== "all" ? "AND accent = ?" : ""}
    ORDER BY created_at DESC, id DESC LIMIT 1
  `).bind(user, phraseId, ...(exampleId ? [exampleId] : []), ...(provider ? [provider] : []),
    ...(accent && accent !== "all" ? [accent] : [])).first<string>("provider");
}

export function registerPractice(server: McpServer, db: D1Database, subject: string, origin: string, canUseExamples = false) {
  const ui = { csp: { frameDomains: [origin] } };
  registerAppResource(server, "Unmumble trainer", resourceUri, { _meta: { ui } }, async () => ({
    contents: [{ uri: resourceUri, mimeType: RESOURCE_MIME_TYPE, text: practiceHtml(origin), _meta: { ui } }],
  }));
  registerAppTool(server, "start_practice", {
    description: "Use text to listen without saving, or phraseId for a saved phrase. Optionally select provider and YouGlish accent. With examples access, use phraseId and saved=true or a specific exampleId from list_examples. Saved links need the same signed-in account. Always show the direct link. Call add_phrases only on request.",
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema,
    _meta: { ui: { resourceUri }, "openai/outputTemplate": resourceUri },
  }, async input => {
    const { phraseId, text, accent, exampleId } = input;
    if (Boolean(text) === Boolean(phraseId)) return fail("Supply either text or a saved phraseId.");
    if (exampleId && input.saved === false) return fail("An exampleId requires saved mode.");
    const saved = Boolean(exampleId || input.saved);
    if (saved && !phraseId) return fail("Supply the saved phraseId with this example.");
    if (saved && !canUseExamples) return fail("Reconnect with the examples permission for saved playback.");
    let provider = input.provider ?? (accent ? "youglish" : undefined);
    if (accent && provider === "tatoeba") return fail("Accent applies only to YouGlish.");
    const phrase = phraseId ? (await createVocabularyRepository(db).getEntry(subject, phraseId))?.text : text;
    if (!phrase) return fail("Phrase not found.");
    if (saved) {
      const match = await savedProvider(db, subject, { ...input, provider });
      if (!match) return fail("No matching saved example. Refresh list_examples.");
      provider = match === "tatoeba" ? "tatoeba" : "youglish";
    }
    const target = new URL("/trainer", origin);
    target.searchParams.set("phrase", phrase);
    if (phraseId) target.searchParams.set("phraseId", phraseId);
    target.searchParams.set("play", "1");
    if (provider) target.searchParams.set("provider", provider);
    if (accent) target.searchParams.set("accent", accent);
    if (saved || input.saved === false) target.searchParams.set("saved", saved ? "1" : "0");
    if (exampleId) target.searchParams.set("exampleId", exampleId);
    return {
      structuredContent: { url: target.href, phrase },
      content: [{ type: "text", text: "[Practice in Unmumble](" + target.href + ")" }],
    };
  });
}
