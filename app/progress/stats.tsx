import { useState, type ReactNode } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Button, ButtonLink, Card, CheckIcon, ChevronRightIcon, Switch } from "@/app/components/ui";
import { ratingOptions } from "@/app/components/workspace/repeat-format";
import type { League, LeagueChange, PersonalProgress } from "@/lib/progress/model";
import { MessageIcon, MicrophoneIcon } from "@/app/components/ai-chat-icons";
import { Conversation, Trophy } from "./art";
import "./community.css";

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
        <div aria-hidden="true" className="progress-meter">
          {ratingOptions.map(({ value }) => <i key={value} data-rating={value} style={{ flex: ratings[value] }} />)}
        </div>
        <dl>{ratingOptions.map(({ label, value }) => (
          <div key={value}>
            <dt><i data-rating={value} />{t(label)}</dt>
            <dd>{ratings[value]}</dd>
          </div>
        ))}</dl>
      </Card>
    </>
  );
}

export function ChatChallenge({ chat, messages }: Pick<PersonalProgress, "chat" | "messages">) {
  const t = useTranslate();
  const complete = chat.words >= 3;
  return (
    <Card as="section" className="progress-chat">
      <div className="progress-intro">
        <div className="progress-headline">
          <div>
            <h2>{t("progress.words")}</h2>
            <div className="progress-summary">
              <strong>{chat.words}{!complete && <small> / 3</small>}</strong>
              {complete && <span className="progress-success"><CheckIcon size={16} />{t("progress.done")}</span>}
            </div>
          </div>
          <Conversation />
        </div>
        <div className="progress-steps" aria-hidden="true">
          {[1, 2, 3].map(step => <i key={step} data-filled={step <= chat.words} />)}
        </div>
        <p>{t("progress.chatWords")}</p>
      </div>
      <dl>
        <div><dt><MessageIcon size={18} />{t("progress.messages")}</dt><dd>{messages}</dd></div>
        <div><dt><MicrophoneIcon />{t("progress.chatVoice")}</dt><dd>{chat.withVoice}</dd></div>
      </dl>
      <ButtonLink native href="/chat" pill>{t("chat.title")} <ChevronRightIcon size={16} /></ButtonLink>
    </Card>
  );
}

function Participant({ row }: { row: League["rows"][number] }) {
  const t = useTranslate();
  const label = row.name || (row.me ? t("chat.you") : "");
  return (
    <span className="progress-participant">
      {label ? <><bdi>{label}</bdi> <bdi className="progress-id">({row.alias})</bdi></> : row.alias}
    </span>
  );
}

function Standings({ rows }: Pick<League, "rows">) {
  return (
    <ul>
      {rows.filter(row => row.me || row.points > 0).map(row => (
        <li key={row.alias} data-me={row.me} aria-current={row.me || undefined}>
          <span className="progress-rank" data-rank={row.points ? row.rank : undefined}>{row.points ? "#" + row.rank : "—"}</span>
          <Participant row={row} />
          <strong>{row.points}</strong>
        </li>
      ))}
    </ul>
  );
}

export function Leaderboard({ league, saving, onChange, children, ready }: {
  league: League | null; saving: boolean; onChange: (change: LeagueChange) => void; children: ReactNode; ready: number;
}) {
  const t = useTranslate();
  const [shareOnJoin, setShareOnJoin] = useState(true);
  const me = league?.rows.find(row => row.me);
  const hasPeers = league?.rows.some(row => !row.me && row.points > 0);

  function changeMembership() {
    if (league) {
      setShareOnJoin(league.shareName);
      onChange({ joined: false });
    } else {
      onChange({ joined: true, shareName: shareOnJoin });
    }
  }

  return (
    <Card as="section" className="progress-league">
      <div className="progress-intro">
        <div className="progress-headline">
          <div>
            <h2>{t("progress.league")}</h2>
            {me
              ? <div className="progress-summary"><strong>{me.points}</strong>{t("progress.points")}</div>
              : <p>{t("progress.peers")}</p>}
          </div>
          <Trophy />
        </div>
        <p>{t("progress.leagueHint")}</p>
      </div>
      {league && me ? (
        <div className="progress-standing">
          <strong>{me.points ? t("progress.rank", { rank: me.rank, total: league.participants }) : t("progress.unranked")}</strong>
          {league.gap !== undefined && <p>{t("progress.gap", { count: league.gap })}</p>}
          {league.participants === 1 && <p>{t("progress.alone")}</p>}
          {!hasPeers && <p className="progress-alias"><Participant row={me} /></p>}
        </div>
      ) : <p>{t("progress.privacy")}</p>}
      {hasPeers && league && <Standings rows={league.rows} />}
      {children}
      <div className="progress-actions">
        <Switch disabled={saving} checked={league ? league.shareName : shareOnJoin}
          onCheckedChange={shareName => league ? onChange({ shareName }) : setShareOnJoin(shareName)}>
          {t("progress.shareName")}
        </Switch>
        {me?.points === 0 && ready > 0 && (
          <ButtonLink native href="/practice?tab=review" pill>{t("progress.start")} <ChevronRightIcon size={16} /></ButtonLink>
        )}
        <Button disabled={saving} onClick={changeMembership} variant={league ? "ghost" : "secondary"} pill>
          {t(league ? "progress.leave" : "progress.join")}
        </Button>
      </div>
    </Card>
  );
}
