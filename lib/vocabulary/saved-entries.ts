import { languageFilter } from "../learning-context.ts";
import { visiblePhraseSql } from "./visibility.ts";
import {
  readScopedLegacyMeaningId, scopedLegacyMeaningId, vocabularyCategoryFromStatus,
  VOCABULARY_LEGACY_MEANING_ID, type VocabularyEntry, type VocabularyMeaning, type VocabularyStatus,
} from "./contracts.ts";
import { allSavedFields, type VocabularyEntryRow } from "./card-projection.ts";
import { attachMeanings, mapMeaning, type MeaningRow } from "./saved-meanings.ts";

export type VocabularyEntryForMeaning = VocabularyEntry & {
  selectedMeaning: VocabularyMeaning & {
    id: string;
    source: "legacy" | "personal";
  };
};

export async function getEntry(
  db: D1Database,
  userId: string,
  phraseId: string,
): Promise<VocabularyEntry | null> {
  const row = await db.prepare(`
    SELECT ${allSavedFields}
    FROM phrase_progress AS progress
    JOIN phrases ON phrases.id = progress.phrase_id
    WHERE progress.user_id = ?
      AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
      AND phrases.id = ?
      AND ${visiblePhraseSql("phrases")}
    LIMIT 1
  `).bind(userId, phraseId, userId).first<VocabularyEntryRow>();
  if (!row) return null;
  return (await attachMeanings(db, userId, [row]))[0] || null;
}

export async function getEntryForMeaning(
  db: D1Database,
  userId: string,
  meaningId: string,
): Promise<VocabularyEntryForMeaning | null> {
  if (meaningId === VOCABULARY_LEGACY_MEANING_ID) return null;
  const scopedLegacyPhraseId = readScopedLegacyMeaningId(meaningId);
  if (scopedLegacyPhraseId) {
    const legacy = await db.prepare(`
      SELECT phrases.translation, phrases.context
      FROM phrases
      JOIN phrase_progress AS progress ON progress.phrase_id = phrases.id
      WHERE phrases.id = ? AND ${languageFilter("phrases")} AND phrases.source_type = 'custom'
        AND phrases.owner_id = ? AND TRIM(phrases.translation) <> ''
        AND progress.user_id = ?
        AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
      LIMIT 1
    `).bind(scopedLegacyPhraseId, userId, userId).first<{
      translation: string;
      context: string;
    }>();
    if (!legacy) return null;
    const entry = await getEntry(db, userId, scopedLegacyPhraseId);
    return entry
      ? {
          ...entry,
          selectedMeaning: {
            id: scopedLegacyMeaningId(scopedLegacyPhraseId),
            source: "legacy",
            translation: legacy.translation,
            context: legacy.context,
          },
        }
      : null;
  }
  const row = await db.prepare(`
    SELECT meanings.id, meanings.phrase_id, meanings.translation, meanings.context
    FROM phrase_meanings AS meanings
    JOIN phrase_progress AS progress
      ON progress.phrase_id = meanings.phrase_id AND progress.user_id = meanings.user_id
    JOIN phrases ON phrases.id = meanings.phrase_id
    WHERE meanings.id = ?
      AND meanings.user_id = ?
      AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
      AND ${visiblePhraseSql("phrases")}
    LIMIT 1
  `).bind(meaningId, userId, userId).first<MeaningRow & { phrase_id: string }>();
  if (!row) return null;
  const entry = await getEntry(db, userId, row.phrase_id);
  return entry
    ? {
        ...entry,
        selectedMeaning: {
          ...mapMeaning(row),
          id: row.id,
          source: "personal",
        },
      }
    : null;
}

export async function getStats(db: D1Database, userId: string) {
  // Practice groups legacy presets with catalog phrases. Count progress rows,
  // independent of the number of saved meanings and examples.
  const rows = await db.prepare(`
    SELECT progress.status, phrases.source_type, COUNT(*) AS count
    FROM phrase_progress AS progress
    JOIN phrases ON phrases.id = progress.phrase_id
    WHERE progress.user_id = ?
      AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')
      AND ${visiblePhraseSql("phrases")}
    GROUP BY progress.status, phrases.source_type
  `).bind(userId, userId).all<{ status: VocabularyStatus; source_type: VocabularyEntry["sourceType"]; count: number }>();
  const byCategory = { to_learn: 0, learning: 0, learned: 0 };
  const bySource = { catalog: 0, custom: 0 };
  const sourcesByCategory = {
    to_learn: { ...bySource }, learning: { ...bySource }, learned: { ...bySource },
  };
  let total = 0;
  for (const row of rows.results) {
    const category = vocabularyCategoryFromStatus(row.status);
    const source = row.source_type === "custom" ? "custom" : "catalog";
    total += row.count;
    bySource[source] += row.count;
    byCategory[category] += row.count;
    sourcesByCategory[category][source] += row.count;
  }
  return { total, byCategory, bySource, sourcesByCategory };
}
