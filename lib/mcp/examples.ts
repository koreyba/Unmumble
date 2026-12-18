import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { VOCABULARY_LIMITS } from "@/lib/vocabulary/contracts";
import { cleanMetadata, cleanText, parseMetadata, validExampleId } from "@/lib/vocabulary/examples";
import { fail, result } from "./result";

const id = z.string().trim().min(1).max(120);
const provider = z.enum(["youglish", "tatoeba"]);
const filters = { phraseId: id.optional(), provider: provider.optional() };
const listInput = z.strictObject({
  ...filters,
  limit: z.number().int().min(1).max(VOCABULARY_LIMITS.readEntries).optional(),
  cursor: z.strictObject({ ...filters, createdAt: z.string().min(1).max(64), exampleId: id }).optional(),
});
const saveInput = z.strictObject({
  phraseId: id, provider, externalId: z.string().trim().min(1).max(32),
  query: z.string().trim().min(1).max(240).optional(),
  caption: z.string().trim().max(1000).optional(),
  accent: z.enum(["us", "uk", "aus", "all"]).optional(),
  metadata: z.strictObject({
    sentenceId: z.string().regex(/^\d{1,32}$/u).optional(), author: z.string().max(160).optional(),
    license: z.string().max(120).optional(), attributionUrl: z.string().url().max(500).regex(/^https:\/\//iu).optional(),
  }).optional(),
});

// Require an active saved phrase at the time of each operation. Saving a clip
// through MCP must never silently add or restore a vocabulary card.
const savedPhrase = `
  FROM phrase_progress AS progress JOIN phrases AS p ON p.id = progress.phrase_id
  WHERE progress.user_id = ? AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
    AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
`;
const visibleExamples = `SELECT e.id AS exampleId, e.phrase_id AS phraseId, e.provider,
  e.external_id AS externalId, e.query, e.caption, e.accent, e.metadata, e.created_at AS createdAt
  FROM phrase_examples e
  WHERE e.user_id = ? AND EXISTS (SELECT 1 ${savedPhrase} AND p.id = e.phrase_id)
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
    ${visibleExamples}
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
  if (!validExampleId(provider, externalId)) return fail("Supply a YouGlish video ID or a numeric Tatoeba audio ID.");
  if (provider === "tatoeba" && (accent || !Number.isSafeInteger(Number(externalId)) || externalId.startsWith("0"))) {
    return fail("Use a positive Tatoeba audio ID and omit accent.");
  }
  const [write, read] = await db.batch<Row>([
    db.prepare(`
      INSERT INTO phrase_examples (id, user_id, phrase_id, provider, external_id, query, caption, accent, metadata, created_at)
      SELECT ?, progress.user_id, p.id, ?, ?, COALESCE(?, p.text), ?, ?, ?, ?
      ${savedPhrase} AND p.id = ?
      ON CONFLICT(user_id, phrase_id, provider, external_id) DO NOTHING
    `).bind("example-" + crypto.randomUUID(), provider, externalId, cleanText(input.query, 240) || null,
      cleanText(input.caption, 1000), accent || "", JSON.stringify(cleanMetadata(metadata)), new Date().toISOString(), user, phraseId),
    db.prepare(`${visibleExamples} AND e.phrase_id = ? AND e.provider = ? AND e.external_id = ?`)
      .bind(user, user, phraseId, provider, externalId),
  ]);
  if (!read.results.length) return fail("Save the phrase first and use its current phraseId.");
  return result({ created: write.meta.changes === 1, example: present(read.results[0]) });
}

export function registerExamples(server: McpServer, db: D1Database, user: string) {
  server.registerTool("list_examples", {
    description: "List your saved examples, newest first. Optionally filter by phraseId or provider. Pass nextCursor with the same filters. Use exampleId with phraseId for playback.",
    annotations: { readOnlyHint: true, openWorldHint: false }, inputSchema: listInput,
  }, input => listExamples(db, user, input));

  server.registerTool("save_example", {
    description: "Save a known YouGlish video ID or Tatoeba audio ID as externalId on an already saved phrase. Include the original query and attribution when known. Existing examples keep their captions and metadata.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: saveInput,
  }, input => saveExample(db, user, input));

  server.registerTool("delete_example", {
    description: "Remove one saved example by phraseId and exampleId from list_examples. The phrase and video bookmarks stay intact.",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    inputSchema: z.strictObject({ phraseId: id, exampleId: id }),
  }, async ({ phraseId, exampleId }) => {
    const change = await db.prepare(`
      DELETE FROM phrase_examples WHERE user_id = ? AND phrase_id = ? AND id = ?
        AND EXISTS (SELECT 1 ${savedPhrase} AND p.id = phrase_examples.phrase_id)
    `).bind(user, phraseId, exampleId, user).run();
    return change.meta.changes === 1 ? result({ deleted: true, phraseId, exampleId }) : fail("Saved example not found.");
  });
}
