import { reviewAccountHeaders, type ReviewCount } from "@/lib/vocabulary/review-request";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PhraseChange } from "./review-action-types";
import { readReviewPosition, type ReviewMove } from "./review-position";
import { readReviewBoard, readReviewCount } from "./review-board-client";
import { requestPracticeJson } from "./practice-memory-client";
import type { ReviewBoard } from "@/lib/vocabulary/spaced-repetition";

export function useReviewBoard(accountId: string | undefined, onAccountChange: () => void, reviewOpen: boolean) {
  const [reviewData, setReviewBoard] = useState<ReviewBoard | ReviewCount | null>(null);
  const reviewBoard = reviewData && "dueToday" in reviewData ? reviewData : null;
  const reviewCount = reviewData && "dueCount" in reviewData ? reviewData.dueCount : reviewBoard?.dueToday.length;
  // A save started on another tab may finish after the learner opens Review.
  const reviewOpenRef = useRef(reviewOpen);
  useLayoutEffect(() => { reviewOpenRef.current = reviewOpen; }, [reviewOpen]);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [writing, setWriting] = useState(false);
  const mounted = useRef(false);
  const pendingMove = useRef<{ id: string; move: ReviewMove; apply: PhraseChange } | null>(null);
  const boardRequestSeqRef = useRef(0);
  const boardLoadingRef = useRef(false);
  const boardAbortRef = useRef<AbortController | null>(null);

  const clearUnavailableReview = useCallback((reason: unknown) => {
    if (!(reason instanceof Error)
      || (reason.message !== "billing.studyLocked" && reason.message !== "repeat.accountChanged")) return false;
    boardRequestSeqRef.current += 1;
    boardAbortRef.current?.abort();
    boardLoadingRef.current = false;
    setReviewLoading(false);
    setReviewBoard(null);
    if (reason.message === "repeat.accountChanged") onAccountChange();
    setReviewError(reason.message);
    return true;
  }, [onAccountChange]);

  const loadReviewBoard = useCallback(async (mode?: "open") => {
    if (!mounted.current) return;
    boardAbortRef.current?.abort();
    const controller = new AbortController();
    boardAbortRef.current = controller;
    const seq = ++boardRequestSeqRef.current;
    boardLoadingRef.current = true;
    setReviewLoading(true);
    setReviewError("");
    try {
      const init = {
        cache: "no-store", signal: controller.signal,
        headers: accountId ? reviewAccountHeaders(accountId) : undefined,
      } as const;
      if (accountId && mode !== "open" && !reviewOpenRef.current && !pendingMove.current) {
        const count = await readReviewCount(init, accountId);
        if (seq !== boardRequestSeqRef.current) return;
        if (!reviewOpenRef.current) {
          setReviewBoard(count);
          return;
        }
      }
      const data = await readReviewBoard(init, accountId);
      if (seq !== boardRequestSeqRef.current) return;
      const card = pendingMove.current;
      if (card) {
        const position = await readReviewPosition(requestPracticeJson, init, data, card.id, card.move);
        if (seq !== boardRequestSeqRef.current) return;
        pendingMove.current = null;
        if (position) card.apply(card.id, position);
      }
      setReviewBoard(data);
    } catch (reason) {
      if (reason instanceof Error && reason.name === "AbortError") return;
      if (seq !== boardRequestSeqRef.current) return;
      if (!clearUnavailableReview(reason)) setReviewError("repeat.loadError");
    } finally {
      if (seq === boardRequestSeqRef.current) {
        boardLoadingRef.current = false;
        setReviewLoading(false);
      }
    }
  }, [clearUnavailableReview, accountId]);

  // The panel has gone away since dispatch. Its response may already be stale
  // on the reopened tab, so invalidate the board for this workspace only.
  function invalidateReview(id: string, move: ReviewMove | undefined, apply: PhraseChange) {
    if (!mounted.current) return;
    if (move) pendingMove.current = { id, move, apply };
    setReviewBoard(null);
    void loadReviewBoard();
  }

  const requestReview = useCallback(async <T,>(...args: Parameters<typeof requestPracticeJson>) => {
    const write = args[1]?.method && args[1].method !== "GET";
    if (write) setWriting(true);
    try {
      return await requestPracticeJson<T>(...args);
    } catch (reason) {
      if (mounted.current && !args[1]?.signal?.aborted) clearUnavailableReview(reason);
      throw reason;
    } finally {
      if (write) setWriting(false);
    }
  }, [clearUnavailableReview]);

  const handleReviewBoardChange = useCallback((next: ReviewBoard) => {
    boardRequestSeqRef.current += 1;
    boardAbortRef.current?.abort();
    boardLoadingRef.current = false;
    setReviewBoard(next);
    setReviewError("");
    setReviewLoading(false);
  }, []);

  const patchReviewBoard = useCallback((patch: (current: ReviewBoard) => ReviewBoard) => {
    setReviewBoard(current => current && "dueToday" in current ? patch(current) : current);
    // A load that started before this change may not include it, so ask again.
    if (boardLoadingRef.current) void loadReviewBoard();
  }, [loadReviewBoard]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      boardRequestSeqRef.current += 1;
      boardAbortRef.current?.abort();
    };
  }, []);

  return {
    reviewBoard, reviewCount, evaluatedAt: reviewData?.evaluatedAt, reviewError, reviewLoading, handleReviewBoardChange, loadReviewBoard,
    patchReviewBoard, requestReview, writing, invalidateReview, setReviewBoard, setReviewError,
  };
}
