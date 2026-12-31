import { buildReviewBoard, type ReviewBoard } from "./review-board.ts";
import { practicedRowsQuery, unpracticedRowsQuery } from "./review-queries.ts";
import { rowToCard, rowToState, type CandidateRow } from "./review-rows.ts";

export async function getReviewBoard(
  db: D1Database,
  userId: string,
  now: Date = new Date(),
  timeZone = "UTC",
): Promise<ReviewBoard> {
  // Only Learning Now is in review. A Learned card keeps its history and rejoins when moved back.
  const reviewStatuses = ["learning_now"] as const;
  const [practicedResult, unpracticedResult, settingsResult] = await db.batch([
    practicedRowsQuery(db, userId, reviewStatuses),
    unpracticedRowsQuery(db, userId, reviewStatuses, "board"),
    db.prepare("SELECT auto_move_to_learned AS enabled FROM users WHERE id = ?").bind(userId),
  ]);
  const settings = settingsResult.results[0] as { enabled: number } | undefined;

  return buildReviewBoard({
    practiced: (practicedResult.results as CandidateRow[]).map(row => ({ card: rowToCard(row), state: rowToState(row) })),
    unpracticed: (unpracticedResult.results as CandidateRow[]).map(rowToCard),
    autoMoveToLearned: settings?.enabled === 1,
    now,
    timeZone,
  });
}
