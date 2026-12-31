export function removalTarget(db: D1Database, userId: string, id: string) {
  return db.prepare(`
    SELECT source_type
    FROM phrases
    WHERE id = ? AND (source_type = 'preset' OR owner_id = ?)
  `).bind(id, userId).first<{ source_type: "preset" | "custom" }>();
}

// Legacy clients omit the guarded swipe payload.
export async function removeCard(db: D1Database, userId: string, id: string, source: "preset" | "custom") {
  if (source === "preset") {
    const now = new Date().toISOString();
    await db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES (?, ?, 'pick', ?, ?)
      ON CONFLICT(user_id, phrase_id) DO UPDATE SET status = 'pick', updated_at = excluded.updated_at
    `).bind(userId, id, now, now).run();
  } else {
    await db.prepare("DELETE FROM phrases WHERE id = ? AND owner_id = ?").bind(id, userId).run();
  }
}
