import { useEffect, useRef, useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Button, ButtonLink, Card, CheckIcon, ChevronRightIcon, InfoPopover } from "@/app/components/ui";
import { GOALS, STAR_BONUS, WEEK_BONUS, type PersonalProgress } from "@/lib/progress/model";
import { Flame, Medal, Spark } from "./art";

type Personal = { personal: PersonalProgress };

function ProgressHelp({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (open) content.current?.closest('[role="dialog"]')?.scrollIntoView({ block: "nearest" });
  }, [open]);

  return (
    <InfoPopover label={title} title={title} open={open} onOpenChange={setOpen} align="end">
      <span ref={content}>{text}</span>
    </InfoPopover>
  );
}

export function Experience({ total }: { total: number }) {
  const t = useTranslate();
  return (
    <div className="progress-xp">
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
  return { href: "/library", label: "nav.library", hint: empty ? "progress.first" : "progress.caughtUp" };
}

export function DailyGoal({ personal, saving, onChange }: Personal & {
  saving: boolean; onChange?: (goal: number) => void;
}) {
  const t = useTranslate();
  const { goal, week } = personal;
  const today = week[6].points;
  const complete = today >= goal;
  const action = nextAction(personal, complete);
  return (
    <Card as="section" className="progress-goal">
      <div className="progress-ring" role="progressbar" aria-label={t("progress.cards")}
        aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(today, goal)} aria-valuetext={`${today} / ${goal}`}>
        <svg aria-hidden="true" viewBox="0 0 124 124">
          <defs>
            <linearGradient id="goal-sun" x1="0" x2="1" y1="0" y2="1">
              <stop stopColor="#f73938" /><stop offset=".6" stopColor="#ff6643"/><stop offset="1" stopColor="#ffb02f"/>
            </linearGradient>
          </defs>
          <circle cx="62" cy="62" r="55" stroke="var(--hairline)" />
          <circle cx="62" cy="62" r="55" stroke="url(#goal-sun)" pathLength="100"
            strokeLinecap="round" strokeDasharray="100" strokeDashoffset={100 * (1 - Math.min(1, today / goal))} />
        </svg>
        <span><b>{today}</b> / {goal}</span>
        <small>{t("progress.cards")}</small>
      </div>
      <div className="progress-goal-copy">
        <h2 aria-live="polite">{t(complete ? "progress.done" : "progress.goal")}</h2>
        {onChange && <div role="group" aria-label={t("progress.goal")} className="progress-picker">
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

export function Streak({ personal }: Personal) {
  const t = useTranslate();
  const { streak, visitedToday, best } = personal;
  const step = streak ? (streak - 1) % 7 + 1 : 0;
  const prompt = visitedToday && step === 7 ? "progress.earned"
    : visitedToday && step === 6 ? "progress.tomorrow" : "progress.bonus";
  return (
    <Card as="section" className="progress-streak">
      <div className="progress-run">
        <Flame />
        <strong>{streak}</strong>
        <div><h2>{t("progress.streak")}</h2><p>{t("progress.best", { count: best })}</p></div>
      </div>
      <div className="progress-days" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} data-earned={i < step}>
            {i === 6 ? <Spark /> : i < step ? <CheckIcon /> : i + 1}
          </span>
        ))}
      </div>
      <p>{t(prompt, { bonus: WEEK_BONUS })}</p>
    </Card>
  );
}

const destinations = {
  saved: "/library", reviews: "/practice?tab=review", learned: "/practice?tab=learnt", listened: "/library", videos: "/videos", words: "/chat",
};

export function Achievements({ personal }: Personal) {
  const t = useTranslate();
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
        {personal.badges.map(({ id, count, stars, next }) => (
          <li key={id}>
            <a href={destinations[id]} data-unlocked={stars > 0}>
              <Medal id={id} />
              <span className="progress-stars" role="img" aria-label={t("progress.stars", { count: stars })}>
                {[1, 2, 3].map(n => <Spark key={n} filled={n <= stars} />)}
              </span>
              <span className="progress-count">{count}{next && <small> / {next}</small>}</span>
              <span>{t("progress." + id)}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
