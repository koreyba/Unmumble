import { savePracticeCards } from "./practice-cards";

export async function fillMissingTranslations(
  db: D1Database,
  userId: string,
  translate: (texts: string[]) => Promise<string[]>,
) {
  const missing = await db.prepare(`
    SELECT p.id, p.text, p.source_type
    FROM phrases AS p
    LEFT JOIN phrase_progress AS progress
      ON progress.phrase_id = p.id AND progress.user_id = ?
    WHERE (p.source_type = 'preset' OR p.owner_id = ?)
      AND COALESCE(progress.status, 'pick') != 'pick'
      AND progress.practice_meaning_id IS NULL
      AND p.translation = ''
      AND NOT EXISTS (
        SELECT 1
        FROM phrase_meanings AS meaning
        WHERE meaning.user_id = ? AND meaning.phrase_id = p.id
      )
    ORDER BY p.updated_at ASC
  `).bind(userId, userId, userId).all<{
    id: string;
    text: string;
    source_type: "preset" | "custom";
  }>();
  if (!missing.results.length) return;

  for (let offset = 0; offset < missing.results.length; offset += 50) {
    const rows = missing.results.slice(offset, offset + 50);
    const translations = await translate(rows.map((row) => row.text));
    for (const [index, row] of rows.entries()) {
      await savePracticeCards(db, userId, [{
        text: row.text, translation: translations[index], automatic: true, sourceId: row.id,
      }]);
    }
  }
}
