import { languageFilter, learningLanguage } from "@/lib/learning-context";
import { languages } from "@/lib/learning-language";
import { vocabularyKey } from "@/lib/vocabulary/visibility";
import { z } from "zod";
import { defineTool, type ToolContext } from "./define";
import { fail, result } from "./result";
import { activationGuard } from "@/lib/vocabulary/activation-guard";
import { mapCatalogRows, type CatalogAnalysis, type CatalogProjectionRow } from "@/lib/catalog/catalog-api";
import {
  CONNECTED_SPEECH_MECHANISMS, PRACTICE_FORMATS, type ConnectedSpeechMechanism, type PracticeFormat,
} from "@/lib/catalog/connected-speech-catalog";
import {
  VOCABULARY_CATEGORIES, VOCABULARY_LIMITS, vocabularyCategoryFromStatus, vocabularyStatusForCategory,
  type VocabularyStatus,
} from "@/lib/vocabulary/contracts";

const phraseId = z.string().trim().min(1).max(120);
const format = z.enum(Object.keys(PRACTICE_FORMATS) as PracticeFormat[]);
const mechanism = z.enum(Object.keys(CONNECTED_SPEECH_MECHANISMS) as ConnectedSpeechMechanism[]);
const category = z.enum([...VOCABULARY_CATEGORIES, "saved", "unsaved"]);
const query = z.string().trim().min(1).max(VOCABULARY_LIMITS.entryTextCharacters);
const filters = {
  query: query.optional().describe(`Literal text to match against phrase text, pattern, IPA or search queries (1–${VOCABULARY_LIMITS.entryTextCharacters} chars).`),
  format: format.optional().describe("Filter by catalog format: atom, lexicon or stack."),
  mechanism: mechanism.optional().describe("Filter by connected speech mechanism."),
  category: category.optional().describe("Filter by your status: saved, unsaved, to_learn, learning or learned."),
};
// Use exactly the same fields for the request and its continuation.
const listingSchema = <T extends z.ZodRawShape>(filters: T) => z.strictObject({
  ...filters,
  limit: z.number().int().min(1).max(VOCABULARY_LIMITS.readEntries).optional()
    .describe(`Maximum catalog cards to return (1–${VOCABULARY_LIMITS.readEntries}, default ${VOCABULARY_LIMITS.readEntries}).`),
  cursor: z.strictObject({
    ...filters,
    section: z.number().int().min(1).max(3).describe("Catalog section number from nextCursor."),
    rank: z.number().int().describe("Catalog rank from nextCursor."),
    phraseId: phraseId.describe("phraseId of the last catalog card on the previous page."),
  }).optional().describe("Pass nextCursor from the previous page unchanged with the same filters."),
});

const listing = listingSchema(filters);
const plainListing = listingSchema({
  query: query.optional().describe("Literal text to find in the phrase."),
  category: filters.category,
});
type ListInput = z.infer<typeof listing>;

// Plain catalogs repeat the phrase in pattern and searchQuery and have no IPA.
export function toolAnalysis(analysis: CatalogAnalysis | null) {
  if (!analysis || languages[learningLanguage()].connectedSpeech) return analysis;
  return { kind: analysis.kind, rank: analysis.rank };
}

type CatalogRow = CatalogProjectionRow & {
  section: number;
  analysis_rank: number;
  status: VocabularyStatus | "pick";
};

// Browsing and saving must agree about which IDs are in the public catalog.
const activeCatalog = () => `
  FROM catalog_phrase_analysis AS a JOIN phrases AS p ON p.id = a.phrase_id
  WHERE a.active = 1 AND ${languageFilter("p")} AND p.source_type = 'preset' AND p.owner_id IS NULL
`;

function catalogFilters({ query, format, mechanism, category, cursor }: ListInput, connectedSpeech: boolean) {
  const conditions: string[] = [];
  const values: (string | number)[] = [];
  if (format) {
    conditions.push("analysis_kind = ?");
    values.push(format);
  }
  if (mechanism) {
    conditions.push("EXISTS (SELECT 1 FROM phrase_mechanisms WHERE phrase_id = cards.id AND mechanism = ?)");
    values.push(mechanism);
  }
  if (category === "unsaved") conditions.push("status = 'pick'");
  else if (category === "saved") conditions.push("status <> 'pick'");
  else if (category === "learned") conditions.push("status IN ('learnt', 'learned')");
  else if (category) {
    conditions.push("status = ?");
    values.push(vocabularyStatusForCategory(category));
  }
  if (query && !connectedSpeech) {
    conditions.push("instr(text_key, ?)");
    values.push(vocabularyKey(query));
  } else if (query) {
    const fields = ["text", "analysis_pattern", "analysis_ipa", "analysis_search_query", "analysis_alternate_query"];
    conditions.push("(" + fields.map(field => `instr(lower(${field}), lower(?))`).join(" OR ") + ")");
    const needle = query.normalize("NFC").replace(/\s+/gu, " ");
    values.push(...fields.map(() => needle));
  }
  if (cursor) {
    conditions.push("(section, analysis_rank, id) > (?, ?, ?)");
    values.push(cursor.section, cursor.rank, cursor.phraseId);
  }
  return { where: conditions.length ? "WHERE " + conditions.join(" AND ") : "", values };
}

