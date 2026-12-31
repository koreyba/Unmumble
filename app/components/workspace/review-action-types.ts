import type { ReviewMove } from "./review-position";
import type { RefObject } from "react";
import type { ReviewBoard } from "@/lib/vocabulary/spaced-repetition";
import type { Phrase } from "./model";
import type { requestPracticeJson } from "./practice-memory-client";
import type { useRepeatMotion } from "./use-repeat-motion";
import type { useReviewCommand } from "./use-review-command";

export type ReviewTransport = {
  accountId?: string;
  request: typeof requestPracticeJson;
  mutatingRef: RefObject<boolean>;
};

export type SaveReview = ReturnType<typeof useReviewCommand>["save"];

export type ReviewWrite = ReviewTransport & {
  motion: ReturnType<typeof useRepeatMotion>;
  onBoardChange: (next: ReviewBoard) => void;
};

export type InvalidateReview = (id: string, move: ReviewMove | undefined, apply: PhraseChange) => void;
export type BoardPatch = (patch: (current: ReviewBoard) => ReviewBoard) => void;
export type PhraseChange = (id: string, changes: Partial<Pick<Phrase, "status" | "translation" | "updated_at">>) => void;
