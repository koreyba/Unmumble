import { localDateOf } from "../vocabulary/page-filters.ts";
import { achievementIds } from "./milestones.ts";
import type { PersonalProgress } from "./model.ts";
import type { SpecialBadgeId } from "./special-badges.ts";

function reachedAnniversary(createdAt: string, now: Date, zone: string) {
  if (!Number.isFinite(Date.parse(createdAt))) return false;
  const day = localDateOf(createdAt, zone);
  // Compare calendar labels. A leap-day registration celebrates on 28 February.
  const anniversary = String(Number(day.slice(0, 4)) + 1) + (day.endsWith("-02-29") ? "-02-28" : day.slice(4));
  return localDateOf(now.toISOString(), zone) >= anniversary;
}

export function eligibleSpecialBadges(
  { best, badges }: Pick<PersonalProgress, "best" | "badges">,
  createdAt: string,
  now: Date,
  timeZone: string,
): SpecialBadgeId[] {
  const eligible: SpecialBadgeId[] = [];
  if (best >= 30) eligible.push("unstoppable");
  if (best >= 100) eligible.push("centurion");
  if (reachedAnniversary(createdAt, now, timeZone)) eligible.push("happyAnniversary");
  if (achievementIds.every(id => badges.some(b => b.id === id && b.stars > 0))) eligible.push("explorer");
  return eligible;
}
