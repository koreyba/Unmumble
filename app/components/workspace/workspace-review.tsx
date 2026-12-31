import { LockedFeature } from "@/app/components/subscription-panel";
import { useTranslate } from "@/app/components/interface-language";
import { RepeatPanel } from "./repeat-panel";
import type { AccountSessionUser } from "@/lib/client-session";
import type { useReviewBoard } from "./use-review-board";
import type { useTourReview } from "./use-tour-review";
import type { usePracticeMotion } from "./use-practice-motion";
import type { usePhraseSpeech } from "./use-phrase-speech";
import type { useCardMoves } from "./use-card-moves";

type Props = {
  review: ReturnType<typeof useReviewBoard>;
  demo: ReturnType<typeof useTourReview>;
  speech: ReturnType<typeof usePhraseSpeech>;
  tour: boolean;
  sessionUser?: AccountSessionUser | null;
  viewer: AccountSessionUser | null;
  loading: boolean;
  practiceSearch: string;
  launchRowGhost: ReturnType<typeof usePracticeMotion>["launchRowGhost"];
  applyReviewChange: ReturnType<typeof useCardMoves>["applyReviewChange"];
};

export function WorkspaceReview({
  review, demo, speech, tour, sessionUser, viewer, loading, practiceSearch, launchRowGhost, applyReviewChange,
}: Props) {
  const t = useTranslate();
  const {
    reviewBoard, reviewError, reviewLoading, handleReviewBoardChange, loadReviewBoard,
    patchReviewBoard, requestReview,
  } = review;
  const { setTourRevealed, loadTourReview, onTourBoardChange, requestTourReview } = demo;

  if (reviewError === "billing.studyLocked") {
    return <LockedFeature visible={sessionUser?.subscriptionsVisible} message="billing.studyLocked" />;
  }
  return (
    <RepeatPanel
      key={tour ? reviewBoard?.dueToday[0]?.practice.practiceCount ?? 0 : viewer?.id}
      accountId={tour ? undefined : viewer?.id}
      writing={review.writing}
      invalidateReview={review.invalidateReview}
      onReveal={tour ? () => setTourRevealed(true) : undefined}
      request={tour ? requestTourReview : requestReview}
      showProgress={!tour && Boolean(viewer)}
      board={reviewBoard}
      error={reviewError ? t(reviewError) : ""}
      loading={reviewLoading || loading}
      onBoardChange={tour ? onTourBoardChange : handleReviewBoardChange}
      onBoardPatch={patchReviewBoard}
      onDepartGhost={launchRowGhost}
      onPhraseChange={applyReviewChange}
      onPrepareOpen={speech.stop}
      onRetry={reviewError === "repeat.accountChanged"
        ? () => window.location.reload() : tour ? loadTourReview : loadReviewBoard}
      onSpeak={speech.toggle}
      searchQuery={practiceSearch}
      speakingId={speech.speakingId}
    />
  );
}
