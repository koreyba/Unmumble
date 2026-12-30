import type { ReactNode } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Button, ButtonLink, Card, CheckIcon, ChevronRightIcon } from "@/app/components/ui";
import { ratingOptions } from "@/app/components/workspace/repeat-format";
import type { League, PersonalProgress } from "@/lib/progress/model";
import { Spark } from "./art";

export function ReviewStats({ personal }: { personal: PersonalProgress }) {
  const t = useTranslate();
  const { week, previous, ratings, recall } = personal;
  const max = Math.max(1, ...week.map(day => day.points));
  const attempts = Object.values(ratings).reduce((sum, n) => sum + n, 0);
  const dayName = new Intl.DateTimeFormat(document.documentElement.lang || "en", { weekday: "short", timeZone: "UTC" });
  return (
    <>
      <Card as="section" className="progress-week">
        <div className="progress-heading">
          <h2>{t("progress.week")}</h2>
          <span>{t("practice.time.last7Days")}</span>
        </div>
        <div className="progress-summary">
          <strong>{week.reduce((sum, day) => sum + day.points, 0)}</strong>
          <p>{t("progress.previous", { count: previous })}</p>
        </div>
        <ol className="progress-bars">
          {week.map(({ date, points }) => (
            <li key={date}>
              <b>{points}</b>
              <span style={{ height: Math.max(3, points / max * 64) }} />
              <time dateTime={date} title={date}>{dayName.format(new Date(date))}</time>
            </li>
          ))}
        </ol>
      </Card>
      <Card as="section" className="progress-recall">
        <h2>{t("progress.recall")}</h2>
        <div className="progress-summary">
          <strong>{recall === null ? "—" : recall + "%"}</strong>
          {attempts > 0 && <span>{attempts - ratings.again} / {attempts}</span>}
        </div>
        <p>{t(recall === null ? "progress.noRecall" : "progress.recallHint")}</p>
        {attempts > 0 && <>
          <div aria-hidden="true" className="progress-meter">
            {ratingOptions.map(({ value }) => <i key={value} data-rating={value} style={{ flex: ratings[value] }} />)}
          </div>
          <dl>{ratingOptions.map(({ label, value }) => (
            <div key={value}>
              <dt><i data-rating={value} />{t(label)}</dt>
              <dd>{ratings[value]}</dd>
            </div>
          ))}</dl>
        </>}
      </Card>
    </>
  );
}

export function ChatChallenge({ chat, messages }: Pick<PersonalProgress, "chat" | "messages">) {
  const t = useTranslate();
  return (
    <Card as="section" className="progress-chat">
      <h2>{t("progress.challenge")}</h2>
      <div className="progress-summary">
        <strong>{chat.words} {chat.words < 3 && <small>/ 3</small>}</strong>
        {chat.words >= 3 && <CheckIcon size={28} />}
      </div>
      <p>{t("progress.chatWords", { count: chat.withVoice })}</p>
      <p>{t("progress.messages")} · {messages}</p>
      <ButtonLink native href="/chat" pill>{t("chat.title")} <ChevronRightIcon size={16} /></ButtonLink>
    </Card>
  );
}

export function Leaderboard({ league, saving, onChange, children }: {
  league: League | null; saving: boolean; onChange: (joined: boolean) => void; children: ReactNode;
}) {
  const t = useTranslate();
  const me = league?.rows.find(row => row.me);
  return (
    <Card as="section" className="progress-league">
      <h2>{t("progress.league")}</h2>
      <p>{t("progress.leagueHint")}</p>
      {league && me ? (
        <>
          <div className="progress-heading">
            <strong>{me.points ? t("progress.rank", { rank: me.rank, total: league.participants }) : t("progress.unranked")}</strong>
            <span>{t("progress.points")} · {me.points}</span>
          </div>
          {league.gap !== undefined && <p>{t("progress.gap", { count: league.gap })}</p>}
          <ul>
            {league.rows.filter(row => row.me || row.points > 0).map(({ alias, me, rank, points }) => (
              <li key={alias} data-me={me}>
                <span>{points ? "#" + rank : "—"}</span>
                <span>{me && <b>{t("chat.you")} </b>}{alias}</span>
                {rank <= 3 && points > 0 && <Spark />}
                <strong>{points}</strong>
              </li>
            ))}
          </ul>
          {league.participants === 1 && <p>{t("progress.alone")}</p>}
        </>
      ) : <p>{t("progress.privacy")}</p>}
      {children}
      <Button disabled={saving} onClick={() => onChange(!league)} variant={league ? "ghost" : "secondary"} pill>
        {t(league ? "progress.leave" : "progress.join")}
      </Button>
    </Card>
  );
}
