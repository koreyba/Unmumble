import { z } from "zod";
import { DeepLError, translateToNativeLanguage } from "@/lib/deepl";
import { AUTHENTICATED_USER_HEADER, encodeUserContext, type AuthenticatedUser } from "@/lib/user-context";
import {
  VOCABULARY_CATEGORIES, VOCABULARY_LIMITS,
  type VocabularyCategory,
} from "@/lib/vocabulary/contracts";
import { vocabularyKey } from "@/lib/vocabulary/visibility";
import { getImportTargets } from "@/lib/vocabulary/import-targets";
import { VOCABULARY_BULK_ENTRY_LIMIT } from "@/lib/vocabulary/mutations";
import { translationMatch } from "@/lib/vocabulary/card-match";
import { savePracticeCards } from "@/lib/vocabulary/practice-cards";

const phrase = z.strictObject({
  text: z.string().trim().min(1).max(VOCABULARY_LIMITS.entryTextCharacters)
    .describe(`Word or phrase to save in the active learning language (1–${VOCABULARY_LIMITS.entryTextCharacters} chars).`),
  translation: z.string().trim().max(VOCABULARY_LIMITS.meaningCharacters).optional()
    .describe(`Optional translation (up to ${VOCABULARY_LIMITS.meaningCharacters} chars). Omit to auto-translate with DeepL.`),
  context: z.string().trim().max(VOCABULARY_LIMITS.contextCharacters).optional()
    .describe(`Optional example sentence giving context for the translation (up to ${VOCABULARY_LIMITS.contextCharacters} chars).`),
});

// Keep row errors local so a single invalid entry cannot reject a whole import.
export const importSchema = {
  phrases: z.array(phrase.catch({ text: "" })).min(1).max(100)
    .describe("Phrases to import (1–100 items). Invalid rows fail locally without aborting the batch."),
  category: z.enum(VOCABULARY_CATEGORIES).optional()
    .describe("Destination learning stage for newly added cards (default to_learn). Existing cards keep their category."),
};
type Entry = z.infer<typeof phrase>;
type Row = { index: number; status: "added" | "existing" | "error"; phraseId?: string;
  translationPending?: boolean; warning?: "context_conflict" | "context_not_saved"; error?: string };

const DEEPL_BATCH_SIZE = 50;
const MAX_DEEPL_REQUESTS = 10;
export const TRANSLATION_BUDGET_MS = 8_000;

function cleanContext(value = "") {
  return value.normalize("NFC").trim().replace(/\r\n?/gu, "\n");
}

async function translateMissing(db: D1Database, user: AuthenticatedUser, entries: Entry[], origin: string) {
  if (entries.every(row => row.translation)) return;
  const targets = await getImportTargets(db, user.subject, entries.map(row => row.text));
  // DeepL applies one context to every text in a request.
  const batches: { context: string; groups: Entry[][] }[] = [];
  for (const [context, rows] of Map.groupBy(entries, row => row.context ?? "")) {
    const missing: Entry[][] = [];
    for (const [key, group] of Map.groupBy(rows, row => vocabularyKey(row.text))) {
      const cards = targets.get(key) ?? [];
      if (cards.some(card => card.cleared || (card.translation && (!context || cleanContext(card.context) === context)))) continue;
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
  const request = new Request(new URL("/mcp", origin), {
    headers: { [AUTHENTICATED_USER_HEADER]: encodeUserContext(user) },
  });
  const deadline = Promise.withResolvers<null>();
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
    deadline.resolve(null);
  }, TRANSLATION_BUDGET_MS);
  try {
    for (const { context, groups } of batches.slice(0, MAX_DEEPL_REQUESTS)) {
      const texts = groups.map(group => group[0].text);
      const translations = await Promise.race([
        translateToNativeLanguage(texts, context, { request, signal: controller.signal }).catch(error => {
          if (!(error instanceof DeepLError)) throw error;
          return error.code === "not_configured" || error.code === "unsupported_language" ? null : [];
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

function contextWarning(row: Entry, saved: { translation: string; context: string }): Row["warning"] {
  if (!row.context || cleanContext(saved.context) === row.context) return;
  return row.translation && translationMatch(row.translation, saved.translation) === "saved"
    ? "context_conflict" : "context_not_saved";
}

export async function importPhrases(
  db: D1Database, user: AuthenticatedUser, input: Entry[], category?: VocabularyCategory,
  origin = "https://unmumble.online",
) {
  const rows: Row[] = [];
  const valid: number[] = [];
  const entries = input.map((entry, index) => {
    const text = entry.text.normalize("NFC").trim().replace(/\s+/gu, " ");
    if (text) valid.push(index);
    else rows[index] = { index, status: "error", error: "Invalid text, translation or context." };
    return { text, context: cleanContext(entry.context) || undefined, translation: entry.translation || undefined };
  });
  await translateMissing(db, user, valid.map(index => entries[index]), origin);

  async function save(indices: number[]) {
    const group = indices.map(index => ({ ...entries[index], automatic: !input[index].translation, category }));
    try {
      const saved = await savePracticeCards(db, user.subject, group);
      indices.forEach((index, i) => {
        const row = group[i];
        const target = saved[i];
        rows[index] = target
          ? { index, status: target.created ? "added" : "existing", phraseId: target.phraseId,
              translationPending: !target.cleared && row.translation === "",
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

  // Resolve repeated spellings sequentially so each write sees earlier translations.
  let group: number[] = [];
  const seen = new Set<string>();
  for (const index of valid) {
    const key = vocabularyKey(entries[index].text);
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
