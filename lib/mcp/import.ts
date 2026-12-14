import { z } from "zod";
import { DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";
import { AUTHENTICATED_USER_HEADER, encodeUserContext, type AuthenticatedUser } from "@/lib/user-context";
import { normalizeVocabularyTarget, VOCABULARY_LIMITS } from "@/lib/vocabulary/contracts";
import { createVocabularyMutationPlanner, VOCABULARY_BULK_ENTRY_LIMIT } from "@/lib/vocabulary/mutations";
import { createVocabularyRepository } from "@/lib/vocabulary/repository";

const phrase = z.strictObject({
  text: z.string().trim().min(1).max(VOCABULARY_LIMITS.entryTextCharacters),
  translation: z.string().trim().max(VOCABULARY_LIMITS.meaningCharacters).optional(),
  context: z.string().trim().max(VOCABULARY_LIMITS.contextCharacters).optional(),
});

// Keep row errors local so a single invalid entry cannot reject a whole import.
export const importSchema = { phrases: z.array(phrase.catch({ text: "" })).min(1).max(100) };
type Entry = z.infer<typeof phrase>;
type Row = { index: number; status: "added" | "existing" | "error"; phraseId?: string;
  translationPending?: boolean; error?: string };

async function translateMissing(db: D1Database, user: AuthenticatedUser, entries: Entry[]) {
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = normalizeVocabularyTarget(entry.text);
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  const missing = [...groups.values()].filter(group => !group.some(row => row.translation)).map(group => group[0]);
  if (!missing.length) return;
  const request = new Request("https://unmumble.online/mcp", {
    headers: { [AUTHENTICATED_USER_HEADER]: encodeUserContext(user) },
  });
  for (let start = 0; start < missing.length; start += 50) {
    const group = missing.slice(start, start + 50);
    const saved = await db.prepare(`
      SELECT text FROM phrases p
      WHERE p.text COLLATE NOCASE IN (${group.map(() => "?").join(",")})
        AND (source_type = 'preset' OR owner_id = ?)
        AND (translation <> '' OR EXISTS (
          SELECT 1 FROM phrase_meanings m WHERE m.phrase_id = p.id AND m.user_id = ?
        ))
    `).bind(...group.map(row => row.text), user.subject, user.subject).all<{ text: string }>();
    const known = new Set(saved.results.map(row => normalizeVocabularyTarget(row.text)));
    const needed = group.filter(row => !known.has(normalizeVocabularyTarget(row.text)));
    if (!needed.length) continue;
    try {
      const translations = await translateEnglishToNativeLanguage(needed.map(row => row.text), "", { request });
      needed.forEach((row, i) => {
        row.translation = translations[i].length <= VOCABULARY_LIMITS.meaningCharacters ? translations[i] : "";
      });
    } catch (error) {
      if (!(error instanceof DeepLError)) throw error;
      needed.forEach(row => { row.translation = ""; });
    }
  }
  for (const row of missing) {
    if (row.translation === undefined) continue;
    for (const duplicate of groups.get(normalizeVocabularyTarget(row.text)) ?? []) {
      duplicate.translation = row.translation;
    }
  }
}

export async function importPhrases(db: D1Database, user: AuthenticatedUser, entries: Entry[]) {
  const planner = createVocabularyMutationPlanner(db);
  const repo = createVocabularyRepository(db);
  const rows: Row[] = [];
  const valid: number[] = [];
  entries.forEach((entry, index) => {
    entry.text = entry.text.normalize("NFC").replace(/\s+/gu, " ");
    if (entry.text) valid.push(index);
    else rows[index] = { index, status: "error", error: "Invalid text, translation or context." };
  });
  await translateMissing(db, user, valid.map(index => entries[index]));

  async function save(indices: number[]) {
    const group = indices.map(index => entries[index]);
    try {
      const plan = await planner.planAddEntries(user.subject, { entries: group });
      await db.batch(plan.statements);
      const targets = await repo.getStateTargets(user.subject, group.map(row => row.text));
      const ids = new Map(targets.map(row => [normalizeVocabularyTarget(row.text), row.phraseId]));
      indices.forEach((index, i) => {
        const phraseId = ids.get(normalizeVocabularyTarget(group[i].text));
        const status = plan.canonicalResult.entries[i].state === "added" ? "added" : "existing";
        rows[index] = phraseId
          ? { index, status, phraseId, translationPending: group[i].translation === "" }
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
