import { useEffect, useRef, useState } from "react";
import type { InvalidateReview, PhraseChange } from "./review-action-types";
import { readReviewPosition, type ReviewMove } from "./review-position";
import type { TodayProgress } from "@/lib/progress/today";
import { reviewAccountHeaders, reviewBoardHeaders, REVIEW_REQUEST_HEADER } from "@/lib/vocabulary/review-request";
import type { PracticeRating, ReviewBoard } from "@/lib/vocabulary/spaced-repetition";
import type { ReviewSnapshot } from "@/lib/vocabulary/review-snapshot";
import { decodeReviewReply } from "./review-board-client";
import { getBrowserTimeZone, practiceMemoryUrl, PracticeRequestError, type requestPracticeJson } from "./practice-memory-client";

export type EventSnapshot = { rating: PracticeRating; errorContext: string };

type Reply<Board = ReviewBoard> = {
  receipt?: { requestId: string };
  refreshBoard?: boolean;
  board?: Board;
  progress?: TodayProgress;
  result?: {
    debounced?: boolean;
    eventId?: string;
    previousEvent?: EventSnapshot;
    nextEvent?: EventSnapshot;
    practice?: { nextReviewAt: string; lastPracticedAt?: string };
    movedToLearned?: boolean;
  };
};

type Recovery = { saved: boolean; retry?: () => void };

/** A lost reply can mean the write committed. Only a GET may run again. */
export function useReviewCommand(
  accountId: string | undefined,
  request: typeof requestPracticeJson,
  onPhraseChange: PhraseChange,
  onUnconfirmed: (board: ReviewBoard) => void,
  invalidateReview?: InvalidateReview,
) {
  const active = useRef<AbortController | null>(null);
  const unfinishedRead = useRef<(() => void) | null>(null);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  useEffect(() => () => {
    active.current?.abort();
    unfinishedRead.current?.();
  }, [accountId]);

  async function save(
    method: "POST" | "PATCH" | "DELETE",
    body: { phraseId: string },
    error: string,
    onSaved: (data: Reply, board: ReviewBoard, recovered?: boolean) => void,
    move?: ReviewMove,
  ) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const requestId = accountId ? crypto.randomUUID() : undefined;
    const headers = accountId ? reviewAccountHeaders(accountId) : {};
    const path = method === "POST" ? "/api/practice-memory" : "/api/practice-memory/history";
    let reply: Reply | undefined;
    try {
      const response = await request<Reply<ReviewBoard | ReviewSnapshot>>(path, {
        // A tab change may cancel reconciliation, never an already dispatched write.
        method,
        headers: {
          ...(accountId && reviewBoardHeaders(accountId)), "Content-Type": "application/json",
          ...(requestId ? { [REVIEW_REQUEST_HEADER]: requestId } : {}),
        },
        body: JSON.stringify(body),
      }, error);
      reply = await decodeReviewReply(response);
    } catch (reason) {
      const rejected = reason instanceof PracticeRequestError
        && reason.status >= 400 && reason.status < 500 && reason.status !== 408;
      if (!accountId || rejected) {
        if (signal.aborted) return;
        throw reason;
      }
    }
    const invalidate = () => {
      if (accountId) invalidateReview?.(body.phraseId, reply?.result?.movedToLearned ? "auto" : move, onPhraseChange);
    };
    if (signal.aborted) return invalidate();

    // Guest, tour and pre-upgrade servers return the full board without an acknowledgement.
    const matching = reply?.receipt?.requestId === requestId;
    if (reply?.board && Array.isArray(reply.board.dueToday) && (!reply.receipt || matching)) {
      return onSaved(reply, reply.board);
    }
    if (!accountId) throw new Error(error);
    const confirmed = matching && reply?.refreshBoard ? reply : undefined;
    unfinishedRead.current = invalidate;

    async function refresh() {
      if (signal.aborted) return;
      const saved = Boolean(confirmed);
      setRecovery(current => current && { saved });
      let board: ReviewBoard;
      let position;
      try {
        const init = { cache: "no-store", signal, headers } as const;
        // Use the full response for recovery, even when the queue decoder failed to load.
        board = await request<ReviewBoard>(practiceMemoryUrl(getBrowserTimeZone()), init, error);
        if (!Array.isArray(board.dueToday)) throw new Error(error);
        if (signal.aborted) return;
        if (move === "undo" || !confirmed) {
          position = await readReviewPosition(request, init, board, body.phraseId, move);
        }
      } catch (reason) {
        if (reason instanceof PracticeRequestError
            && (reason.message === "billing.studyLocked" || reason.message === "repeat.accountChanged")) {
          unfinishedRead.current = null;
          return;
        }
        if (!signal.aborted) setRecovery({ saved, retry: refresh });
        return;
      }
      if (signal.aborted) return;
      unfinishedRead.current = null;
      setRecovery(null);
      if (position) onPhraseChange(body.phraseId, position);
      if (confirmed) onSaved(confirmed, board, true);
      else onUnconfirmed(board);
    }

    await refresh();
  }

  return { recovery, save };
}
