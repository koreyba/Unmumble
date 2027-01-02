import { learningLanguage } from "@/lib/learning-context";
import { languages } from "@/lib/learning-language";
import { z } from "zod";
import { CONNECTED_SPEECH_MECHANISMS, type ConnectedSpeechMechanism } from "@/lib/catalog/connected-speech-catalog";
import { PRACTICE_TIME_BUCKETS } from "@/lib/practice-time-groups";
import { practiceDateRange } from "@/lib/vocabulary/page-filters";
import {
  isVocabularyStoredTimestamp, scopedLegacyMeaningId, VOCABULARY_CATEGORIES, VOCABULARY_LIMITS, type VocabularyCategory,
} from "@/lib/vocabulary/contracts";
import { executeStateChange } from "@/lib/vocabulary/change-state";
import { createVocabularyMutationPlanner, VOCABULARY_BULK_ENTRY_LIMIT } from "@/lib/vocabulary/mutations";
import { editPracticePhrase, readPracticePhrase } from "@/lib/vocabulary/edit-practice-phrase";
import { changePracticeMeaning, meaningVersion } from "@/lib/vocabulary/meaning-selection";
import { createVocabularyRepository, VOCABULARY_SEARCH_MAX_QUERY_CHARACTERS } from "@/lib/vocabulary/repository";
import { defineTool, type ToolContext } from "./define";
import { fail, result } from "./result";
import { importPhrases, importSchema } from "./import";
import { readCard, readCardPage } from "./cards";

const read = { readOnlyHint: true, openWorldHint: false };
const safeWrite = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const destructiveWrite = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
const id = z.string().trim().min(1).max(120);
const meaningIdSchema = z.string().min(1).max(140);
const phraseIds = z.array(id).min(1).max(VOCABULARY_BULK_ENTRY_LIMIT);
const limit = z.number().int().min(1).max(VOCABULARY_LIMITS.readEntries).optional();
const category = z.enum(VOCABULARY_CATEGORIES);
const searchQuery = z.string().trim().min(1).max(VOCABULARY_SEARCH_MAX_QUERY_CHARACTERS);
const timestamp = z.string().max(64).refine(isVocabularyStoredTimestamp);
const version = z.string().regex(/^[a-f0-9]{64}$/u);

const listInput = z.strictObject({
  query: searchQuery.optional().describe("Literal text to search in phrase text, translation, context, pattern or IPA (1–240 chars). Omit to list cards newest first."),
  category: category.optional().describe("Filter by learning stage: to_learn, learning or learned."),
  sourceType: z.enum(["catalog", "custom"]).optional().describe("Filter by card origin: catalog or custom."),
  mechanism: z.enum(Object.keys(CONNECTED_SPEECH_MECHANISMS) as ConnectedSpeechMechanism[]).optional().describe("Filter by connected speech mechanism."),
  sort: z.enum(["added_asc", "added_desc"]).optional().describe("Queue order by updatedAt: added_asc (oldest first) or added_desc (newest first). Omit to sort by addedAt newest first."),
  timeGroup: z.enum(PRACTICE_TIME_BUCKETS).optional().describe("Filter by local calendar bucket: today, last_7_days, last_30_days or earlier."),
  timeZone: z.string().trim().min(1).max(64).optional().describe("IANA timezone for timeGroup (e.g. Europe/Zagreb). Defaults to UTC."),
  limit: limit.describe(`Maximum cards to return (1–${VOCABULARY_LIMITS.readEntries}, default 10).`),
  cursor: z.strictObject({
    phraseId: id.describe("phraseId of the last card on the previous page."),
    addedAt: timestamp.describe("addedAt timestamp of the last card on the previous page."),
    updatedAt: timestamp.optional().describe("updatedAt timestamp of the last card (present when sort is set)."),
    filters: z.string().max(512).optional().describe("Serialized filter token from nextCursor."),
    rank: z.number().int().min(0).max(2).optional().describe("Search match rank from nextCursor (0 exact text, 1 exact translation, 2 partial)."),
    query: searchQuery.optional().describe("Normalized search query from nextCursor."),
    category: z.enum([...VOCABULARY_CATEGORIES, "all"]).optional().describe("Category filter from nextCursor (or 'all')."),
  }).optional().describe("Pass nextCursor from the previous page unchanged with the same query and filters."),
});

