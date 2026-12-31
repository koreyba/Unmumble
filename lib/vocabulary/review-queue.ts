import { buildReviewBoard, type ReviewBoard } from "./review-board.ts";
import { queueRowsQuery } from "./review-queries.ts";
import { rowToCard, scheduleKeys, type QueueCard } from "./review-rows.ts";
import { compareBinary, type PracticeStateRow } from "./fsrs-engine.ts";

type FreshRow = QueueCard & { schedule: null; added: number | null; binary_id: string };
type ScheduledRow = QueueCard & { schedule: string; fsrs_stability: number; fsrs_difficulty: number };

function unpack(row: ScheduledRow) {
  const values = JSON.parse(row.schedule) as unknown[];
  if (values.length !== scheduleKeys.length || values.includes(null) || row.fsrs_stability == null || row.fsrs_difficulty == null) {
    throw new Error(`Corrupt phrase_practice_state row for ${row.phrase_id}.`);
  }
  const state = { fsrs_stability: row.fsrs_stability, fsrs_difficulty: row.fsrs_difficulty } as PracticeStateRow;
  for (const [i, key] of scheduleKeys.entries()) (state as Record<string, unknown>)[key] = values[i];
  return state;
}

export async function getReviewBoard(
  db: D1Database,
  userId: string,
  now: Date = new Date(),
  timeZone = "UTC",
): Promise<ReviewBoard> {
  const [cards, settings] = await db.batch([
    queueRowsQuery(db, userId),
    db.prepare("SELECT auto_move_to_learned AS enabled FROM users WHERE id = ?").bind(userId),
  ]);
  const practiced = [];
  const fresh: FreshRow[] = [];
  for (const row of cards.results as (FreshRow | ScheduledRow)[]) {
    if (row.schedule === null) fresh.push(row);
    else practiced.push({ card: rowToCard(row), state: unpack(row) });
  }
  fresh.sort((a, b) => ((b.added ?? -1) - (a.added ?? -1)) || compareBinary(a.binary_id, b.binary_id));
  return buildReviewBoard({
    practiced,
    unpracticed: fresh.map(rowToCard),
    autoMoveToLearned: (settings.results[0] as { enabled: number } | undefined)?.enabled === 1,
    now,
    timeZone,
  });
}
