import { buildReviewBoard, type ReviewBoard } from "./review-board.ts";
import { queueRowsQuery } from "./review-queries.ts";
import { rowToCard, unpackSchedule, type QueueCard, type ScheduledRow } from "./review-rows.ts";
import { compareBinary } from "./fsrs-engine.ts";

type FreshRow = QueueCard & { schedule: null; added: number | null; binary_id: string };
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
    else practiced.push({ card: rowToCard(row), state: unpackSchedule(row) });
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
