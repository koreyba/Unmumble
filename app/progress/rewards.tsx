import { clientLanguage, languages } from "@/lib/learning-language";
import { useEffect, useRef, useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Button, ButtonLink, Card, CheckIcon, ChevronRightIcon, InfoPopover } from "@/app/components/ui";
import { GOALS, STAR_BONUS, WEEK_BONUS, type PersonalProgress, type ProgressResponse } from "@/lib/progress/model";
import { stageProgress } from "@/lib/progress/milestones";
import type { Feedback } from "@/lib/progress/feedback";
import { GoalRing } from "./goal-ring";
import { MedalDetails } from "./medal-details";
import { Flame, Medal, Spark } from "./art";

type Awards = Pick<ProgressResponse, "newStars">;
type Personal = { personal: PersonalProgress };

function ProgressHelp({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (open) content.current?.closest('[role="dialog"]')?.scrollIntoView({ block: "nearest" });
  }, [open]);

  return (
    <div onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <InfoPopover label={title} title={title} open={open} onOpenChange={setOpen} align="end">
        <span ref={content}>{text}</span>
      </InfoPopover>
    </div>
  );
}

export function Experience({ total, newStars }: { total: number } & Awards) {
  const bonus = Object.values(newStars ?? {}).reduce((sum, n) => sum + n, 0) * STAR_BONUS;
  const t = useTranslate();
  return (
    <div className="progress-xp">
      {bonus > 0 && <span className="progress-award-xp" role="status">{`+${bonus} XP`}</span>}
      <Spark />
      <strong>{total}</strong> {t("progress.total")}
      <ProgressHelp title={t("progress.total")} text={t("progress.xpHelp", { star: STAR_BONUS, bonus: WEEK_BONUS })} />
    </div>
  );
}

function nextAction({ ready, waiting, badges }: PersonalProgress, complete: boolean) {
  const empty = badges.find(b => b.id === "saved")?.count === 0;
  if (complete && !empty) return { href: "/chat", label: "chat.title", hint: "progress.challenge" };
  if (ready) return { href: "/practice?tab=review", label: "progress.start", hint: "progress.rule" };
  if (waiting) return { href: "/practice?tab=to_learn", label: "practice.toLearn", hint: "progress.choose" };
  if (!languages[clientLanguage()].catalog) {
    return { href: "/practice", label: "library.practice", hint: empty ? "progress.first" : "progress.caughtUp" };
  }
  return { href: "/library", label: "nav.library", hint: empty ? "progress.first" : "progress.caughtUp" };
}

export function DailyGoal({ personal, feedback, saving, onChange }: Personal & {
  feedback?: Feedback;
  saving: boolean; onChange?: (goal: number) => void;
}) {
  const t = useTranslate();
  const { goal, week } = personal;
  const today = week[6].points;
  const complete = today >= goal;
  const action = nextAction(personal, complete);
  return (
    <Card as="section" className="progress-goal">
      <GoalRing personal={personal} feedback={feedback} />
      <div className="progress-goal-copy">
        <h2 aria-live="polite">
          <span aria-hidden={complete}>{t("progress.goal")}</span>
          <span aria-hidden={!complete}>{t("progress.done")}</span>
        </h2>
        {onChange && <div role="group" aria-label={t("progress.goal")} className="progress-picker" data-goal={goal}>
          {GOALS.map(value => (
            <Button key={value} aria-pressed={value === goal} disabled={saving}
              onClick={() => value !== goal && onChange(value)} size="sm" pill>{value}</Button>
          ))}
        </div>}
        <ButtonLink native variant="primary" pill href={action.href}>
          {t(action.label)} <ChevronRightIcon size={16} />
        </ButtonLink>
      </div>
      <p>{t(action.hint)}</p>
    </Card>
  );
}

export function Streak({ personal, newDay }: Personal & { newDay?: boolean }) {
  const t = useTranslate();
  const { streak, practicedToday, best } = personal;
  // A completed set stays visible on its last day. Tomorrow starts the next set.
  const step = streak % 7 || (practicedToday ? 7 : 0);
  const prompt = step === 7 ? "progress.earned"
    : step !== 6 ? "progress.bonus"
    : practicedToday ? "progress.tomorrow" : "progress.todayBonus";
  return (
    <Card as="section" className="progress-streak" data-arrival={newDay}>
      <div className="progress-run">
        <Flame />
        <strong>{streak}</strong>
        <div><h2>{t("progress.streak")}</h2><p>{t("progress.best", { count: best })}</p></div>
      </div>
      <div className="progress-days" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} data-earned={i < step} data-current={i + 1 === step}>
            {i === 6 ? <Spark /> : i < step ? <CheckIcon /> : i + 1}
          </span>
        ))}
      </div>
      <div className="progress-streak-hint">
        <p>{t(prompt, { bonus: WEEK_BONUS })}</p>
        {personal.tomorrow > 0 && <p>{t("progress.dueTomorrow", { count: personal.tomorrow })}</p>}
      </div>
    </Card>
  );
}

export function Achievements({ personal, newStars }: Personal & Awards) {
  const t = useTranslate();
  const [selected, setSelected] = useState<number>();
  return (
    <section className="progress-collection">
      <div className="progress-heading">
        <h2>{t("progress.achievements")}</h2>
        <div className="progress-explain">
          <span>{t("progress.star", { count: STAR_BONUS })}</span>
          <ProgressHelp title={t("progress.achievements")} text={t("progress.tracked")} />
        </div>
      </div>
      <ul className="progress-badges">
        {personal.badges.map((badge, index) => {
          const { id, count, stars, next } = badge;
          return (
            <li key={id}>
              <button type="button" aria-haspopup="dialog" data-track={id} data-unlocked={stars > 0}
                data-awarded={!!newStars?.[id]} onClick={event => {
                  // WebKit does not focus buttons on tap. Give the sheet a return target.
                  event.currentTarget.focus({ preventScroll: true });
                  setSelected(index);
                }}>
                <span className="progress-emblem">
                  <svg aria-hidden="true" className="progress-halo" viewBox="0 0 100 100">
                    <circle cx="50" cy="50" r="47" />
                    <circle cx="50" cy="50" r="47" pathLength="100" strokeDasharray="100"
                      strokeDashoffset={100 * (1 - stageProgress(badge))} />
                  </svg>
                  <Medal id={id} />
                  <span className="progress-stars" role="img" aria-label={t("progress.stars", { count: stars })}>
                    <span data-new={!!newStars?.[id]}><Spark filled={stars > 0} /></span>
                    {stars}
                  </span>
                </span>
                <span className="progress-count">{count}<small> / {next}</small></span>
                <span>{t("progress." + id)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {selected !== undefined && (
        <MedalDetails personal={personal} index={selected} onChange={setSelected} onClose={() => setSelected(undefined)} />
      )}
    </section>
  );
}
