import { useRef, useState } from "react";
import type { Phrase } from "./model";
import { getBrowserTimeZone, requestPracticeJson } from "./practice-memory-client";
import type { ReviewBoard } from "@/lib/vocabulary/spaced-repetition";
import type { useReviewBoard } from "./use-review-board";

export function useTourReview(tour: boolean, allPhrases: Phrase[], {
  reviewBoard, handleReviewBoardChange, setReviewError,
}: ReturnType<typeof useReviewBoard>) {
  const [tourRevealed, setTourRevealed] = useState(false);
  // A fresh in-memory scheduler for each tour, even when the learner is signed in.
  const tourReview = useRef<Promise<import("@/lib/guest-review").GuestReview> | null>(null);
  function getTourReview() {
    tourReview.current ??= import("@/lib/guest-review").then(({ createGuestReview }) =>
      createGuestReview(null, new Date(), { includeExamples: false, autoMoveToLearned: false }));
    return tourReview.current;
  }

  async function loadTourReview() {
    try {
      const review = await getTourReview();
      handleReviewBoardChange(review.board(allPhrases, getBrowserTimeZone()));
    } catch {
      tourReview.current = null;
      setReviewError("repeat.loadError");
    }
  }

  const requestTourReview: typeof requestPracticeJson = async <T,>(url: string, init: RequestInit | undefined, fallbackError: string) => {
    const now = tour && reviewBoard ? new Date(reviewBoard.evaluatedAt) : undefined;
    const reply = (await getTourReview()).handle(url, init, allPhrases, now);
    if (!reply) throw new Error(fallbackError);
    return reply.data as T;
  };

  // Only the demo jumps ahead. Each new round uses the real Review controls.
  async function onTourBoardChange(board: ReviewBoard) {
    const item = board.upcoming[0] ?? board.problematic[0];
    if (!item) return handleReviewBoardChange(board);
    const review = await getTourReview();
    // Advance across a calendar day even on a 25-hour daylight-saving transition.
    const due = new Date(Math.max(Date.parse(board.evaluatedAt) + 25 * 60 * 60 * 1000,
      Date.parse(item.practice.nextReviewAt)));
    setTourRevealed(false);
    handleReviewBoardChange(review.board(allPhrases, getBrowserTimeZone(), due));
  }

  return { tourRevealed, setTourRevealed, loadTourReview, onTourBoardChange, requestTourReview };
}
