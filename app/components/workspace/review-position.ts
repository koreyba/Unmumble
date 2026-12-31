import type { ReviewBoard } from "@/lib/vocabulary/spaced-repetition";
import type { Phrase } from "./model";
import type { requestPracticeJson } from "./practice-memory-client";
import { findBoardItem } from "./repeat-format";

export type ReviewMove = "auto" | "undo";

// The board evaluation time on a retry differs from the queue's write time.
// An automatic move removes the card from Review. The setting can change on
// another device, so use the refreshed board to decide if a lookup is needed.
export async function readReviewPosition(
  request: typeof requestPracticeJson, init: RequestInit, board: ReviewBoard, id: string, move?: ReviewMove,
) {
  if (!move || (move === "auto" && (findBoardItem(board, id)
      || board.unpracticed.some(item => item.phraseId === id)))) return;
  const detail = await request<{ phrases: Phrase[] }>(
    "/api/phrases?id=" + encodeURIComponent(id), init, "repeat.loadError",
  );
  const card = detail.phrases.find(item => item.id === id);
  if (card) return { status: card.status, updated_at: card.updated_at };
}