const getPhraseInput = z.strictObject({
  phraseId: id.describe("Saved phrase ID from list_phrases, add_phrases or get_review_candidates."),
});

const deleteMeaningInput = z.strictObject({
  phraseId: id.describe("Saved phrase ID."),
  meaningId: meaningIdSchema.describe("meaningTarget.meaningId from a fresh get_phrase result."),
  version: version.describe("meaningTarget.version from a fresh get_phrase result."),
});

const movePhrasesInput = z.strictObject({
  phraseIds: phraseIds.describe(`Saved phrase IDs to move (1–${VOCABULARY_BULK_ENTRY_LIMIT}).`),
  category: category.describe("Destination learning stage: to_learn, learning or learned."),
});

const deletePhrasesInput = z.strictObject({
  phraseIds: phraseIds.describe(`Saved phrase IDs to delete or remove (1–${VOCABULARY_BULK_ENTRY_LIMIT}).`),
});

const editSchema = z.strictObject({
  phraseId: id.describe("Saved phrase ID to edit."),
  activeVersion: version.optional().describe("Current activeVersion from get_phrase. Required with text for catalog cards or when also changing translation or context."),
  text: z.string().trim().min(1).max(VOCABULARY_LIMITS.entryTextCharacters).optional().describe(`New phrase wording (1–${VOCABULARY_LIMITS.entryTextCharacters} chars). Omit when editing a translation in place by meaningId.`),
  meaningId: meaningIdSchema.optional().describe("meaningId (activeMeaningId from get_phrase) to edit in place. Omit when passing text."),
  translation: z.string().trim().min(1).max(VOCABULARY_LIMITS.meaningCharacters).optional().describe(`Replacement translation text (1–${VOCABULARY_LIMITS.meaningCharacters} chars).`),
  context: z.string().trim().max(VOCABULARY_LIMITS.contextCharacters).optional().describe(`Replacement example sentence (up to ${VOCABULARY_LIMITS.contextCharacters} chars; empty string clears it).`),
});

// Only advertise filters and edits available for this course. Reuse schemas
// across requests so a tool call never rebuilds the validators.
const plainListInput = listInput.omit({ mechanism: true }).extend({
  query: searchQuery.optional().describe("Literal text to search in phrase text, translation or context (1–240 chars). Omit to list cards newest first."),
});
const personalListInput = plainListInput.omit({ sourceType: true });
const personalEditInput = editSchema.extend({
  activeVersion: version.optional().describe("Current activeVersion from get_phrase. Required when renaming and changing translation or context together."),
});