async function listCatalog(db: D1Database, subject: string, input: ListInput) {
  const { limit = VOCABULARY_LIMITS.readEntries, cursor, ...current } = input;
  if (cursor && (cursor.query !== current.query || cursor.format !== current.format ||
      cursor.mechanism !== current.mechanism || cursor.category !== current.category)) {
    return fail("Use nextCursor with the same catalog filters, or restart the search.");
  }

  const { connectedSpeech } = languages[learningLanguage()];
  const { where, values } = catalogFilters(input, connectedSpeech);
  const mechanisms = connectedSpeech
    ? "(SELECT json_group_array(json_array(mechanism, display_order)) FROM phrase_mechanisms WHERE phrase_id = cards.id)"
    : "NULL";
  const { results } = await db.prepare(`
    WITH cards AS (
      SELECT p.id, p.text, ${!connectedSpeech && input.query ? "p.text_key," : ""}
             a.kind AS analysis_kind, a.rank AS analysis_rank, a.pattern AS analysis_pattern,
             a.ipa AS analysis_ipa, a.search_query AS analysis_search_query, a.alternate_query AS analysis_alternate_query,
             CASE a.kind WHEN 'atom' THEN 1 WHEN 'lexicon' THEN 2 ELSE 3 END AS section,
             COALESCE((SELECT status FROM phrase_progress WHERE user_id = ? AND phrase_id = p.id), 'pick') AS status
      ${activeCatalog()}
    )
    SELECT cards.*, ${mechanisms} AS mechanisms_json
    FROM cards
    ${where}
    ORDER BY section, analysis_rank, id LIMIT ?
  `).bind(subject, ...values, limit + 1).all<CatalogRow>();
  const entries = results.slice(0, limit).flatMap(row => mapCatalogRows([row]).map(({ id, analysis, ...card }) => ({
    phraseId: id, ...card, analysis: toolAnalysis(analysis),
    category: row.status === "pick" ? "unsaved" : vocabularyCategoryFromStatus(row.status),
  })));
  const last = results[limit - 1];
  const nextCursor = results.length > limit
    ? { ...current, section: last.section, rank: last.analysis_rank, phraseId: last.id }
    : null;
  return result({ entries, hasMore: nextCursor !== null, nextCursor });
}

export function catalogTools({ db, user: { subject } }: Pick<ToolContext, "db" | "user">) {
  const { connectedSpeech } = languages[learningLanguage()];
  return [defineTool({
    name: "list_catalog",
    description: (connectedSpeech
      ? "Browse the active Connected Speech catalog with pronunciation details and your saved status. Pass query to search by words, pattern or IPA."
      : "Browse the phrase catalog with your saved status. Pass query to search by phrase text.")
      + " Use phraseId with add_catalog_phrase to save a card.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: connectedSpeech ? listing : plainListing,
    run: input => listCatalog(db, subject, input),
  }), defineTool({
    name: "add_catalog_phrase",
    description: "Save an active catalog card using its exact phraseId from list_catalog (default category: to_learn). Existing cards keep their category, queue position and translation. Rejected if another saved card already covers the same translation; use list_phrases with query to find it.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: z.strictObject({
      phraseId: phraseId.describe("Exact catalog phraseId from list_catalog."),
      category: z.enum(VOCABULARY_CATEGORIES).optional().describe("Destination learning stage for a newly saved card (default to_learn)."),
    }),
    async run({ phraseId, category = "to_learn" }) {
      const row = await db.prepare(`
        SELECT p.text, (SELECT status FROM phrase_progress WHERE user_id = ? AND phrase_id = p.id) AS status
        ${activeCatalog()} AND p.id = ?
      `).bind(subject, phraseId).first<{ text: string; status: VocabularyStatus | "pick" | null }>();
      if (!row) return fail("Active catalog phrase not found. Refresh list_catalog.");
      if (row.status && row.status !== "pick") {
        return result({ phraseId, text: row.text, added: false, category: vocabularyCategoryFromStatus(row.status) });
      }
      const guard = await activationGuard(db, subject, phraseId, row.text);
      if (!guard) return fail("Card already saved or changed. Check list_phrases before retrying.");
      const now = new Date().toISOString();
      const change = await db.prepare(`
        INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
        SELECT ?, p.id, ?, ?, ? ${activeCatalog()} AND p.id = ? AND ${guard.sql}
        ON CONFLICT(user_id, phrase_id) DO UPDATE SET
          status = excluded.status, created_at = excluded.created_at, updated_at = excluded.updated_at
        WHERE phrase_progress.status = 'pick'
      `).bind(subject, vocabularyStatusForCategory(category), now, now, phraseId, ...guard.bindings).run();
      if (!change.meta.changes) return fail("Card changed. Refresh list_catalog.");
      return result({ phraseId, text: row.text, added: true, category });
    },
  })];
}
