import { normalizeVocabularyTarget } from "./contracts.ts";

export type ImportTarget = {
  phraseId: string;
  cleared: boolean;
  untranslatedContext?: string;
  meanings: { translation: string; context: string }[];
};

export async function getImportTargets(
  db: D1Database,
  userId: string,
  texts: string[],
  activeOnly = false,
): Promise<Map<string, ImportTarget>> {
  const targets = new Map<string, ImportTarget>();
  if (!texts.length) return targets;

  // Match planAddEntries before checking progress, including pick and unsaved presets.
  const keys = [...new Set(texts.map(normalizeVocabularyTarget))];
  const { results } = await db.prepare(`
    SELECT requested.value AS target, p.id, p.source_type, progress.practice_meaning_id,
           p.translation AS legacy_translation, p.context AS legacy_context,
           m.translation, m.context
    FROM json_each(?) AS requested
    JOIN phrases AS p ON p.id = (
      SELECT candidate.id FROM phrases AS candidate
      WHERE candidate.text = requested.value COLLATE NOCASE
        AND (candidate.source_type = 'preset' OR candidate.owner_id = ?)
      ORDER BY CASE WHEN candidate.owner_id = ? THEN 0 ELSE 1 END, candidate.id
      LIMIT 1
    )
    LEFT JOIN phrase_progress AS progress ON progress.phrase_id = p.id AND progress.user_id = ?
    LEFT JOIN phrase_meanings AS m ON m.phrase_id = p.id AND m.user_id = ?
    WHERE ? = 0 OR progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
    ORDER BY requested.key, m.created_at, m.id
  `).bind(JSON.stringify(keys), userId, userId, userId, userId, Number(activeOnly)).all<{
    target: string;
    id: string;
    source_type: string;
    practice_meaning_id: string | null;
    legacy_translation: string;
    legacy_context: string;
    translation: string | null;
    context: string | null;
  }>();

  for (const row of results) {
    let target = targets.get(row.target);
    if (!target) {
      target = { phraseId: row.id, cleared: row.practice_meaning_id === "", meanings: [] };
      if (row.legacy_translation.trim()) {
        target.meanings.push({ translation: row.legacy_translation, context: row.legacy_context });
      } else if (row.source_type === "custom" && row.legacy_context) {
        target.untranslatedContext = row.legacy_context;
      }
      targets.set(row.target, target);
    }
    if (row.translation?.trim()) {
      target.meanings.push({ translation: row.translation, context: row.context ?? "" });
    }
  }
  return targets;
}
