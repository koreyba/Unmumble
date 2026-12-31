import { buildReviewBoard, type ReviewBoard } from "./review-board.ts";
import { queueRowsQuery, reviewCountQuery } from "./review-queries.ts";
import { rowToCard, unpackSchedule, type QueueCard, type ScheduledRow } from "./review-rows.ts";
import { compareBinary } from "./fsrs-engine.ts";
import { localDayBoundsIso } from "./page-filters.ts";
import { packCard, type ReviewSnapshot } from "./review-snapshot.ts";
import { REVIEW_COUNT_FORMAT, REVIEW_QUEUE_FORMAT, type ReviewCount } from "./review-request.ts";

type FreshRow = QueueCard & { schedule: null; added: number | null; binary_id: string };

async function readQueue(db: D1Database, userId: string) {
  const [cards, settings] = await db.batch([
    queueRowsQuery(db, userId),
    db.prepare("SELECT auto_move_to_learned AS enabled FROM users WHERE id = ?").bind(userId),
  ]);
  const practiced: ScheduledRow[] = [];
  const fresh: FreshRow[] = [];
  for (const row of cards.results as (FreshRow | ScheduledRow)[]) {
    if (row.schedule === null) fresh.push(row);
    else practiced.push(row);
  }
  fresh.sort((a, b) => ((b.added ?? -1) - (a.added ?? -1)) || compareBinary(a.binary_id, b.binary_id));
  const autoMoveToLearned = (settings.results[0] as { enabled: number } | undefined)?.enabled === 1;
  return { practiced, fresh, autoMoveToLearned };
}

export async function getReviewCount(
  db: D1Database, userId: string, now: Date, timeZone: string,
): Promise<ReviewCount> {
  const count = await reviewCountQuery(db, userId, localDayBoundsIso(timeZone, now)).first<number>("n");
  return { format: REVIEW_COUNT_FORMAT, evaluatedAt: now.toISOString(), dueCount: count ?? 0 };
}

export async function getReviewSnapshot(
  db: D1Database, userId: string, now: Date, timeZone: string,
): Promise<ReviewSnapshot> {
  const { practiced, fresh, autoMoveToLearned } = await readQueue(db, userId);
  return {
    format: REVIEW_QUEUE_FORMAT,
    evaluatedAt: now.toISOString(),
    today: localDayBoundsIso(timeZone, now),
    autoMoveToLearned,
    practiced: practiced.map(row => [packCard(row), row.schedule, row.fsrs_stability, row.fsrs_difficulty]),
    unpracticed: fresh.map(packCard),
  };
}

export async function getReviewBoard(
  db: D1Database, userId: string, now: Date = new Date(), timeZone = "UTC",
): Promise<ReviewBoard> {
  const { practiced, fresh, autoMoveToLearned } = await readQueue(db, userId);
  return buildReviewBoard({
    practiced: practiced.map(row => ({ card: rowToCard(row), state: unpackSchedule(row) })),
    unpracticed: fresh.map(rowToCard),
    autoMoveToLearned,
    now,
    today: localDayBoundsIso(timeZone, now),
  });
}
