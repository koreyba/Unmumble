import { lazy, Suspense } from "react";
import { clientLanguage, type LearningLanguage } from "@/lib/learning-language";
import { guestExamples } from "@/lib/review-examples";
import { saveReturnTo, type PendingSave } from "@/lib/pending-save";
import { useTranslate } from "./interface-language";
import { GuestSignInCard } from "./guest-sign-in-card";
import { MoreIcon, PlayIcon } from "./ui";
import { PhrasePlayLink } from "./workspace/phrase-play-link";
import { PhraseSpeakButton } from "./workspace/phrase-speak-button";
import type { usePhraseSpeech } from "./workspace/use-phrase-speech";
import type { PracticeTabId } from "./workspace/model";

const GuestReviewPreview = lazy(() => import("./workspace/guest-review-preview"));

const samples = {
  to_learn: [4, 1, 2],
  learning_now: [1, 0, 3],
  learnt: [0, 2, 4],
};

const videos = {
  en: [
    ["figure out", "We’ll figure it out together."],
    ["run into", "I ran into an old friend on my way home."],
    ["put off", "Let’s put it off until tomorrow."],
  ],
  de: guestExamples.de.slice(0, 3).map(({ text, context }) => [text, context]),
} satisfies Record<LearningLanguage, [string, string][]>;
const times = ["2:16", "0:48", "4:02"];

type Speech = ReturnType<typeof usePhraseSpeech>;

function WordSample({ tab, speech }: Readonly<{ tab: keyof typeof samples; speech: Speech }>) {
  const t = useTranslate();
  const study = clientLanguage();
  return samples[tab].map((index) => {
    const { text: word, translation: meaning } = guestExamples[study][index];
    return (
      <div className="preview-word" key={word}>
        <PhrasePlayLink text={word} onOpen={speech.stop} />
        <span>
          <span className="phrase-row__term">
            <strong lang={study}>{word}</strong>
            {speech.toggle && (
              <PhraseSpeakButton
                text={word}
                speaking={speech.speakingId === word}
                onClick={() => speech.toggle?.({ id: word, text: word })}
              />
            )}
          </span>
          <small>{t(meaning)}</small>
        </span>
        <MoreIcon size={22} />
      </div>
    );
  });
}

function VideoSample() {
  const t = useTranslate();
  const study = clientLanguage();
  return (
    <div className="watch-history">
      {videos[study].map(([title, caption], index) => (
        <article key={title}>
          <div className="watch-item">
            <span className="watch-frame"><span><PlayIcon size={18} /></span></span>
            <span className="watch-copy">
              <strong lang={study}>{title}</strong>
              <span lang={study}>{caption}</span>
              <small><b>{t("videos.resumeAt")} {times[index]}</b></small>
            </span>
          </div>
          <MoreIcon size={22} />
        </article>
      ))}
    </div>
  );
}

type PreviewProps = { pending: PendingSave | null } & (
  | { tab: PracticeTabId; speech: Speech }
  | { tab: "videos"; speech?: never }
);

export function GuestPreview({ tab, pending, speech }: Readonly<PreviewProps>) {
  const destination = tab === "videos" ? "/videos" : "/practice";
  const target = pending ? saveReturnTo(pending) : destination;
  const selection = pending && ("text" in pending.payload ? pending.payload.text : pending.payload.originQuery);

  let sample;
  if (tab === "review") sample = <Suspense fallback={null}><GuestReviewPreview speech={speech} /></Suspense>;
  else if (tab === "videos") sample = <VideoSample />;
  else sample = <WordSample tab={tab} speech={speech} />;

  return (
    <div className="guest-preview" data-preview={tab}>
      <div className="guest-preview__sample" aria-hidden={tab === "videos" || undefined} inert={tab === "videos"}>{sample}</div>
      <GuestSignInCard section={tab} returnTo={target} selection={selection ?? undefined} />
    </div>
  );
}
