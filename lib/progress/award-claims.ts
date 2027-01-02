import { languageFilter, learningLanguage } from "../learning-context.ts";
import { eligibleSpecialBadges } from "./special-eligibility.ts";
import { grantAutomaticBadges } from "./special-store.ts";
import { legacySlots } from "./milestones.ts";
import type { AchievementId, PersonalProgress, ProgressResponse } from "./model.ts";

// Every track gained a milestone before the former third star. Keep that star
// worth four levels even if an older Worker grants it during a rolling deploy.
const AWARD_LEVEL = "max(level, CASE stars WHEN 3 THEN 4 ELSE stars END)";

export function awardsQuery(db: D1Database, userId: string) {
  return db.prepare(`SELECT track, ${AWARD_LEVEL} AS stars FROM progress_awards WHERE user_id = ? AND ${languageFilter()}`).bind(userId);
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
      INSERT INTO progress_awards (user_id, learning_language, track, stars, level)
      SELECT id, '${learningLanguage()}', ?, ?, ? FROM users WHERE id = ? AND created_at = ?
      ON CONFLICT DO UPDATE SET stars = excluded.stars, level = excluded.level
      WHERE progress_awards.user_id = excluded.user_id AND progress_awards.learning_language = excluded.learning_language
        AND progress_awards.track = excluded.track AND excluded.level > ${AWARD_LEVEL}
      RETURNING track, level AS stars
    `).bind(id, legacySlots(level), level, userId, createdAt)),
  ]);
  const prior = new Map(before.results.map(row => [row.track, row.stars]));
  const granted = writes.flatMap(write => write.results);
  if (granted.length) return Object.fromEntries(granted.map(({ track, stars }) => [track, stars - (prior.get(track) ?? 0)]));
}

export async function claimProgressAwards(
  db: D1Database,
  userId: string,
  createdAt: string,
  personal: PersonalProgress,
  earned: Record<string, number>,
  now: Date,
  timeZone: string,
) {
  const upgrades = personal.badges.filter(({ id, stars }) => stars > (earned[id] ?? 0));
  const newStars = await claimAwards(db, userId, createdAt, upgrades);
  // Reuse the same personal snapshot, including retained stars. The collection
  // request only handles delivery, so it never scans the practice history again.
  try {
    const eligible = eligibleSpecialBadges(personal, createdAt, now, timeZone);
    await grantAutomaticBadges(db, userId, eligible, now, createdAt);
  } catch {
    // The next claim retries. A badge outage must not block ordinary Progress.
    console.warn("Special badge reconciliation failed");
  }
  return newStars;
}
