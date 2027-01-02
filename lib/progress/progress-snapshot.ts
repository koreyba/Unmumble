import { languageFilter } from "../learning-context.ts";
import { localDateOf } from "../vocabulary/page-filters.ts";
import { activityQuery } from "./activity-query.ts";
import { awardsQuery } from "./award-claims.ts";
import { chatPractice, type ChatMessage } from "./chat.ts";
import { chatVocabulary, chatWindow, sentMessageTimes } from "./chat-window.ts";
import { leagueQuery, projectLeague } from "./league-query.ts";
import { DEFAULT_GOAL, type Activity, type ProgressEvent } from "./model.ts";
import { settingsQuery, type ProgressChange } from "./settings.ts";

export async function progressSnapshot(
  db: D1Database,
  userId: string,
  timeZone: string,
  now: Date,
  change?: ProgressChange,
) {
  // A single snapshot includes any settings change, corrections and undo.
  const [settings, history, peers, awards, totals, playback, sent, messages, words] = await db.batch<Record<string, unknown>>([
    settingsQuery(db, userId, change),
    db.prepare(`
      SELECT phrase_id AS phraseId, practiced_at AS practicedAt, rating
      FROM phrase_practice_events e JOIN phrases p ON p.id = e.phrase_id AND ${languageFilter("p")}
      WHERE user_id = ? AND practiced_at <= ?
      ORDER BY practiced_at, e.id
    `).bind(userId, now.toISOString()),
    leagueQuery(db, userId, now),
    awardsQuery(db, userId),
    activityQuery(db, userId, timeZone, now),
    db.prepare(`SELECT day FROM progress_playback_days WHERE user_id = ? AND ${languageFilter()}`).bind(userId),
    sentMessageTimes(db, userId),
    chatWindow(db, userId),
    chatVocabulary(db, userId),
  ]);
  const earned = Object.fromEntries(awards.results.map(row => [String(row.track), Number(row.stars)]));
  // Playback already has a calendar label. Reinterpret chat instants in the selected zone.
  const days = new Set(playback.results.map(row => String(row.day)));
  const asOf = now.getTime();
  for (const { sentAt } of sent.results) {
    if (typeof sentAt === "string" && Date.parse(sentAt) <= asOf) days.add(localDateOf(sentAt, timeZone));
  }
  const activity: Activity = {
    ...totals.results[0] as Omit<Activity, "chat" | "awards" | "messages" | "additionalPracticeDays">,
    additionalPracticeDays: days,
    messages: sent.results.length,
    awards: earned,
    chat: chatPractice(words.results as { text: string }[], messages.results as ChatMessage[]),
  };
  return {
    createdAt: settings.results[0]?.created_at,
    goal: Number(settings.results[0]?.goal ?? DEFAULT_GOAL),
    history: history.results as ProgressEvent[],
    activity,
    earned,
    league: projectLeague(peers.results),
  };
}
