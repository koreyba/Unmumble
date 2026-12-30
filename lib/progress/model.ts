import { localDateOf } from "../vocabulary/page-filters.ts";

export const GOALS = [5, 10, 20] as const;
export const DEFAULT_GOAL = GOALS[0];
export const WEEK_BONUS = 10;
export const STAR_BONUS = 5;
export const MILESTONES = {
  saved: [1, 25, 100],
  reviews: [1, 25, 100],
  learned: [1, 10, 50],
  listened: [1, 10, 50],
  videos: [1, 5, 20],
  words: [1, 3, 10],
} as const;
export type AchievementId = keyof typeof MILESTONES;

export type ProgressEvent = { phraseId: string; practicedAt: string; rating: string };
export type Activity = {
  additionalPracticeDays?: Iterable<string>;
  awards?: Record<string, number>;
  chat?: { words: number; withVoice: number };
  saved: number;
  waiting: number;
  ready: number;
  tomorrow?: number;
  learned: number;
  messages: number;
  listened: number;
  videos: number;
};
export type League = {
  participants: number;
  gap?: number;
  rows: { alias: string; points: number; rank: number; me: boolean }[];
};
export type ProgressResponse = {
  personal: PersonalProgress;
  league: League | null;
  newStars?: Partial<Record<AchievementId, number>>;
  readOnly?: boolean;
};

const DAY = 86_400_000;
// Arithmetic on calendar labels, never elapsed time between reviews (DST).
const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / DAY;
const dayLabel = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

function practiceStreak(days: Set<number>, today: number) {
  let lastDay = -Infinity;
  let run = 0;
  let best = 0;
  let weeks = 0;
  for (const day of [...days].sort((a, b) => a - b)) {
    run = day === lastDay + 1 ? run + 1 : 1;
    lastDay = day;
    best = Math.max(best, run);
    if (run % 7 === 0) weeks++;
  }
  return { streak: lastDay >= today - 1 ? run : 0, practicedToday: days.has(today), best, weeks };
}

// Counts are live, but an earned star survives content deletion and a new chat window.
function achievements({ saved, learned, chat, listened, videos, awards }: Activity, returns: number) {
  const counts = { saved, reviews: returns, learned, listened, videos, words: chat?.words ?? 0 };
  return (Object.keys(MILESTONES) as AchievementId[]).map(id => {
    const count = counts[id];
    const targets = MILESTONES[id];
    const stars = Math.max(awards?.[id] ?? 0, targets.filter(target => target <= count).length);
    return { id, count, stars, next: targets[stars] ?? null };
  });
}

export type PersonalProgress = ReturnType<typeof buildProgress>;

/**
 * Inputs are ordered by time. A card earns one point per local date even
 * on a miss. Only the first attempt on a later date measures recall: the
 * introduction in Review is graded Good automatically. Deriving rewards
 * from the saved events also respects corrections, account deletion and Undo.
 */
export function buildProgress(
  events: Iterable<ProgressEvent>, now: Date, timeZone: string, goal: number,
  activity: Activity = { waiting: 0, ready: 0, saved: 0, learned: 0, messages: 0, listened: 0, videos: 0 },
) {
  const asOf = now.toISOString();
  const today = dayNumber(localDateOf(asOf, timeZone));
  const week = Array.from({ length: 7 }, (_, index) => ({
    date: dayLabel(today - 6 + index),
    points: 0,
  }));
  const ratings = { again: 0, hard: 0, good: 0, easy: 0 };
  const lastSeen = new Map<string, number>();
  // Chat and playback can extend a streak, but only reviews count toward the card goal.
  const practiceDays = new Set<number>();
  for (const date of activity.additionalPracticeDays ?? []) {
    const day = dayNumber(date);
    if (day <= today) practiceDays.add(day);
  }
  let returns = 0;
  let previous = 0;

  for (const { phraseId, practicedAt, rating } of events) {
    if (practicedAt > asOf || !Number.isFinite(Date.parse(practicedAt))) continue;
    const day = dayNumber(localDateOf(practicedAt, timeZone));
    if (day > today) continue;
    const prior = lastSeen.get(phraseId);
    if (day === prior) continue;
    lastSeen.set(phraseId, day);
    if (prior !== undefined) returns++;

    practiceDays.add(day);

    const age = today - day;
    if (age >= 7) {
      if (age < 14) previous++;
      continue;
    }
    week[6 - age].points++;
    if (prior !== undefined && Object.hasOwn(ratings, rating)) ratings[rating as keyof typeof ratings]++;
  }

  const total = Object.values(ratings).reduce((sum, count) => sum + count, 0);
  const streak = practiceStreak(practiceDays, today);
  const badges = achievements(activity, returns);
  const stars = badges.reduce((sum, badge) => sum + badge.stars, 0);
  const practice = lastSeen.size + returns;
  return {
    goal, week, previous, ...streak, badges, stars, practice,
    xp: practice + streak.weeks * WEEK_BONUS + stars * STAR_BONUS,
    ready: activity.ready,
    tomorrow: activity.tomorrow ?? 0,
    waiting: activity.waiting,
    messages: activity.messages,
    chat: activity.chat ?? { words: 0, withVoice: 0 },
    ratings,
    recall: total ? Math.round((total - ratings.again) * 100 / total) : null,
  };
}
