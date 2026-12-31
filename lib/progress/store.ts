import { ANSWER_PREFIX } from "../ai-chat/exercise/protocol.ts";
import { preferredName, type NameFields } from "../preferred-name.ts";
import { localDateOf, localDayBoundsIso } from "../vocabulary/page-filters.ts";
import { chatPractice, type ChatMessage } from "./chat.ts";
import { eligibleSpecialBadges } from "./special-eligibility.ts";
import { grantAutomaticBadges } from "./special-store.ts";
import { legacySlots } from "./milestones.ts";
import { buildProgress, DEFAULT_GOAL, type AchievementId, type Activity, type LeagueChange, type ProgressEvent, type ProgressResponse } from "./model.ts";

export type ProgressChange = { goal: number } | LeagueChange | { claim: true };

export function isSharedDemo(userId: string) {
  return userId.startsWith("demo:");
}

function newAlias() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => alphabet[byte % alphabet.length]).join("");
}

function settingsQuery(db: D1Database, userId: string, change?: ProgressChange) {
  if (!change || "claim" in change) {
    return db.prepare(`
      SELECT s.goal, u.created_at FROM users u
      LEFT JOIN progress_settings s ON s.user_id = u.id WHERE u.id = ?
    `).bind(userId);
  }
  if ("goal" in change) {
    return db.prepare(`
      INSERT INTO progress_settings (user_id, goal) VALUES (?, ?)
      ON CONFLICT(user_id) DO UPDATE SET goal = excluded.goal
      RETURNING goal
    `).bind(userId, change.goal);
  }
  if (!("joined" in change)) {
    // Another tab may have left. Keep the name private and return the actual goal.
    return db.prepare(`
      UPDATE progress_settings SET league_share_name = CASE WHEN league_alias IS NULL THEN 0 ELSE ? END
      WHERE user_id = ? RETURNING goal
    `).bind(Number(change.shareName), userId);
  }
  if (!change.joined) {
    return db.prepare("UPDATE progress_settings SET league_alias = NULL, league_share_name = 0 WHERE user_id = ? RETURNING goal")
      .bind(userId);
  }
  // Retrying a join preserves the alias and any later privacy choice.
  return db.prepare(`
    INSERT INTO progress_settings (user_id, league_alias, league_share_name) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      league_alias = coalesce(progress_settings.league_alias, excluded.league_alias),
      league_share_name = CASE WHEN progress_settings.league_alias IS NULL THEN excluded.league_share_name
                               ELSE progress_settings.league_share_name END
    RETURNING goal
  `).bind(userId, newAlias(), change.shareName ? 1 : 0);
}

type LeagueRow = NameFields & {
  alias: string; me: number; points: number; rank: number; participants: number; gap: number | null;
  league_share_name: number;
};

function leagueQuery(db: D1Database, userId: string, now: Date) {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7); // Monday, 00:00 UTC.
  // Drive the join from the viewer so non-members skip the league entirely.
  // The ten-byte UTC date prefix makes each card worth one point per day.
  return db.prepare(`
    WITH scores AS (
      SELECT member.league_alias AS alias, member.user_id = viewer.user_id AS me,
             count(DISTINCT substr(event.practiced_at, 1, 10) || event.phrase_id) AS points
      FROM progress_settings AS viewer
      CROSS JOIN progress_settings AS member
      LEFT JOIN phrase_practice_events AS event
        ON event.user_id = member.user_id AND event.practiced_at BETWEEN ?2 AND ?3
      WHERE viewer.user_id = ?1 AND viewer.league_alias IS NOT NULL AND member.league_alias IS NOT NULL
      GROUP BY member.league_alias
    ), ranked AS (
      SELECT alias, me, points, rank() OVER (ORDER BY points DESC) AS rank,
             count(*) OVER () AS participants, max(CASE WHEN me THEN points END) OVER () AS my_points
      FROM scores
    ), leaders AS (
      SELECT alias, me, points, rank, participants FROM ranked
      ORDER BY rank, alias LIMIT 3
    ), nearest AS (
      SELECT alias, me, points, rank, participants FROM ranked
      ORDER BY me DESC, abs(points - my_points), rank, alias LIMIT 5
    )
    SELECT visible.*, member.league_share_name, profile.given_name, profile.preferred_name,
           coalesce(profile.display_name, '') AS display_name,
           (SELECT min(points - my_points) FROM ranked WHERE points > my_points AND my_points > 0) AS gap
    FROM (SELECT * FROM leaders UNION SELECT * FROM nearest) AS visible
    JOIN progress_settings AS member ON member.league_alias = visible.alias
    LEFT JOIN users AS profile ON profile.id = member.user_id
      AND (visible.me OR (visible.points > 0 AND member.league_share_name = 1))
    ORDER BY rank, alias
  `).bind(userId, start.toISOString(), now.toISOString());
}

