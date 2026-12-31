import type { CSSProperties } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Spark } from "@/app/progress/art";
import { Notice } from "@/app/components/ui";
import type { TodayProgress } from "@/lib/progress/today";
import type { ReviewNewItem } from "@/lib/vocabulary/spaced-repetition";
import type { EventSnapshot } from "./use-review-command";
import { UNDO_MS } from "./use-swipe-removal";

export type RecentOutcome = {
  key: number;
  phraseId: string;
  text: string;
  eventId?: string;
  previousEvent?: EventSnapshot;
  nextEvent?: EventSnapshot;
  debounced: boolean;
  whenLabel: string;
  movedToLearned: boolean;
  progress?: TodayProgress;
  /** Set when "Add to learned" moved the card, so there is no practice event to undo. */
  addedItem?: ReviewNewItem;
};

function outcomeMessage(t: ReturnType<typeof useTranslate>, outcome: RecentOutcome) {
  if (outcome.movedToLearned) return t("repeat.movedToLearned");
  if (outcome.debounced) return `${t("repeat.updatedSession")} (${outcome.whenLabel})`;
  return t("repeat.saved", { when: outcome.whenLabel });
}

function ReviewReward({ today, goal }: TodayProgress) {
  const t = useTranslate();
  const reached = today === goal;
  const remaining = (count: number) => 100 * Math.max(0, 1 - count / goal);
  return (
    <div className="repeat-reward" data-goal={reached || undefined}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="3">
        <circle cx="10" cy="10" r="8" opacity=".22" />
        <circle cx="10" cy="10" r="8" pathLength="100" strokeDasharray="100"
          style={{ "--previous-offset": remaining(today - 1) } as CSSProperties}
          strokeDashoffset={remaining(today)} strokeLinecap="round" transform="rotate(-90 10 10)" />
      </svg>
      <span className="ui-visually-hidden">{t("progress.cards")}</span>
      <strong>{`+1 XP · ${today}/${goal}`}</strong>
      {reached && <span><Spark />{t("progress.done")}</span>}
    </div>
  );
}

export function ReviewOutcome({ lastOutcome, controlsDisabled, undoLastOutcome }: {
  lastOutcome: RecentOutcome;
  controlsDisabled: boolean;
  undoLastOutcome: () => Promise<void>;
}) {
  const t = useTranslate();
  return (
    <Notice
      action={lastOutcome.eventId || lastOutcome.addedItem ? (
        <button disabled={controlsDisabled} onClick={() => void undoLastOutcome()} type="button">
          {t("library.undo")}
        </button>
      ) : undefined}
      className="practice-undo"
      tone="success"
    >
      <div>{lastOutcome.text} · {outcomeMessage(t, lastOutcome)}</div>
      {lastOutcome.progress?.credited && <ReviewReward key={`xp-${lastOutcome.key}`} {...lastOutcome.progress} />}
      <span aria-hidden="true" key={lastOutcome.key} style={{ animationDuration: `${UNDO_MS}ms` }} />
    </Notice>
  );
}
