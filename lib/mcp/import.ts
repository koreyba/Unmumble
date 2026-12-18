import { z } from "zod";
import { DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";
import { AUTHENTICATED_USER_HEADER, encodeUserContext, type AuthenticatedUser } from "@/lib/user-context";
import {
  normalizeVocabularyMeaning, normalizeVocabularyTarget, VOCABULARY_CATEGORIES, VOCABULARY_LIMITS,
  type VocabularyCategory,
} from "@/lib/vocabulary/contracts";
import { getImportTargets, type ImportTarget } from "@/lib/vocabulary/import-targets";
import { createVocabularyMutationPlanner, VOCABULARY_BULK_ENTRY_LIMIT } from "@/lib/vocabulary/mutations";

const phrase = z.strictObject({
  text: z.string().trim().min(1).max(VOCABULARY_LIMITS.entryTextCharacters),
  translation: z.string().trim().max(VOCABULARY_LIMITS.meaningCharacters).optional(),
  context: z.string().trim().max(VOCABULARY_LIMITS.contextCharacters).optional(),
});

// Keep row errors local so a single invalid entry cannot reject a whole import.
export const importSchema = {
  phrases: z.array(phrase.catch({ text: "" })).min(1).max(100),
  category: z.enum(VOCABULARY_CATEGORIES).optional(),
};
type Entry = z.infer<typeof phrase>;
type Row = { index: number; status: "added" | "existing" | "error"; phraseId?: string;
  translationPending?: boolean; warning?: "context_conflict" | "context_not_saved"; error?: string };

const DEEPL_BATCH_SIZE = 50;
const MAX_DEEPL_REQUESTS = 10;
const TRANSLATION_BUDGET_MS = 8_000;

function cleanContext(value = "") {
  return value.normalize("NFC").trim().replace(/\r\n?/gu, "\n");
}

async function translateMissing(db: D1Database, user: AuthenticatedUser, entries: Entry[]) {
  if (entries.every(row => row.translation)) return;
  const targets = await getImportTargets(db, user.subject, entries.map(row => row.text));
  // DeepL applies one context to every text in a request.
  const batches: { context: string; groups: Entry[][] }[] = [];
  for (const [context, rows] of Map.groupBy(entries, row => row.context ?? "")) {
    const missing: Entry[][] = [];
    for (const [key, group] of Map.groupBy(rows, row => normalizeVocabularyTarget(row.text))) {
      const target = targets.get(key);
      if (target?.cleared || target?.meanings.some(m => !context || cleanContext(m.context) === context)) continue;
      const supplied = group.find(row => row.translation)?.translation;
      // An empty string marks a pending translation, including batches over budget.
      for (const row of group) row.translation ||= supplied ?? "";
      if (!supplied) missing.push(group);
    }
    for (let i = 0; i < missing.length; i += DEEPL_BATCH_SIZE) {
      batches.push({ context, groups: missing.slice(i, i + DEEPL_BATCH_SIZE) });
    }
  }
  if (!batches.length) return;
  const request = new Request("https://unmumble.online/mcp", {
    headers: { [AUTHENTICATED_USER_HEADER]: encodeUserContext(user) },
  });
  const deadline = Promise.withResolvers<null>();
  const timer = setTimeout(() => deadline.resolve(null), TRANSLATION_BUDGET_MS);
  try {
    for (const { context, groups } of batches.slice(0, MAX_DEEPL_REQUESTS)) {
      const texts = groups.map(group => group[0].text);
      const translations = await Promise.race([
        translateEnglishToNativeLanguage(texts, context, { request }).catch(error => {
          if (!(error instanceof DeepLError)) throw error;
          return error.code === "not_configured" ? null : [];
        }),
        deadline.promise,
      ]);
      if (!translations) break;
      translations.forEach((translation, i) => {
        if (translation.length > VOCABULARY_LIMITS.meaningCharacters) return;
        for (const row of groups[i]) row.translation = translation;
      });
    }
  } finally {
    clearTimeout(timer);
  }
}

function contextWarning(row: Entry, saved: ImportTarget): Row["warning"] {
  if (!row.context) return;
  if (!row.translation && cleanContext(saved.untranslatedContext) === row.context) return;
  const key = normalizeVocabularyMeaning(row.translation);
  const matches = saved.meanings.filter(m => !key || normalizeVocabularyMeaning(m.translation) === key);
  if (matches.some(m => cleanContext(m.context) === row.context)) return;
  return key && matches.length ? "context_conflict" : "context_not_saved";
}

export async function importPhrases(
  db: D1Database, user: AuthenticatedUser, input: Entry[], category?: VocabularyCategory,
) {
  const planner = createVocabularyMutationPlanner(db);
  const rows: Row[] = [];
  const valid: number[] = [];
  const entries = input.map((entry, index) => {
    const text = entry.text.normalize("NFC").trim().replace(/\s+/gu, " ");
    if (text) valid.push(index);
    else rows[index] = { index, status: "error", error: "Invalid text, translation or context." };
    return { text, context: cleanContext(entry.context) || undefined, translation: entry.translation || undefined };
  });
  await translateMissing(db, user, valid.map(index => entries[index]));

  async function save(indices: number[]) {
    const group = indices.map(index => entries[index]);
    try {
      const texts = group.map(row => row.text);
      const automaticTranslationRows = indices.flatMap((index, i) => input[index].translation ? [] : [i]);
      const plan = await planner.planAddEntries(user.subject, { entries: group }, { automaticTranslationRows, category });
      await db.batch(plan.statements);
      // Verify the stored examples, including any conflicts with an earlier batch or concurrent edit.
      const saved = await getImportTargets(db, user.subject, texts, true);
      indices.forEach((index, i) => {
        const row = group[i];
        const target = saved.get(normalizeVocabularyTarget(row.text));
        const status = plan.canonicalResult.entries[i].state === "added" ? "added" : "existing";
        rows[index] = target
          ? { index, status, phraseId: target.phraseId, translationPending: !target.cleared && row.translation === "",
              warning: contextWarning(row, target) }
          : { index, status: "error", error: "Could not verify the saved phrase." };
      });
    } catch {
      if (indices.length > 1) {
        for (const index of indices) await save([index]);
      } else {
        const [index] = indices;
        rows[index] = { index, status: "error", error: "Could not save this phrase." };
      }
    }
  }

  // The planner uses eight SQL parameters per entry and accepts distinct texts.
  let group: number[] = [];
  const seen = new Set<string>();
  for (const index of valid) {
    const key = normalizeVocabularyTarget(entries[index].text);
    if (group.length === VOCABULARY_BULK_ENTRY_LIMIT || seen.has(key)) {
      await save(group);
      seen.clear();
      group = [];
    }
    group.push(index);
    seen.add(key);
  }
  if (group.length) await save(group);
  return {
    added: rows.filter(row => row.status === "added").length,
    existing: rows.filter(row => row.status === "existing").length,
    failed: rows.filter(row => row.status === "error").length,
    rows,
  };
}