const SAVED_CARDS = "progress.user_id = ?1 AND progress.status IN ('to_learn', 'learning_now', 'learnt', 'learned')";
const SENT_MESSAGES = `
  FROM ai_chats c JOIN ai_chat_messages m ON m.chat_id = c.id
  WHERE c.user_id = ?1 AND m.role = 'user' AND m.status = 'complete'
`;
const FREE_CHAT = `${SENT_MESSAGES} AND m.client_message_id NOT GLOB ?2`;

// The initial carry uses the same window as the challenge, right before the first tracked turn.
export function chatWindow(db: D1Database, userId: string) {
  // Restrict the window before reading message bodies. Retries reuse their user message.
  return db.prepare(`
    SELECT content, client_message_id AS clientMessageId, created_at AS sentAt FROM ai_chat_messages
    WHERE rowid IN (
      SELECT m.rowid ${FREE_CHAT}
      ORDER BY m.created_at DESC, m.chat_id, m.sequence DESC LIMIT 50
    )
  `).bind(userId, ANSWER_PREFIX + "*");
}

export function chatVocabulary(db: D1Database, userId: string, sending = false) {
  return db.prepare(`
    SELECT p.text FROM phrase_progress progress JOIN phrases p ON p.id = progress.phrase_id
    WHERE ${SAVED_CARDS} AND (p.source_type = 'preset' OR p.owner_id = ?1)
      AND (?3 OR EXISTS (SELECT 1 ${FREE_CHAT}))
  `).bind(userId, ANSWER_PREFIX + "*", Number(sending));
}

// Every track gained a milestone before the former third star. Keep that star
// worth four levels even if an older Worker grants it during a rolling deploy.
const AWARD_LEVEL = "max(level, CASE stars WHEN 3 THEN 4 ELSE stars END)";

export function awardsQuery(db: D1Database, userId: string) {
  return db.prepare(`SELECT track, ${AWARD_LEVEL} AS stars FROM progress_awards WHERE user_id = ?`).bind(userId);
}

async function claimAwards(
  db: D1Database,
  userId: string,
  createdAt: string,
  upgrades: { id: AchievementId; stars: number }[],
): Promise<ProgressResponse["newStars"]> {
  if (!upgrades.length) return;
  // Another tab may have claimed one or more levels since our initial read.
  // Read the baseline in the same transaction and only announce actual writes.
  const [before, ...writes] = await db.batch<{ track: AchievementId; stars: number }>([
    awardsQuery(db, userId),
    ...upgrades.map(({ id, stars: level }) => db.prepare(`
      INSERT INTO progress_awards (user_id, track, stars, level)
      SELECT id, ?, ?, ? FROM users WHERE id = ? AND created_at = ?
      ON CONFLICT(user_id, track) DO UPDATE SET stars = excluded.stars, level = excluded.level
      WHERE excluded.level > ${AWARD_LEVEL}
      RETURNING track, level AS stars
    `).bind(id, legacySlots(level), level, userId, createdAt)),
  ]);
  const prior = new Map(before.results.map(row => [row.track, row.stars]));
  const granted = writes.flatMap(write => write.results);
  if (granted.length) return Object.fromEntries(granted.map(({ track, stars }) => [track, stars - (prior.get(track) ?? 0)]));
}

