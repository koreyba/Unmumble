import type { CSSProperties } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { CheckIcon } from "@/app/components/ui";
import type { Feedback } from "@/lib/progress/feedback";
import type { PersonalProgress } from "@/lib/progress/model";

export function GoalRing({ personal, feedback }: { personal: PersonalProgress; feedback?: Feedback }) {
  const t = useTranslate();
  const { goal, week } = personal;
  const today = week[6].points;
  const ratio = Math.min(1, today / goal);
  const from = feedback?.from;
  const grows = from !== undefined && from < goal;
  const style = {
    "--previous": grows ? from / goal : ratio,
    "--fraction": ratio,
  } as CSSProperties;
  return (
    <div className="progress-ring" role="progressbar" aria-label={t("progress.cards")}
      aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(today, goal)} aria-valuetext={`${today} / ${goal}`}
      style={style} data-grow={grows}>
      <svg key={today} aria-hidden="true" viewBox="0 0 124 124">
        <defs>
          <linearGradient id="goal-sun" x1="0" x2="1" y1="0" y2="1">
            <stop stopColor="#f73938" /><stop offset=".6" stopColor="#ff6643"/><stop offset="1" stopColor="#ffb02f"/>
          </linearGradient>
        </defs>
        <circle cx="62" cy="62" r="55" stroke="var(--hairline)" />
        {today > 0 && <>
          <circle className="progress-arc" cx="62" cy="62" r="55" stroke="url(#goal-sun)" pathLength="100"
            strokeLinecap="round" strokeDasharray="100" strokeDashoffset={100 * (1 - ratio)} />
          <circle className="progress-tip" cx="117" cy="62" r="2.8" fill="white" />
        </>}
      </svg>
      <span><b>{today}</b> / {goal}</span>
      <small>{t("progress.cards")}</small>
      {today >= goal && <i aria-hidden="true" className="progress-complete"><CheckIcon size={18} /></i>}
    </div>
  );
}
