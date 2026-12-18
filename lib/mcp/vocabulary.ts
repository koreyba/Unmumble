import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AuthenticatedUser } from "@/lib/user-context";
import {
  isVocabularyStoredTimestamp, scopedLegacyMeaningId, VOCABULARY_CATEGORIES, VOCABULARY_LIMITS, vocabularyCategoryFromStatus,
  type VocabularyCategory, type VocabularyEntry,
} from "@/lib/vocabulary/contracts";
import { createVocabularyMutationPlanner, VOCABULARY_BULK_ENTRY_LIMIT } from "@/lib/vocabulary/mutations";
import { changePracticeMeaning, type MeaningAction } from "@/lib/vocabulary/meaning-selection";
import { readPhraseDetail } from "@/lib/vocabulary/phrase-detail";
import {
  createVocabularyRepository, VocabularyRepositoryError, VOCABULARY_SEARCH_MAX_QUERY_CHARACTERS,
} from "@/lib/vocabulary/repository";
import { importPhrases, importSchema } from "./import";

const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
const id = z.string().trim().min(1).max(120);
const phraseIds = z.array(id).min(1).max(VOCABULARY_BULK_ENTRY_LIMIT);
const limit = z.number().int().min(1).max(VOCABULARY_LIMITS.readEntries).optional();
const category = z.enum(VOCABULARY_CATEGORIES);
const searchQuery = z.string().trim().min(1).max(VOCABULARY_SEARCH_MAX_QUERY_CHARACTERS);
const timestamp = z.string().max(64).refine(isVocabularyStoredTimestamp);
const version = z.string().regex(/^[a-f0-9]{64}$/u);
const meaningTarget = { phraseId: id, meaningId: z.string().min(1).max(140), version };
const selection = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const editSchema = z.strictObject({
  phraseId: id,
  text: z.string().trim().min(1).max(VOCABULARY_LIMITS.entryTextCharacters).optional(),
  meaningId: z.string().min(1).max(140).optional(),
  translation: z.string().trim().min(1).max(VOCABULARY_LIMITS.meaningCharacters).optional(),
  context: z.string().trim().max(VOCABULARY_LIMITS.contextCharacters).optional(),
});

function present({ status, ...entry }: VocabularyEntry) {
  return { ...entry, category: vocabularyCategoryFromStatus(status) };
}

