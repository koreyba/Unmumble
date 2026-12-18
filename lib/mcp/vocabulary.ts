import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CONNECTED_SPEECH_MECHANISMS, type ConnectedSpeechMechanism } from "@/lib/catalog/connected-speech-catalog";
import { PRACTICE_TIME_BUCKETS } from "@/lib/practice-time-groups";
import { practiceDateRange } from "@/lib/vocabulary/page-filters";
import type { AuthenticatedUser } from "@/lib/user-context";
import {
  isVocabularyStoredTimestamp, scopedLegacyMeaningId, VOCABULARY_CATEGORIES, VOCABULARY_LIMITS, vocabularyCategoryFromStatus,
  type VocabularyCategory, type VocabularyEntry,
} from "@/lib/vocabulary/contracts";
import { createVocabularyMutationPlanner, VOCABULARY_BULK_ENTRY_LIMIT } from "@/lib/vocabulary/mutations";
import { editPracticePhrase, readPracticePhrase } from "@/lib/vocabulary/edit-practice-phrase";
import { changePracticeMeaning, meaningVersion, type MeaningAction } from "@/lib/vocabulary/meaning-selection";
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
const pageFilters = {
  category: category.optional(), limit,
  sourceType: z.enum(["catalog", "custom"]).optional(),
  mechanism: z.enum(Object.keys(CONNECTED_SPEECH_MECHANISMS) as ConnectedSpeechMechanism[]).optional(),
  sort: z.enum(["added_asc", "added_desc"]).optional(),
  timeGroup: z.enum(PRACTICE_TIME_BUCKETS).optional(),
  timeZone: z.string().trim().min(1).max(64).optional(),
};
const pageCursor = { phraseId: id, addedAt: timestamp, updatedAt: timestamp.optional(), filters: z.string().max(512).optional() };
const listInput = z.strictObject({ ...pageFilters, cursor: z.strictObject(pageCursor).optional() });
const searchInput = z.strictObject({
  ...pageFilters, query: searchQuery,
  cursor: z.strictObject({ ...pageCursor, rank: z.number().int().min(0).max(2), query: searchQuery,
    category: z.enum([...VOCABULARY_CATEGORIES, "all"]) }).optional(),
});
const filterHelp = "Filter by category, sourceType, mechanism or timeGroup (local calendar, IANA timeZone, default UTC). Set sort for Practice order by updatedAt. Pass nextCursor with the same filters and query.";
const version = z.string().regex(/^[a-f0-9]{64}$/u);
const meaningTarget = { phraseId: id, meaningId: z.string().min(1).max(140), version };
const selection = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const editSchema = z.strictObject({
  phraseId: id,
  activeVersion: version.optional(),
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
  async function pageResult(args: z.infer<typeof listInput> | z.infer<typeof searchInput>) {
    const { category, sourceType, mechanism, sort, timeGroup, timeZone = "UTC", cursor } = args;
    let range;
    try {
      range = timeGroup ? practiceDateRange(timeGroup, timeZone) : {};
    } catch (error) {
      if (error instanceof RangeError) return fail("Use a valid IANA timeZone such as Europe/Zagreb.");
      throw error;
    }
    const filters = JSON.stringify([category, sourceType, mechanism, sort, timeGroup, timeZone, range]);
    // Accept old cursors for the original unfiltered ordering only.
    if (cursor && (cursor.filters !== undefined || sourceType || mechanism || sort || timeGroup)
        && cursor.filters !== filters) return fail("Use nextCursor with the same filters or restart the list.");
    try {
      const page = "query" in args
        ? await repo.searchPage(subject, { ...args, ...range, practice: true })
        : await repo.listPage(subject, { ...args, ...range });
      return result({ ...page, entries: page.entries.map(present),
        nextCursor: page.nextCursor && { ...page.nextCursor, filters } });
    } catch (error) {
      if (error instanceof VocabularyRepositoryError && error.code === "invalid_target") {
        return fail("Use nextCursor with the same query and filters, or restart the list.");
      }
      throw error;
    }
  }

  server.registerTool("list_phrases", {
    description: "List your vocabulary newest first. " + filterHelp,
    annotations: read, inputSchema: listInput,
  }, pageResult);

  server.registerTool("search_phrases", {
    description: "Search saved phrases by text, translation, context, pattern or IPA. Exact text and translations come first. Use get_phrase for all meanings. " + filterHelp,
    annotations: read, inputSchema: searchInput,
  }, pageResult);

  async function phraseResult(input: Parameters<typeof readPhraseDetail>[2]) {
    const detail = await readPhraseDetail(db, subject, input);
    return detail ? result({ ...detail, hasMore: detail.nextCursor !== null }) : fail("Phrase not found.");
  }

  server.registerTool("get_phrase", {
    description: "Read the Practice translation, context, analysis, meanings and example count of a saved phrase. Pass nextCursor as cursor with the same phraseId for more meanings. Use a meaning's id and version to select or delete it. Use activeVersion to rename the phrase or hide its translation.",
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

  async function editText(text: string, { phraseId, activeVersion, meaningId, translation, context }: z.infer<typeof editSchema>) {
    if (meaningId) return fail("With text, edit the displayed translation only. Omit meaningId.");
    const current = await readPracticePhrase(db, subject, phraseId);
    if (!current || current.status === "pick") return fail("Phrase not found.");
    // Older clients can still rename a custom phrase by sending just its ID and text.
    const needsVersion = current.source_type === "preset" || translation !== undefined || context !== undefined;
    if ((needsVersion || activeVersion) && activeVersion !== await meaningVersion(current.selection_snapshot)) {
      return fail("Read get_phrase again and pass its current activeVersion with text.");
    }
    if (context !== undefined && !translation && !current.translation) return fail("Supply a translation for this context.");
    const savedId = await editPracticePhrase(db, subject, current, {
      text: text.normalize("NFC").replace(/\s+/gu, " "),
      translation: translation?.normalize("NFC").replace(/\s+/gu, " ") ?? current.translation,
      context: context?.normalize("NFC").replace(/\r\n?/gu, "\n"),
    });
    return savedId ? phraseResult({ phraseId: savedId }) : fail("Phrase or translation already exists or changed. Refresh get_phrase.");
  }

  server.registerTool("update_phrases", {
    description: "Edit one saved phrase. To rename, pass text and activeVersion from get_phrase. Optionally edit the displayed translation and context together. Renaming a catalog phrase moves your progress, meanings and links to a personal copy. Use the returned phraseId from then on. Without text, supply translation to add a meaning, or meaningId with translation and/or context to edit a specific meaning.",
    annotations: write, inputSchema: editSchema,
  }, async input => {
    if (input.text) return editText(input.text, input);
    const { phraseId, activeVersion, meaningId, translation, context } = input;
    if (activeVersion) return fail("Use activeVersion with text to edit the displayed translation.");
    const entry = await repo.getEntry(subject, phraseId);
    if (!entry) return fail("Phrase not found.");
    if (meaningId) {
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
