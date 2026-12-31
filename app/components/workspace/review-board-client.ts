import { REVIEW_COUNT_FORMAT, REVIEW_QUEUE_FORMAT, reviewBoardHeaders, type ReviewCount } from "@/lib/vocabulary/review-request";
import type { ReviewSnapshot } from "@/lib/vocabulary/review-snapshot";
import type { ReviewBoard } from "@/lib/vocabulary/review-board";
import { getBrowserTimeZone, practiceMemoryUrl, requestPracticeJson } from "./practice-memory-client";

type BoardResponse = ReviewBoard | ReviewSnapshot;

async function decode(board: BoardResponse): Promise<ReviewBoard> {
  if ("dueToday" in board && Array.isArray(board.dueToday)) return board;
  if (!("format" in board) || board.format !== REVIEW_QUEUE_FORMAT) throw new Error("repeat.loadError");
  const { boardFromSnapshot } = await import("@/lib/vocabulary/review-snapshot");
  return boardFromSnapshot(board);
}

export async function readReviewCount(init: RequestInit, accountId: string): Promise<ReviewCount> {
  const url = practiceMemoryUrl(getBrowserTimeZone());
  const data = await requestPracticeJson<ReviewCount | ReviewBoard>(url, {
    ...init, headers: reviewBoardHeaders(accountId, REVIEW_COUNT_FORMAT),
  }, "repeat.loadError");
  // A pre-upgrade server ignores the header and returns the original board.
  if ("dueToday" in data && Array.isArray(data.dueToday)) {
    return { format: REVIEW_COUNT_FORMAT, dueCount: data.dueToday.length, evaluatedAt: data.evaluatedAt };
  }
  if ("format" in data && data.format === REVIEW_COUNT_FORMAT && Number.isSafeInteger(data.dueCount) && data.dueCount >= 0) {
    return data;
  }
  throw new Error("repeat.loadError");
}

export async function readReviewBoard(init: RequestInit, accountId?: string) {
  const url = practiceMemoryUrl(getBrowserTimeZone());
  // Load the scheduler only on Review. Overlap the module fetch with the queue read.
  if (accountId) void import("@/lib/vocabulary/review-snapshot").catch(() => undefined);
  const options = accountId ? { ...init, headers: reviewBoardHeaders(accountId) } : init;
  const data = await requestPracticeJson<BoardResponse>(url, options, "repeat.loadError");
  try {
    return await decode(data);
  } catch (error) {
    // A cached client may lack its JS chunk after a deployment. Retry just the read.
    if (!accountId || init.signal?.aborted || !("format" in data)) throw error;
    return decode(await requestPracticeJson<ReviewBoard>(url, init, "repeat.loadError"));
  }
}

export async function decodeReviewReply<T extends { board?: BoardResponse; refreshBoard?: boolean }>(reply: T) {
  try {
    return { ...reply, board: reply.board && await decode(reply.board) };
  } catch {
    // Preserve the receipt. Recovery can reload the queue without repeating the write.
    return { ...reply, board: undefined, refreshBoard: true };
  }
}