function fail(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

function result(data: Record<string, unknown>) {
  return { structuredContent: data, content: [{ type: "text" as const, text: JSON.stringify(data) }] };
}

export function registerVocabulary(server: McpServer, db: D1Database, user: AuthenticatedUser) {
  const subject = user.subject;
  const repo = createVocabularyRepository(db);
  const planner = createVocabularyMutationPlanner(db);
  server.registerTool("list_phrases", {
    description: "List your vocabulary newest first. Pass nextCursor as cursor for the next page.",
    annotations: read,
    inputSchema: { category: category.optional(), limit,
      cursor: z.object({ phraseId: id, addedAt: z.string().max(64) }).optional() },
  }, async args => {
    const page = await repo.listPage(subject, args);
    return result({ ...page, entries: page.entries.map(present) });
  });

  server.registerTool("search_phrases", {
    description: "Search saved phrases by text or translation, optionally within one category. Exact matches come first. Pass nextCursor as cursor with the same query and category for more results. Use get_phrase for all meanings.",
    annotations: read,
    inputSchema: { query: searchQuery, category: category.optional(), limit,
      cursor: z.strictObject({ phraseId: id, addedAt: timestamp, rank: z.number().int().min(0).max(2),
        query: searchQuery, category: z.enum([...VOCABULARY_CATEGORIES, "all"]) }).optional() },
  }, async args => {
    try {
      const page = await repo.searchPage(subject, args);
      return result({ ...page, entries: page.entries.map(present) });
    } catch (error) {
      if (error instanceof VocabularyRepositoryError && error.code === "invalid_target") {
        return fail("Use nextCursor with the same query and category, or restart the search.");
      }
      throw error;
    }
  });

  async function phraseResult(input: Parameters<typeof readPhraseDetail>[2]) {
    const detail = await readPhraseDetail(db, subject, input);
    return detail ? result({ ...detail, hasMore: detail.nextCursor !== null }) : fail("Phrase not found.");
  }

  server.registerTool("get_phrase", {
    description: "Read the Practice translation, context, analysis, meanings and example count of a saved phrase. Pass nextCursor as cursor with the same phraseId for more meanings. Use a meaning's id and version to select or delete it. Use activeVersion to hide the displayed translation.",
    annotations: read,
    inputSchema: { phraseId: id, limit,
      cursor: z.strictObject({ phraseId: id, createdAt: timestamp, meaningId: id }).optional() },
  }, async args => {
    if (args.cursor && args.cursor.phraseId !== args.phraseId) return fail("Use nextCursor from this phrase.");
    return phraseResult(args);
  });

  server.registerTool("get_vocabulary_stats", {
    description: "Count your saved phrases by category and source (catalog or custom), including source counts within each category.",
    annotations: read, inputSchema: {},
  }, async () => result(await repo.getStats(subject)));

  async function changeMeaning(phraseId: string, input: MeaningAction) {
    if (!await changePracticeMeaning(db, subject, phraseId, input)) {
      return fail("Phrase or meaning unavailable, shared or changed. Read get_phrase again before retrying.");
    }
    return phraseResult({ phraseId });
  }

  server.registerTool("select_meaning", {
    description: "Show one existing translation in Practice without deleting others. From a fresh get_phrase result pass phraseId and the chosen meaning's id as meaningId and its version as version.",
    annotations: selection, inputSchema: meaningTarget,
  }, ({ phraseId, meaningId, version }) => changeMeaning(phraseId, { action: "select", meaningId, version }));

  server.registerTool("hide_translation", {
    description: "Hide the Practice translation without deleting any meanings. Pass phraseId and activeVersion from get_phrase. Use select_meaning to show a translation again.",
    annotations: selection, inputSchema: { phraseId: id, activeVersion: version },
  }, ({ phraseId, activeVersion }) => changeMeaning(phraseId, { action: "hide", version: activeVersion }));

  server.registerTool("delete_meaning", {
    description: "Permanently delete only one learner-owned translation and its context. Pass phraseId and that meaning's id as meaningId and its version from get_phrase. Shared catalog translations cannot be deleted. Deleting the active meaning leaves Practice blank. Use hide_translation to keep the meaning.",
    annotations: write, inputSchema: meaningTarget,
  }, ({ phraseId, meaningId, version }) => changeMeaning(phraseId, { action: "delete", meaningId, version }));

  server.registerTool("add_phrases", {
    description: "Import 1–100 phrases. Optional category applies to all newly saved phrases (default to_learn). Existing phrases keep their progress. Supply optional translation and context per row. DeepL translates missing meanings by context unless manually cleared. Check zero-based rows for errors, translationPending and warnings. context_conflict keeps the earlier example for the same translation. context_not_saved means the example could not be saved without a translation.",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    inputSchema: importSchema,
  }, async ({ phrases, category }) => result(await importPhrases(db, user, phrases, category)));

  async function change(ids: string[], destination: VocabularyCategory | "removed") {
    const entries = [];
    for (const phraseId of new Set(ids)) {
      const entry = await repo.getEntry(subject, phraseId);
      if (!entry) return fail("Phrase not found. Refresh your vocabulary.");
      entries.push({ phraseId, text: entry.text, sourceType: entry.sourceType, expectedStoredStatus: entry.status });
    }
    const plan = await planner.planChangeState(subject, { entries, destination });
    const results = await db.batch(plan.statements);
    if (results.at(-1)?.meta.changes !== 1) return fail("Vocabulary changed. Refresh before retrying.");
    return result({ entries: plan.canonicalResult.entries });
  }

  server.registerTool("move_phrases", {
    description: "Move up to 10 saved phrases to a learning category.",
    annotations: write, inputSchema: { phraseIds, category },
  }, ({ phraseIds, category }) => change(phraseIds, category));

  server.registerTool("delete_phrases", {
    description: "Permanently delete up to 10 personal phrases or remove catalog phrases from your list.",
    annotations: write, inputSchema: { phraseIds },
  }, ({ phraseIds }) => change(phraseIds, "removed"));

  server.registerTool("update_phrases", {
    description: "Edit one phrase. Supply text alone to rename a custom phrase. Supply translation to add a meaning, or meaningId with translation and/or context to edit that meaning.",
    annotations: write, inputSchema: editSchema,
  }, async ({ phraseId, text, meaningId, translation, context }) => {
    const entry = await repo.getEntry(subject, phraseId);
    if (!entry) return fail("Phrase not found.");
    if (text) {
      if (entry.sourceType !== "custom" || meaningId || translation || context !== undefined) {
        return fail("Rename a personal phrase separately from editing its meanings.");
      }
      const next = text.normalize("NFC").replace(/\s+/gu, " ");
      const updated = await db.prepare(`
        UPDATE OR IGNORE phrases SET text = ?, pattern = ?, updated_at = ?
        WHERE id = ? AND owner_id = ? AND source_type = 'custom' AND text = ?
          AND NOT EXISTS (SELECT 1 FROM phrases WHERE source_type = 'preset' AND text = ? COLLATE NOCASE)
      `).bind(next, next, new Date().toISOString(), phraseId, subject, entry.text, next).run();
      if (!updated.meta.changes) return fail("Phrase already exists or changed.");
    } else if (meaningId) {
      const key = meaningId === "legacy" ? scopedLegacyMeaningId(phraseId) : meaningId;
      const current = await repo.getEntryForMeaning(subject, key);
      if (current?.phraseId !== phraseId || (!translation && context === undefined)) {
        return fail("Select a personal meaning and supply its translation or context.");
      }
      const selected = current.selectedMeaning;
      const plan = await planner.planUpdateMeaning(subject, {
        phraseId, meaningId: key, translation: translation || selected.translation, context,
        expectedTranslation: selected.translation, expectedContext: selected.context,
      });
      const changes = await db.batch(plan.statements);
      if (!changes.at(-1)?.meta.changes) return fail("Meaning changed or already exists.");
    } else if (translation) {
      await repo.addMeaning(subject, { phraseId, translation, context });
    } else return fail("Supply text, translation or a meaning to edit.");
    const saved = await repo.getEntry(subject, phraseId);
    return saved ? result(present(saved)) : fail("Phrase not found.");
  });
}