export function vocabularyTools({ db, user, origin }: Pick<ToolContext, "db" | "user"> & { origin?: string }) {
  const { catalog, connectedSpeech } = languages[learningLanguage()];
  const searchFields = connectedSpeech ? "text, translation, context, pattern or IPA" : "text, translation or context";
  const subject = user.subject;
  const repo = createVocabularyRepository(db);
  const planner = createVocabularyMutationPlanner(db);

  async function pageResult(args: z.infer<typeof listInput>) {
    const { category, sourceType, mechanism, sort, timeGroup, timeZone = "UTC", cursor } = args;
    let range;
    try {
      range = timeGroup ? practiceDateRange(timeGroup, timeZone) : {};
    } catch (error) {
      if (error instanceof RangeError) return fail("Use a valid IANA timeZone such as Europe/Zagreb.");
      throw error;
    }
    const filters = JSON.stringify([category, sourceType, mechanism, sort, timeGroup, timeZone, range]);
    const normalizedQuery = args.query?.normalize("NFC").replace(/\s+/gu, " ");
    if (cursor) {
      // Accept old cursors for the original unfiltered ordering only.
      if ((cursor.filters !== undefined || sourceType || mechanism || sort || timeGroup) && cursor.filters !== filters) {
        return fail("Use nextCursor with the same filters or restart the list.");
      }
      if (sort && !cursor.updatedAt) {
        return fail("Use nextCursor with the same sort order, or restart the list.");
      }
      if (normalizedQuery !== undefined) {
        if (cursor.rank === undefined || cursor.query !== normalizedQuery || cursor.category !== (category ?? "all")) {
          return fail("Use nextCursor with the same query and filters, or restart the list.");
        }
      } else if (cursor.query !== undefined || cursor.rank !== undefined) {
        return fail("Use nextCursor with the same query and filters, or restart the list.");
      }
    }
    const page = await readCardPage(db, subject, { ...args, ...range });
    return result({ ...page, nextCursor: page.nextCursor && { ...page.nextCursor, filters } });
  }

  async function phraseResult(phraseId: string) {
    const detail = await readCard(db, subject, phraseId);
    return detail ? result(detail) : fail("Phrase not found.");
  }

  async function change(ids: string[], destination: VocabularyCategory | "removed") {
    const entries = [];
    for (const phraseId of new Set(ids)) {
      const entry = await repo.getEntry(subject, phraseId);
      if (!entry) return fail("Phrase not found. Refresh your vocabulary.");
      entries.push({ phraseId, text: entry.text, sourceType: entry.sourceType, expectedStoredStatus: entry.status });
    }
    const plan = await planner.planChangeState(subject, { entries, destination });
    if (!await executeStateChange(db, plan)) return fail("Vocabulary changed. Refresh before retrying.");
    return result({ entries: plan.canonicalResult.entries });
  }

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
    return savedId ? phraseResult(savedId) : fail("Phrase or translation already exists or changed. Refresh get_phrase.");
  }

  async function updatePhrase(input: z.infer<typeof editSchema>) {
    if (input.text) return editText(input.text, input);
    const { phraseId, activeVersion, meaningId, translation, context } = input;
    if (activeVersion) return fail("Use activeVersion with text to edit the displayed translation.");
    if (!meaningId) {
      return fail("Supply text to rename the card, or meaningId (from get_phrase) with translation or context to edit a translation in place. Use add_phrases to create a new card.");
    }
    if (!translation && context === undefined) return fail("Supply a translation or context.");
    const entry = await readPracticePhrase(db, subject, phraseId);
    if (!entry || entry.status === "pick") return fail("Phrase not found.");
    let savedId = phraseId;
    const key = meaningId === "legacy" ? scopedLegacyMeaningId(phraseId) : meaningId;
    const activeId = entry.meaning_id ?? (entry.source_type === "custom" && entry.translation
      ? scopedLegacyMeaningId(phraseId) : null);
    if (key === activeId) {
      const edited = await editPracticePhrase(db, subject, entry, {
        text: entry.text, translation: translation?.normalize("NFC").replace(/\s+/gu, " ") ?? entry.translation,
        context: context?.normalize("NFC").replace(/\r\n?/gu, "\n"),
      });
      if (!edited) return fail("Meaning changed or already exists.");
      savedId = edited;
    } else {
      // Legacy cards can still have other personal meanings, including hidden ones.
      const current = await repo.getEntryForMeaning(subject, key);
      if (current?.phraseId !== phraseId) return fail("This translation is shared or unavailable. To replace it, pass text and activeVersion from get_phrase with the new translation.");
      const selected = current.selectedMeaning;
      const plan = await planner.planUpdateMeaning(subject, {
        phraseId, meaningId: key, translation: translation || selected.translation, context,
        expectedTranslation: selected.translation, expectedContext: selected.context,
      });
      const changes = await db.batch(plan.statements);
      if (!changes.at(-1)?.meta.changes) return fail("Meaning changed or already exists.");
    }
    return phraseResult(savedId);
  }

  return [defineTool({
    name: "list_phrases",
    description: `List or search saved cards (one translation and context per card). Omit query to list newest first; pass query to search ${searchFields} with exact matches ranked first. Hidden/cleared translations do not match. The same text can have multiple phraseIds.`,
    annotations: read, inputSchema: connectedSpeech ? listInput : catalog ? plainListInput : personalListInput,
    run: pageResult,
  }), defineTool({
    name: "get_phrase",
    description: `Read one saved card's translation, context,${connectedSpeech ? " catalog analysis," : ""} example count and compact FSRS practice summary (or null if never practiced; retrievability is placeholder 0.9 until the second session starts FSRS-6). Returns activeVersion for update_phrase and meaningTarget for delete_meaning.`,
    annotations: read,
    inputSchema: getPhraseInput,
    run: ({ phraseId }) => phraseResult(phraseId),
  }), defineTool({
    name: "get_vocabulary_stats",
    description: `Count your saved cards by category (to_learn, learning, learned)${catalog ? " and source (catalog, custom), including source counts within each category" : ""}.`,
    annotations: read, inputSchema: z.object({}),
    run: async () => result(await repo.getStats(subject)),
  }), defineTool({
    name: "delete_meaning",
    description: `Permanently delete a card's personal translation and context, leaving the card blank and blocking automatic re-translation. Pass phraseId and meaningTarget from a fresh get_phrase result.${catalog ? " Shared catalog translations cannot be deleted." : ""}`,
    annotations: destructiveWrite, inputSchema: deleteMeaningInput,
    async run({ phraseId, meaningId, version }) {
      if (!await changePracticeMeaning(db, subject, phraseId, { action: "delete", meaningId, version })) {
        return fail("Phrase or meaning unavailable, shared or changed. Read get_phrase again before retrying.");
      }
      return phraseResult(phraseId);
    },
  }), defineTool({
    name: "add_phrases",
    description: "Save 1–100 phrases with optional translation and context per row (default category: to_learn). Each distinct translation gets its own phraseId; matching comma-separated variants reuse the existing card and progress. DeepL translates missing meanings by context unless manually cleared. Check zero-based rows for errors, translationPending and warnings (context_conflict keeps the earlier example; context_not_saved means the example could not be saved without a translation).",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    inputSchema: z.object(importSchema),
    run: async ({ phrases, category }) => result(await importPhrases(db, user, phrases, category, origin)),
  }), defineTool({
    name: "move_phrases",
    description: "Move up to 10 saved cards to a learning category (to_learn, learning or learned). Safe and reversible.",
    annotations: safeWrite, inputSchema: movePhrasesInput,
    run: ({ phraseIds, category }) => change(phraseIds, category),
  }), defineTool({
    name: "delete_phrases",
    description: `Permanently delete up to 10 personal cards${catalog ? ", or remove catalog cards from your list (the shared catalog entry remains)" : ""}.`,
    annotations: destructiveWrite, inputSchema: deletePhrasesInput,
    run: ({ phraseIds }) => change(phraseIds, "removed"),
  }), defineTool({
    name: "update_phrase",
    description: `Edit one saved card. Pass text (plus activeVersion from get_phrase) to rename the phrase and optionally update its displayed translation and context.${catalog ? " Renaming a catalog card moves your progress, meanings and links to a personal copy and returns the new phraseId." : ""} Or omit text and pass meaningId (from get_phrase) with translation and/or context to edit that translation in place. Use add_phrases to create a separate card for another translation.`,
    annotations: destructiveWrite, inputSchema: catalog ? editSchema : personalEditInput,
    run: updatePhrase,
  })];
}
