import { useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { createGuestReview } from "@/lib/guest-review";
import { getBrowserTimeZone } from "./practice-memory-client";
import { translateExamples } from "./repeat-format";
import { RepeatPanel } from "./repeat-panel";

const ignore = () => {};

/** An inert snapshot of the real Review UI, isolated from storage and personal cards. */
export default function GuestReviewPreview() {
  const t = useTranslate();
  const [board] = useState(() => createGuestReview(null).board([], getBrowserTimeZone()));
  return (
    <RepeatPanel
      board={translateExamples(board, t)}
      loading={false}
      error=""
      onRetry={ignore}
      onBoardChange={ignore}
      onBoardPatch={ignore}
      onPhraseChange={ignore}
      onSpeak={ignore}
    />
  );
}
