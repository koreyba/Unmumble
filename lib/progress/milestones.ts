// Index zero is the starting line. The former three milestones are now levels 1, 2 and 4.
const tracks = {
  saved:    { start: [0, 1, 25, 50], step: 50 },
  reviews:  { start: [0, 1, 25, 50], step: 50 },
  learned:  { start: [0, 1, 10, 25], step: 25 },
  listened: { start: [0, 1, 10, 25], step: 25 },
  videos:   { start: [0, 1, 5, 10], step: 10 },
  words:    { start: [0, 1, 3, 5], step: 5 },
} as const;

export type AchievementId = keyof typeof tracks;
export const achievementIds = Object.keys(tracks) as AchievementId[];

// Both directions are bounded by the introductory levels, even for long histories.
export function milestone(id: AchievementId, level: number) {
  const { start, step } = tracks[id];
  const last = start.length - 1;
  return level <= last ? start[level] : start[last] + (level - last) * step;
}

export function legacySlots(level: number) {
  return level >= 4 ? 3 : Math.min(level, 2);
}

export function achievement(id: AchievementId, count: number, earned = 0) {
  const { start, step } = tracks[id];
  const last = start.length - 1;
  const reached = count >= start[last]
    ? last + Math.floor((count - start[last]) / step)
    : start.findIndex(target => target > count) - 1;
  const stars = Math.max(earned, reached);
  return { id, count, stars, next: milestone(id, stars + 1) };
}

export type Badge = ReturnType<typeof achievement>;

export function stageProgress({ id, stars, count, next }: Badge) {
  const previous = milestone(id, stars);
  // A card can be removed or moved out of Learned. The earned star stays.
  return Math.max(0, Math.min(1, (count - previous) / (next - previous)));
}
