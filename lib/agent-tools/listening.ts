import { languages } from "@/lib/learning-language";
import { learningLanguage } from "@/lib/learning-context";
import { z } from "zod";
import { createVocabularyRepository } from "@/lib/vocabulary/repository";
import { defineTool, type ToolContext } from "./define";
import { fail, result } from "./result";

/** Trainer widget for clients that support MCP Apps. lib/mcp/server.ts serves it. */
export const TRAINER_RESOURCE_URI = "ui://unmumble/practice.html";
const id = z.string().trim().min(1).max(120);
const inputSchema = z.strictObject({
  phraseId: id.optional().describe("Saved phrase ID to listen to. Pass either phraseId or text, not both."),
  text: z.string().trim().min(1).max(240).optional().describe("Unsaved phrase text to listen to without adding it (1–240 chars). Pass either text or phraseId, not both."),
  provider: z.enum(["youglish", "tatoeba"]).optional().describe("Playback source: youglish (video clips) or tatoeba (audio sentences)."),
  accent: z.enum(["us", "uk", "aus", "all"]).optional().describe("YouGlish accent filter: us, uk, aus or all. Applies to YouGlish only."),
  saved: z.boolean().optional().describe("With examples access and phraseId, set true to play saved examples or false for live search."),
  exampleId: id.optional().describe("Specific saved exampleId from list_examples (requires phraseId and examples access)."),
});

const noAccentInput = inputSchema.omit({ accent: true });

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

function validateListening(input: z.infer<typeof inputSchema>, canUseExamples: boolean) {
  const { phraseId, text, accent, exampleId } = input;
  if (Boolean(text) === Boolean(phraseId)) return fail("Supply either text or a saved phraseId.");
  if (exampleId && input.saved === false) return fail("An exampleId requires saved mode.");
  const saved = Boolean(exampleId || input.saved);
  if (saved && !phraseId) return fail("Supply the saved phraseId with this example.");
  if (saved && !canUseExamples) return fail("Reconnect with the examples permission for saved playback.");
  if (accent && accent !== "all" && !languages[learningLanguage()].accents) return fail("Omit the accent for this language.");
  if (accent && input.provider === "tatoeba") return fail("Accent applies only to YouGlish.");
}

export function listeningTools({ db, user: { subject }, origin, canUseExamples }: ToolContext) {
  return [defineTool({
    name: "start_listening_practice",
    description: "Return a direct listening link and trainer widget (YouGlish or Tatoeba) to hear one phrase without saving anything. Pass text for an unsaved phrase or phraseId for a saved card (with examples access, optionally pass saved=true or exampleId). Saved links require the same signed-in account. Always show the direct link. Not for FSRS flashcard reviews — use get_review_candidates and log_practice for that.",
    annotations: { readOnlyHint: true, openWorldHint: true },
    inputSchema: languages[learningLanguage()].accents ? inputSchema : noAccentInput,
    mcpMeta: { ui: { resourceUri: TRAINER_RESOURCE_URI }, "openai/outputTemplate": TRAINER_RESOURCE_URI },
    async run(input: z.infer<typeof inputSchema>) {
      const invalid = validateListening(input, canUseExamples);
      if (invalid) return invalid;
      const { phraseId, text, accent, exampleId } = input;
      const saved = Boolean(exampleId || input.saved);
      let provider = input.provider ?? (accent ? "youglish" : undefined);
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
      // A shared link can open on a device with a different default course.
      target.searchParams.set("study", learningLanguage());
      return result({ url: target.href, phrase }, "[Practice in Unmumble](" + target.href + ")");
    },
  })];
}
