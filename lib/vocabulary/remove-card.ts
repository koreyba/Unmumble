import { languageFilter } from "../learning-context.ts";
import { visiblePhraseSql } from "./visibility.ts";

export function removalTarget(db: D1Database, userId: string, id: string) {
  return db.prepare(`
    SELECT source_type
    FROM phrases
    WHERE id = ? AND ${visiblePhraseSql("phrases")}
  `).bind(id, userId).first<{ source_type: "preset" | "custom" }>();
}

// Legacy clients omit the guarded swipe payload.
export async function removeCard(db: D1Database, userId: string, id: string, source: "preset" | "custom") {
  if (source === "preset") {
    const now = new Date().toISOString();
    await db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      SELECT ?, id, 'pick', ?, ? FROM phrases WHERE id = ? AND source_type = 'preset' AND ${languageFilter()}
      ON CONFLICT(user_id, phrase_id) DO UPDATE SET status = 'pick', updated_at = excluded.updated_at
    `).bind(userId, now, now, id).run();
  } else {
    await db.prepare(`DELETE FROM phrases WHERE id = ? AND owner_id = ? AND ${languageFilter()}`).bind(id, userId).run();
  }
}
