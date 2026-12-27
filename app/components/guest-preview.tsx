import { lazy, Suspense } from "react";
import { saveReturnTo, type PendingSave } from "@/lib/pending-save";
import { useTranslate } from "./interface-language";
import { GuestSignInCard } from "./guest-sign-in-card";
import { CheckIcon, MoreIcon, PlayIcon, SpeakerIcon } from "./ui";
import type { PracticeTabId } from "./workspace/model";

const GuestReviewPreview = lazy(() => import("./workspace/guest-review-preview"));

const words = [
  ["figure out", "repeat.exampleFigureOut"],
  ["run into", "repeat.exampleRunInto"],
  ["put off", "repeat.examplePutOff"],
  ["look forward to", "repeat.exampleLookForwardTo"],
  ["get rid of", "repeat.exampleGetRidOf"],
] as const;

const samples = {
  to_learn: [3, 0, 2, 4],
  learning_now: [0, 1, 4, 3],
  learnt: [1, 2, 3, 0],
};

const videos = [
  ["figure out", "We’ll figure it out together.", "2:16"],
  ["run into", "I ran into an old friend on my way home.", "0:48"],
  ["put off", "Let’s put it off until tomorrow.", "4:02"],
];

function WordSample({ tab }: { tab: keyof typeof samples }) {
  const t = useTranslate();
  return samples[tab].map((index) => {
    const [word, meaning] = words[index];
    return (
      <div className="preview-word" key={word}>
        <span className="preview-word__icon">{tab === "learnt" ? <CheckIcon /> : <PlayIcon />}</span>
        <span>
          <strong lang="en">{word} <SpeakerIcon size={16} /></strong>
          <small>{t(meaning)}</small>
        </span>
        <MoreIcon size={22} />
      </div>
    );
  });
}

function VideoSample() {
  const t = useTranslate();
  return (
    <div className="watch-history">
      {videos.map(([title, caption, time]) => (
        <article key={title}>
          <div className="watch-item">
            <span className="watch-frame"><span><PlayIcon size={18} /></span></span>
            <span className="watch-copy">
              <strong lang="en">{title}</strong>
              <span lang="en">{caption}</span>
              <small><b>{t("videos.resumeAt")} {time}</b></small>
            </span>
          </div>
          <MoreIcon size={22} />
        </article>
      ))}
    </div>
  );
}

export function GuestPreview({ tab, pending }: Readonly<{
  tab: PracticeTabId | "videos";
  pending: PendingSave | null;
}>) {
  const destination = tab === "videos" ? "/videos" : "/practice";
  const target = pending ? saveReturnTo(pending) : destination;
  const selection = pending && ("text" in pending.payload ? pending.payload.text : pending.payload.originQuery);

  let sample;
  if (tab === "review") sample = <Suspense fallback={null}><GuestReviewPreview /></Suspense>;
  else if (tab === "videos") sample = <VideoSample />;
  else sample = <WordSample tab={tab} />;

  return (
    <div className="guest-preview" data-preview={tab}>
      <div className="guest-preview__sample" aria-hidden="true" inert>{sample}</div>
      <GuestSignInCard section={tab} returnTo={target} selection={selection ?? undefined} />
    </div>
  );
}
