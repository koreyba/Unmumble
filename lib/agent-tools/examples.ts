import { languages } from "@/lib/learning-language";
import { visiblePhraseSql } from "@/lib/vocabulary/visibility";
import { learningLanguage } from "@/lib/learning-context";
import { z } from "zod";
import { VOCABULARY_LIMITS } from "@/lib/vocabulary/contracts";
import { cleanMetadata, cleanText, parseMetadata, validExampleId } from "@/lib/vocabulary/examples";
import { defineTool, type ToolContext } from "./define";
import { fail, result } from "./result";

const id = z.string().trim().min(1).max(120);
const provider = z.enum(["youglish", "tatoeba"]);
const filters = {
  phraseId: id.optional().describe("Filter examples to one saved phrase ID."),
  provider: provider.optional().describe("Filter by source provider: youglish or tatoeba."),
};
const listInput = z.strictObject({
  ...filters,
  limit: z.number().int().min(1).max(VOCABULARY_LIMITS.readEntries).optional()
    .describe(`Maximum examples to return (1–${VOCABULARY_LIMITS.readEntries}, default 10).`),
  cursor: z.strictObject({
    ...filters,
    createdAt: z.string().min(1).max(64).describe("createdAt timestamp of the last example on the previous page."),
    exampleId: id.describe("exampleId of the last example on the previous page."),
  }).optional().describe("Pass nextCursor from the previous page unchanged with the same filters."),
});
const saveInput = z.strictObject({
  phraseId: id.describe("Already saved phrase ID to attach this example to."),
  provider: provider.describe("Source provider: youglish or tatoeba."),
  externalId: z.string().trim().min(1).max(32).describe("Provider ID: YouGlish video ID or positive numeric Tatoeba audio ID."),
  query: z.string().trim().min(1).max(240).optional().describe("Original search query for this clip (defaults to the phrase text)."),
  caption: z.string().trim().max(1000).optional().describe("Optional transcript or sentence text (up to 1000 chars)."),
  accent: z.enum(["us", "uk", "aus", "all"]).optional().describe("YouGlish accent (us, uk, aus or all). Omit for Tatoeba."),
  metadata: z.strictObject({
    sentenceId: z.string().regex(/^\d{1,32}$/u).optional().describe("Numeric Tatoeba sentence ID."),
    author: z.string().max(160).optional().describe("Speaker or author name for attribution."),
    license: z.string().max(120).optional().describe("Content license label (e.g. CC BY)."),
    attributionUrl: z.string().url().max(500).regex(/^https:\/\//iu).optional().describe("HTTPS attribution link."),
  }).optional().describe("Optional attribution metadata."),
});

const noAccentInput = saveInput.omit({ accent: true });

// Require an active saved phrase at the time of each operation. Saving a clip
// through MCP must never silently add or restore a vocabulary card.
const savedPhrase = () => `
  FROM phrase_progress AS progress JOIN phrases AS p ON p.id = progress.phrase_id
  WHERE progress.user_id = ? AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
    AND ${visiblePhraseSql("p", "progress.user_id")}
`;
const visibleExamples = () => `SELECT e.id AS exampleId, e.phrase_id AS phraseId, e.provider,
  e.external_id AS externalId, e.query, e.caption, e.accent, e.metadata, e.created_at AS createdAt
  FROM phrase_examples e
  WHERE e.user_id = ? AND EXISTS (SELECT 1 ${savedPhrase()} AND p.id = e.phrase_id)
    AND e.provider IN ('youglish', 'tatoeba') AND e.id <> '' AND e.external_id <> '' AND e.query <> ''`;
type Row = { exampleId: string; createdAt: string; metadata: string };

function present(row: Row) {
  return { ...row, metadata: parseMetadata(row.metadata) };
}

async function listExamples(db: D1Database, user: string, input: z.infer<typeof listInput>) {
  const { cursor, limit = 10, ...filter } = input;
  if (cursor && (filter.phraseId !== cursor.phraseId || filter.provider !== cursor.provider)) {
    return fail("Use nextCursor with the same phraseId and provider.");
  }
  const { results } = await db.prepare(`
    ${visibleExamples()}
    ${filter.phraseId ? "AND e.phrase_id = ?" : ""}
    ${filter.provider ? "AND e.provider = ?" : ""}
    ${cursor ? "AND (e.created_at, e.id) < (?, ?)" : ""}
    ORDER BY e.created_at DESC, e.id DESC LIMIT ?
  `).bind(user, user, ...(filter.phraseId ? [filter.phraseId] : []), ...(filter.provider ? [filter.provider] : []),
    ...(cursor ? [cursor.createdAt, cursor.exampleId] : []), limit + 1).all<Row>();
  const last = results[limit - 1];
  const nextCursor = results.length > limit ? { ...filter, createdAt: last.createdAt, exampleId: last.exampleId } : null;
  return result({ examples: results.slice(0, limit).map(present), nextCursor, hasMore: nextCursor !== null });
}

async function saveExample(db: D1Database, user: string, input: z.infer<typeof saveInput>) {
  const { phraseId, provider, externalId, accent, metadata } = input;
  if (accent && accent !== "all" && !languages[learningLanguage()].accents) return fail("Omit the accent for this language.");
  if (!validExampleId(provider, externalId)) return fail("Supply a YouGlish video ID or a numeric Tatoeba audio ID.");
  if (provider === "tatoeba" && (accent || !Number.isSafeInteger(Number(externalId)) || externalId.startsWith("0"))) {
    return fail("Use a positive Tatoeba audio ID and omit accent.");
  }
  const [write, read] = await db.batch<Row>([
    db.prepare(`
      INSERT INTO phrase_examples (id, user_id, phrase_id, provider, external_id, query, caption, accent, metadata, created_at)
      SELECT ?, progress.user_id, p.id, ?, ?, COALESCE(?, p.text), ?, ?, ?, ?
      ${savedPhrase()} AND p.id = ?
      ON CONFLICT(user_id, phrase_id, provider, external_id) DO NOTHING
    `).bind("example-" + crypto.randomUUID(), provider, externalId, cleanText(input.query, 240) || null,
      cleanText(input.caption, 1000), accent || "", JSON.stringify(cleanMetadata(metadata)), new Date().toISOString(), user, phraseId),
    db.prepare(`${visibleExamples()} AND e.phrase_id = ? AND e.provider = ? AND e.external_id = ?`)
      .bind(user, user, phraseId, provider, externalId),
  ]);
  if (!read.results.length) return fail("Save the phrase first and use its current phraseId.");
  return result({ created: write.meta.changes === 1, example: present(read.results[0]) });
}

export function exampleTools({ db, user: { subject } }: Pick<ToolContext, "db" | "user">) {
  return [defineTool({
    name: "list_examples",
    description: "List your saved audio/video examples newest first. Optionally filter by phraseId or provider. Use exampleId with phraseId in start_listening_practice for playback.",
    annotations: { readOnlyHint: true, openWorldHint: false }, inputSchema: listInput,
    run: input => listExamples(db, subject, input),
  }), defineTool({
    name: "save_example",
    description: "Save a known YouGlish video ID or Tatoeba audio ID on an already saved phrase. Include the original query and attribution when known. Repeat saves keep existing captions and metadata.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: languages[learningLanguage()].accents ? saveInput : noAccentInput,
    run: input => saveExample(db, subject, input),
  }), defineTool({
    name: "delete_example",
    description: "Remove one saved example by phraseId and exampleId from list_examples. The phrase and video bookmarks stay intact.",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    inputSchema: z.strictObject({
      phraseId: id.describe("Saved phrase ID owning the example."),
      exampleId: id.describe("exampleId from list_examples to remove."),
    }),
    async run({ phraseId, exampleId }) {
      const change = await db.prepare(`
        DELETE FROM phrase_examples WHERE user_id = ? AND phrase_id = ? AND id = ?
          AND EXISTS (SELECT 1 ${savedPhrase()} AND p.id = phrase_examples.phrase_id)
      `).bind(subject, phraseId, exampleId, subject).run();
      return change.meta.changes === 1 ? result({ deleted: true, phraseId, exampleId }) : fail("Saved example not found.");
    },
  })];
}
