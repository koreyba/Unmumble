import assert from "node:assert/strict";
import test from "node:test";
import { achievement, achievementIds } from "../lib/progress/milestones.ts";
import { eligibleSpecialBadges } from "../lib/progress/special-eligibility.ts";
import { isSpecialBadgeId, specialBadgeIds, specialBadges } from "../lib/progress/special-badges.ts";

function eligible(best, badges = [], createdAt = "2024-02-29T12:00:00Z", date = "2024-11-15T12:00:00Z", zone = "UTC") {
  return eligibleSpecialBadges({ best, badges }, createdAt, new Date(date), zone);
}

test("only shipped badges are recognized and manual badges never unlock from history", () => {
  for (const id of ["toString", "__proto__", null, 4, "weeklyChampion"]) assert.equal(isSpecialBadgeId(id), false);
  assert.deepEqual(specialBadgeIds.filter(id => specialBadges[id].counted), ["bugHunter", "coCreator"]);
  const all = eligible(100, achievementIds.map(id => achievement(id, 1)), undefined, "2026-03-01");
  assert.deepEqual(all, specialBadgeIds.filter(id => specialBadges[id].automatic));
});

test("streaks use the historical best, and Explorer needs six distinct tracks", () => {
  assert.deepEqual(eligible(29), []);
  assert.deepEqual(eligible(30), ["unstoppable"]);
  assert.deepEqual(eligible(99), ["unstoppable"]);
  assert.deepEqual(eligible(100), ["unstoppable", "centurion"]);
  const medals = achievementIds.map(id => achievement(id, 0, 1));
  assert.deepEqual(eligible(0, medals), ["explorer"]);
  assert.deepEqual(eligible(0, [...medals.slice(1), achievement("words", 500)]), []);
  assert.deepEqual(eligible(0, [achievement("saved", 500)]), []);
});

test("anniversary uses both local calendar dates, including leap day and midnight", () => {
  const leap = instant => eligible(0, [], undefined, instant, "Europe/Zagreb");
  assert.deepEqual(leap("2025-02-27T22:59:59Z"), []);
  assert.deepEqual(leap("2025-02-27T23:00:00Z"), ["happyAnniversary"]);
  const late = instant => eligible(0, [], "2025-01-01T23:30:00Z", instant, "Asia/Tokyo");
  assert.deepEqual(late("2026-01-01T14:59:59Z"), []);
  assert.deepEqual(late("2026-01-01T15:00:00Z"), ["happyAnniversary"]);
  assert.deepEqual(late("2027-01-01T14:59:59Z"), ["happyAnniversary"]);
  assert.deepEqual(eligible(30, [], "unknown"), ["unstoppable"]);
});
