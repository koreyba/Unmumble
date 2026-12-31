import type { ReviewClient } from "./shared";

/** A committed review must never look like a failed write. Older clients need the full board. */
export async function boardAfterCommit(
  db: D1Database, userId: string, now: Date, timeZone: string,
  { requestId, readBoard }: ReviewClient,
) {
  const acknowledgement = requestId ? { receipt: { requestId } } : {};
  const read = async () => readBoard(db, userId, now, timeZone);
  try {
    const board = await (requestId ? read() : read().catch(read));
    return { ...acknowledgement, board };
  } catch (error) {
    console.error("Review board unavailable after commit:", error);
    return { ...acknowledgement, refreshBoard: true };
  }
}
