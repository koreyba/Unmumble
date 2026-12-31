import { preferredName, type NameFields } from "../preferred-name.ts";
import type { League } from "./model.ts";

type LeagueRow = NameFields & {
  alias: string; me: number; points: number; rank: number; participants: number; gap: number | null;
  league_share_name: number;
};

export function leagueQuery(db: D1Database, userId: string, now: Date) {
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

export function projectLeague(result: Record<string, unknown>[]): League | null {
  const rows = result as LeagueRow[];
  if (!rows.length) return null;
  return {
    participants: rows[0].participants,
    shareName: rows.some(row => row.me === 1 && row.league_share_name === 1),
    ...(rows[0].gap !== null ? { gap: rows[0].gap } : {}),
    rows: rows.map(row => {
      const { alias, me, points, rank } = row;
      const name = preferredName(row);
      return { alias, me: me === 1, points, rank, ...(name ? { name } : {}) };
    }),
  };
}
