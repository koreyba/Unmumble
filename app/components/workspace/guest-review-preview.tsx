import { useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { clientLanguage } from "@/lib/learning-language";
import { guestExamples } from "@/lib/review-examples";
import { createGuestReview } from "@/lib/guest-review";
import { getBrowserTimeZone } from "./practice-memory-client";
import { translateExamples } from "./repeat-format";
import { RepeatPanel } from "./repeat-panel";
import type { usePhraseSpeech } from "./use-phrase-speech";

const ignore = () => {};

/** A listen-only snapshot of Review, isolated from storage and personal cards. */
export default function GuestReviewPreview({ speech }: Readonly<{ speech: ReturnType<typeof usePhraseSpeech> }>) {
  const t = useTranslate();
  const [board] = useState(() => createGuestReview(null, new Date(), {
    sampleCards: guestExamples[clientLanguage()],
  }).board([], getBrowserTimeZone()));
  return (
    <RepeatPanel
      board={translateExamples(board, t)}
      loading={false}
      error=""
      onRetry={ignore}
      onBoardChange={ignore}
      onBoardPatch={ignore}
      onPhraseChange={ignore}
      preview
      onSpeak={speech.toggle}
      onPrepareOpen={speech.stop}
      speakingId={speech.speakingId}
    />
  );
}
