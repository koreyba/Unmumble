import { useEffect, useState } from "react";
import type { ChatActivity } from "@/lib/ai-chat/activity/contract";
import { activityCopy, activityIconFor } from "@/lib/ai-chat/activity/copy";
import { ACTIVITY_CAPTION_MS, type PhraseQueue } from "@/lib/ai-chat/activity/rotation";
import { useTranslate } from "../interface-language";
import { ActivityIcon } from "./activity-icon";

export function ActivityIndicator({ activity, queue }: Readonly<{
  activity: ChatActivity;
  queue: PhraseQueue;
}>) {
  const t = useTranslate();
  const [phrase, setPhrase] = useState(queue.peek);
  useEffect(() => queue.markShown(phrase), [phrase, queue]);

  useEffect(() => {
    if (activityCopy[activity].length < 2) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;
    function sync() {
      window.clearInterval(timer);
      if (!document.hidden && !reduced.matches) {
        timer = window.setInterval(() => {
          // A tick can already be queued when visibility or motion preferences change.
          if (!document.hidden && !reduced.matches) setPhrase(queue.peek());
        }, ACTIVITY_CAPTION_MS);
      }
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    reduced.addEventListener("change", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      reduced.removeEventListener("change", sync);
    };
  }, [activity, queue]);

  // The existing status region announces the phase once, independently of rotating copy.
  return (
    <span className="chat-activity" data-activity={activity} aria-hidden="true">
      <ActivityIcon activity={activityIconFor(activity, phrase)} />
      <span key={phrase}>{t(phrase)}</span>
    </span>
  );
}
