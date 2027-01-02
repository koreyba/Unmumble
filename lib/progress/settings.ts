import { languageFilter, learningLanguage } from "../learning-context.ts";
import type { LeagueChange } from "./model.ts";

export type ProgressChange = { goal: number } | LeagueChange | { claim: true };

export function isSharedDemo(userId: string) {
  return userId.startsWith("demo:");
}

function newAlias() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => alphabet[byte % alphabet.length]).join("");
}

// The conflict target changes in 0051. Match the complete logical key on
// either schema, so an alias collision cannot update another membership.
const sameMembership = "progress_settings.user_id = excluded.user_id AND progress_settings.learning_language = excluded.learning_language";

export function settingsQuery(db: D1Database, userId: string, change?: ProgressChange) {
  if (!change || "claim" in change) {
    return db.prepare(`
      SELECT s.goal, u.created_at FROM users u
      LEFT JOIN progress_settings s ON s.user_id = u.id AND ${languageFilter("s")} WHERE u.id = ?
    `).bind(userId);
  }
  if ("goal" in change) {
    return db.prepare(`
      INSERT INTO progress_settings (user_id, learning_language, goal) VALUES (?, '${learningLanguage()}', ?)
      ON CONFLICT DO UPDATE SET goal = excluded.goal
      WHERE ${sameMembership}
      RETURNING goal
    `).bind(userId, change.goal);
  }
  if (!("joined" in change)) {
    // Another tab may have left. Keep the name private and return the actual goal.
    return db.prepare(`
      UPDATE progress_settings SET league_share_name = CASE WHEN league_alias IS NULL THEN 0 ELSE ? END
      WHERE user_id = ? AND ${languageFilter()} RETURNING goal
    `).bind(Number(change.shareName), userId);
  }
  if (!change.joined) {
    return db.prepare(`UPDATE progress_settings SET league_alias = NULL, league_share_name = 0 WHERE user_id = ? AND ${languageFilter()} RETURNING goal`)
      .bind(userId);
  }
  // Retrying a join preserves the alias and any later privacy choice.
  return db.prepare(`
    INSERT INTO progress_settings (user_id, learning_language, league_alias, league_share_name) VALUES (?, '${learningLanguage()}', ?, ?)
    ON CONFLICT DO UPDATE SET
      league_alias = coalesce(progress_settings.league_alias, excluded.league_alias),
      league_share_name = CASE WHEN progress_settings.league_alias IS NULL THEN excluded.league_share_name
                               ELSE progress_settings.league_share_name END
    WHERE ${sameMembership}
    RETURNING goal
  `).bind(userId, newAlias(), change.shareName ? 1 : 0);
}
