import { useContext, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ChatActivity } from "@/lib/ai-chat/activity/contract";
import { activityCopy, activityIconFor, activityLabels, type ActivityPhrase } from "@/lib/ai-chat/activity/copy";
import { captionDelay, type ActivityRotation } from "@/lib/ai-chat/activity/rotation";
import { ActivityIcon } from "./activity-icon";
import { ChatCopy } from "./native-copy";

export function ActivityIndicator({ activity, rotation }: Readonly<{
  activity: ChatActivity;
  rotation: ActivityRotation;
}>) {
  const { message, loading } = useContext(ChatCopy);
  const [shown, setShown] = useState<{ phase: ChatActivity; phrase: ActivityPhrase } | null>(null);
  const started = useRef(0);
  const hiddenAt = useRef<number | null>(null);
  const pending = activity !== shown?.phase;

  // Read only the latest phase at the deadline. Intermediate events neither
  // consume phrases nor restart the timer while a different phase is pending.
  const advance = useEffectEvent(() => {
    setShown({ phase: activity, phrase: rotation(activity).peek() });
  });

  useLayoutEffect(() => {
    if (loading || !shown) return;
    started.current = performance.now();
    hiddenAt.current = null;
    rotation(shown.phase).markShown(shown.phrase);
  }, [shown, rotation, loading]);

  useLayoutEffect(() => {
    if (loading) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;
    function sync() {
      window.clearTimeout(timer);
      const now = performance.now();
      if (document.hidden) {
        hiddenAt.current ??= now;
        return;
      }
      // Wait until the first visible frame with a catalog before drawing a phrase.
      if (!shown) return advance();
      if (hiddenAt.current !== null) {
        started.current += now - hiddenAt.current;
        hiddenAt.current = null;
      }
      const rotate = !reduced.matches && activityCopy[shown.phase].length > 1;
      const delay = captionDelay(now - started.current, pending, rotate);
      if (delay === 0) advance();
      else if (delay !== null) timer = window.setTimeout(sync, delay);
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    reduced.addEventListener("change", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
      reduced.removeEventListener("change", sync);
    };
  }, [pending, shown, loading]);

  if (!shown || loading) {
    return <span className="chat-activity" aria-hidden="true"><ActivityIcon activity="waiting" /></span>;
  }

  // Announce only the displayed phase in the existing live chat log.
  const label = message(activityLabels[shown.phase]);
  const caption = message(shown.phrase);
  return (
    <>
      <span className="ai-chat-visually-hidden chat-activity-label" lang={label.lang}>{label.text}</span>
      <span className="chat-activity" data-activity={shown.phase} lang={caption.lang} aria-hidden="true">
        <ActivityIcon activity={activityIconFor(shown.phase, shown.phrase)} />
        <span key={shown.phrase}>{caption.text}</span>
      </span>
    </>
  );
}