export async function getProgress(
  db: D1Database,
  userId: string,
  timeZone: string,
  now: Date,
  change?: ProgressChange,
): Promise<ProgressResponse> {
  const { startIso, endIso } = localDayBoundsIso(timeZone, now);
  const tomorrowEnd = localDayBoundsIso(timeZone, now, 1).endIso;
  // A single snapshot includes any settings change, corrections and undo.
  const [settings, history, peers, awards, totals, playback, sent, messages, words] = await db.batch<Record<string, unknown>>([
    settingsQuery(db, userId, change),
    db.prepare(`
      SELECT phrase_id AS phraseId, practiced_at AS practicedAt, rating
      FROM phrase_practice_events
      WHERE user_id = ? AND practiced_at <= ?
      ORDER BY practiced_at, id
    `).bind(userId, now.toISOString()),
    leagueQuery(db, userId, now),
    awardsQuery(db, userId),
    db.prepare(`
      SELECT count(*) AS saved, count(*) FILTER (WHERE status IN ('learnt', 'learned')) AS learned,
        count(*) FILTER (WHERE status = 'to_learn') AS waiting,
        -- Mirror Review's isDueToday and include introductions. Never prompt for early reviews.
        count(*) FILTER (WHERE status = 'learning_now' AND NOT EXISTS (
          SELECT 1 FROM phrase_practice_state s
          WHERE s.user_id = ?1 AND s.phrase_id = progress.phrase_id
            AND (s.last_practiced_at >= ?2 OR s.next_review_at >= ?3)
        )) AS ready,
        (SELECT count(*) FROM phrase_practice_state s
         JOIN phrase_progress p ON p.user_id = s.user_id AND p.phrase_id = s.phrase_id
         WHERE s.user_id = ?1 AND s.next_review_at >= ?3 AND s.next_review_at < ?4
           AND p.status = 'learning_now') AS tomorrow,
        (SELECT count(*) FROM progress_listens WHERE user_id = ?1) AS listened,
        (SELECT prior_uses + (SELECT count(*) FROM progress_chat_words WHERE user_id = ?1)
         FROM progress_chat_start WHERE user_id = ?1) AS wordUses,
        (SELECT count(*) FROM saved_videos WHERE user_id = ?1 AND first_played_at IS NOT NULL) AS videos
      FROM phrase_progress progress WHERE ${SAVED_CARDS}
    `).bind(userId, startIso, endIso, tomorrowEnd),
    db.prepare("SELECT day FROM progress_playback_days WHERE user_id = ?").bind(userId),
    // The full streak needs only message timestamps. The vocabulary challenge reads at most 50 bodies.
    db.prepare(`SELECT m.created_at AS sentAt ${SENT_MESSAGES}`).bind(userId),
    chatWindow(db, userId),
    chatVocabulary(db, userId),
  ]);
  const goal = Number(settings.results[0]?.goal ?? DEFAULT_GOAL);
  const rows = peers.results as LeagueRow[];
  const earned = Object.fromEntries(awards.results.map(row => [String(row.track), Number(row.stars)]));
  const days = new Set(playback.results.map(row => String(row.day)));
  const asOf = now.getTime();
  for (const { sentAt } of sent.results) {
    if (typeof sentAt === "string" && Date.parse(sentAt) <= asOf) days.add(localDateOf(sentAt, timeZone));
  }
  const personal = buildProgress(history.results as ProgressEvent[], now, timeZone, goal, {
    ...totals.results[0] as Omit<Activity, "chat" | "awards" | "messages" | "additionalPracticeDays">,
    additionalPracticeDays: days,
    messages: sent.results.length,
    awards: earned,
    chat: chatPractice(words.results as { text: string }[], messages.results as ChatMessage[]),
  });
  const createdAt = settings.results[0]?.created_at;
  let newStars: ProgressResponse["newStars"];
  if (change && "claim" in change && !isSharedDemo(userId) && typeof createdAt === "string") {
    const upgrades = personal.badges.filter(({ id, stars }) => stars > (earned[id] ?? 0));
    newStars = await claimAwards(db, userId, createdAt, upgrades);
    // Reuse the authoritative snapshot, including retained stars. The collection
    // request only handles delivery, so it never scans the practice history again.
    try {
      const eligible = eligibleSpecialBadges(personal, createdAt, now, timeZone);
      await grantAutomaticBadges(db, userId, eligible, now, createdAt);
    } catch {
      // The next claim retries. A badge outage must not block ordinary Progress.
      console.warn("Special badge reconciliation failed");
    }
  }
  return {
    personal,
    ...(newStars ? { newStars } : {}),
    league: rows.length ? {
      participants: rows[0].participants,
      shareName: rows.some(row => row.me === 1 && row.league_share_name === 1),
      ...(rows[0].gap !== null ? { gap: rows[0].gap } : {}),
      rows: rows.map(row => {
        const { alias, me, points, rank } = row;
        const name = preferredName(row);
        return { alias, me: me === 1, points, rank, ...(name ? { name } : {}) };
      }),
    } : null,
    ...(isSharedDemo(userId) ? { readOnly: true } : {}),
  };
}
