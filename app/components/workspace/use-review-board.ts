import { reviewAccountHeaders } from "@/lib/vocabulary/review-request";
import { useCallback, useEffect, useRef, useState } from "react";
import { getBrowserTimeZone, practiceMemoryUrl, requestPracticeJson } from "./practice-memory-client";
import type { ReviewBoard } from "@/lib/vocabulary/spaced-repetition";

export function useReviewBoard(accountId: string | undefined, onAccountChange: () => void) {
  const [reviewBoard, setReviewBoard] = useState<ReviewBoard | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState("");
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

  const loadReviewBoard = useCallback(async () => {
    boardAbortRef.current?.abort();
    const controller = new AbortController();
    boardAbortRef.current = controller;
    const seq = ++boardRequestSeqRef.current;
    boardLoadingRef.current = true;
    setReviewLoading(true);
    setReviewError("");
    try {
      const data = await requestPracticeJson<ReviewBoard>(
        practiceMemoryUrl(getBrowserTimeZone()),
        {
          cache: "no-store", signal: controller.signal,
          headers: accountId ? reviewAccountHeaders(accountId) : undefined,
        },
        "repeat.loadError",
      );
      if (!Array.isArray(data.dueToday)) {
        throw new Error("repeat.loadError");
      }
      if (seq === boardRequestSeqRef.current) setReviewBoard(data);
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

  const requestReview = useCallback(async <T,>(...args: Parameters<typeof requestPracticeJson>) => {
    try {
      return await requestPracticeJson<T>(...args);
    } catch (reason) {
      if (!args[1]?.signal?.aborted) clearUnavailableReview(reason);
      throw reason;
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
    setReviewBoard((current) => current && patch(current));
    // A load that started before this change may not include it, so ask again.
    if (boardLoadingRef.current) void loadReviewBoard();
  }, [loadReviewBoard]);

  useEffect(() => () => boardAbortRef.current?.abort(), []);

  return {
    reviewBoard, reviewError, reviewLoading, handleReviewBoardChange, loadReviewBoard,
    patchReviewBoard, requestReview, setReviewBoard, setReviewError,
  };
}
