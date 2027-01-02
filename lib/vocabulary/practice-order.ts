import { visiblePhraseSql } from "./visibility.ts";
import { cleanText, parseClientUpdatedAt, practiceStatuses } from "./practice-input.ts";

const maxMoves = 5000;
type Move = { id: string; status: string; updated_at: string; previous_updated_at?: string };

export function parsePracticeMoves(input: unknown, nowMs: number): Move[] | null {
  if (!Array.isArray(input) || !input.length || input.length > maxMoves) return null;
  const entries: Move[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const id = cleanText(raw?.id);
    const status = cleanText(raw?.status);
    const updated_at = parseClientUpdatedAt(raw?.updated_at, nowMs);
    const previous_updated_at = raw?.previous_updated_at;
    if (!id || id.length > 120 || seen.has(id) || !practiceStatuses.has(status) || status === "pick" || !updated_at) return null;
    if (previous_updated_at !== undefined && (typeof previous_updated_at !== "string" || previous_updated_at.length > 64)) return null;
    seen.add(id);
    entries.push({ id, status, updated_at, previous_updated_at });
  }
  return entries;
}

// One JSON binding avoids per-card reads and placeholder limits. Unique input IDs
// and the progress primary key make the window count an all-or-nothing guard.
// Drive indexed lookups from the requested moves, including for large accounts.
export async function reorderPracticeCards(db: D1Database, userId: string, moves: Move[]) {
  const result = await db.prepare(`
    UPDATE phrase_progress AS target SET updated_at = eligible.next_time
    FROM (
      SELECT current.phrase_id, json_extract(move.value, '$.updated_at') AS next_time, count(*) OVER () AS matched
      FROM json_each(?) AS move
      CROSS JOIN phrase_progress AS current
      CROSS JOIN phrases AS p
      WHERE current.user_id = ? AND current.phrase_id = json_extract(move.value, '$.id')
        AND p.id = current.phrase_id AND ${visiblePhraseSql("p", "current.user_id")}
        AND CASE current.status WHEN 'learned' THEN 'learnt' ELSE current.status END = json_extract(move.value, '$.status')
        AND current.updated_at = coalesce(json_extract(move.value, '$.previous_updated_at'), current.updated_at)
    ) AS eligible
    WHERE eligible.matched = ? AND target.user_id = ? AND target.phrase_id = eligible.phrase_id
  `).bind(JSON.stringify(moves), userId, moves.length, userId).run();
  return result.meta.changes === moves.length;
}
