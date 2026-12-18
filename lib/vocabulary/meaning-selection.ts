import { scopedLegacyMeaningId, VOCABULARY_LEGACY_MEANING_ID, type VocabularyEntry } from "./contracts.ts";
import { personalMeaningJoin, practiceMeaningId } from "./edit-practice-phrase.ts";

// The same bounded snapshot is read with get_phrase and checked again inside
// the write. It covers the learner, card and active selection on every page.
export const selectionSnapshot = `json_array(
  progress.user_id, p.id, p.source_type, p.text, p.translation, p.context,
  progress.status, progress.updated_at, progress.practice_meaning_id,
  fallback_meaning.id, fallback_meaning.translation, fallback_meaning.context,
  (SELECT COUNT(*) FROM phrase_meanings WHERE user_id = progress.user_id AND phrase_id = p.id)
)`;

type Target = { id: string; translation: string; context: string };

export async function meaningVersion(snapshot: string, target?: Target) {
  const values = target ? [snapshot, target.id, target.translation, target.context] : [snapshot];
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(values)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export type MeaningAction =
  | { action: "hide"; version: string }
  | { action: "select" | "delete"; meaningId: string; version: string };

type SelectionRow = {
  snapshot: string;
  source_type: VocabularyEntry["sourceType"];
  legacy_translation: string;
  legacy_context: string;
  active_personal_id: string | null;
  practice_meaning_id: string | null;
  target_id: string | null;
  target_translation: string | null;
  target_context: string | null;
};

const selectionQuery = `
  SELECT ${selectionSnapshot} AS snapshot, p.source_type, progress.practice_meaning_id,
         p.translation AS legacy_translation, p.context AS legacy_context,
         ${practiceMeaningId} AS active_personal_id,
         target.id AS target_id, target.translation AS target_translation, target.context AS target_context
  FROM phrases AS p
  JOIN phrase_progress AS progress ON progress.phrase_id = p.id AND progress.user_id = ?
  ${personalMeaningJoin}
  LEFT JOIN phrase_meanings AS target
    ON target.user_id = progress.user_id AND target.phrase_id = p.id AND target.id = ?
  WHERE p.id = ? AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
    AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
`;

function selectedId(row: SelectionRow, input: MeaningAction, legacyId: string) {
  // An empty selection suppresses automatic translations, including on reimport.
  if (input.action === "hide") return "";
  if (input.action === "select") {
    // The legacy translation already has priority on custom phrases.
    return input.meaningId === legacyId && row.source_type === "custom" ? null : input.meaningId;
  }
  const active = row.active_personal_id ?? (row.practice_meaning_id === "" ? null : legacyId);
  return active === input.meaningId ? "" : row.practice_meaning_id;
}

export async function changePracticeMeaning(
  db: D1Database, userId: string, phraseId: string, input: MeaningAction,
): Promise<boolean> {
  const meaningId = input.action === "hide" ? null : input.meaningId;
  const args = [userId, userId, meaningId, phraseId];
  const row = await db.prepare(selectionQuery).bind(...args).first<SelectionRow>();
  if (!row) return false;

  const legacyId = row.source_type === "custom" ? scopedLegacyMeaningId(phraseId) : VOCABULARY_LEGACY_MEANING_ID;
  const legacy = meaningId === legacyId;
  let target: Target | undefined;
  if (legacy) {
    if (!row.legacy_translation.trim()) return false;
    if (input.action === "delete" && row.source_type === "preset") return false;
    target = { id: legacyId, translation: row.legacy_translation, context: row.legacy_context };
  } else if (row.target_id && row.target_translation !== null && row.target_context !== null) {
    target = { id: row.target_id, translation: row.target_translation, context: row.target_context };
  } else if (input.action !== "hide") {
    return false;
  }
  if (await meaningVersion(row.snapshot, target) !== input.version) return false;

  const selection = selectedId(row, input, legacyId);
  // Check the selected row even if it is outside the first page. Keep queue
  // timestamps unchanged. A dependent deletion runs only on a successful match.
  const statements = [db.prepare(`
    UPDATE phrase_progress SET practice_meaning_id = ?
    WHERE user_id = ? AND phrase_id = ?
      AND EXISTS (
        SELECT 1 FROM (${selectionQuery}) AS current
        WHERE current.snapshot = ? AND current.target_id IS ?
          AND current.target_translation IS ? AND current.target_context IS ?
      )
  `).bind(selection, userId, phraseId, ...args, row.snapshot, row.target_id, row.target_translation, row.target_context)];
  if (input.action === "delete") {
    statements.push(legacy
      ? db.prepare(`
          UPDATE phrases SET translation = '', context = '', updated_at = ?
          WHERE id = ? AND owner_id = ? AND source_type = 'custom' AND changes() = 1
        `).bind(new Date().toISOString(), phraseId, userId)
      : db.prepare(`
          DELETE FROM phrase_meanings WHERE user_id = ? AND phrase_id = ? AND id = ? AND changes() = 1
        `).bind(userId, phraseId, input.meaningId));
  }
  const results = await db.batch(statements);
  return results.every(result => result.meta.changes === 1);
}
