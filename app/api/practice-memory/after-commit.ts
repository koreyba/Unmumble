import { getReviewBoard } from "@/lib/vocabulary/spaced-repetition";

/** A committed review must never look like a failed write. Older clients need the full board. */
export async function boardAfterCommit(db: D1Database, userId: string, now: Date, timeZone: string) {
  const read = () => getReviewBoard(db, userId, now, timeZone);
  try {
    return { board: await read().catch(read) };
  } catch (error) {
    console.error("Review board unavailable after commit:", error);
    return { refreshBoard: true };
  }
}
