import { useEffect, useState } from "react";
import type { ChatActivity } from "@/lib/ai-chat/activity/contract";
import { activityCopy, activityIconFor } from "@/lib/ai-chat/activity/copy";
import { useTranslate } from "../interface-language";
import { ActivityIcon } from "./activity-icon";

// Use a stable starting phrase across the submitted → streaming transition.
export function ActivityIndicator({ activity, turnId }: Readonly<{ activity: ChatActivity; turnId: string }>) {
  const t = useTranslate();
  const phrases = activityCopy[activity];
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (phrases.length < 2) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = window.setInterval(() => {
      if (!document.hidden && !reduced.matches) setOffset(current => current + 1);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [phrases]);

  // All turn IDs end with a random UUID. One hex digit would limit short phases to 16 choices.
  const seed = Number.parseInt(turnId.slice(-8), 16) || 0;
  const phrase = phrases[(seed + offset) % phrases.length];
  // The existing status region announces the phase once, independently of rotating copy.
  return (
    <span className="chat-activity" data-activity={activity} aria-hidden="true">
      <ActivityIcon activity={activityIconFor(activity, phrase)} />
      <span key={phrase}>{t(phrase)}</span>
    </span>
  );
}
