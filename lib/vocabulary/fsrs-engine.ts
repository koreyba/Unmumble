import {
  dateChrono,
  defineScheduler,
  Rating,
  schedulerDesiredRetentionMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
  type Grade,
} from "ts-fsrs";
import { FSRS6_DEFAULT_WEIGHTS, FSRS6Model } from "ts-fsrs/models/fsrs-6";
import { LEARNED_INTERVAL_DAYS } from "./contracts.ts";

export const PRACTICE_RATINGS = ["again", "hard", "good", "easy"] as const;
export const PRACTICE_LOG_BATCH_LIMIT = 20;
export const PRACTICE_READ_LIMIT = 20;

const PRACTICE_DESIRED_RETENTION = 0.9;
const PRACTICE_ERROR_CONTEXT_MAX_LENGTH = 200;
const PRACTICE_MAXIMUM_INTERVAL = 36_500;
export const MS_PER_DAY = 86_400_000;
const ISO_MS_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})\.(\d{3})Z$/u;

export type PracticeRating = (typeof PRACTICE_RATINGS)[number];
export type PracticeScheduleStatus = "new" | "learning" | "review";

export type PracticeEventRow = {
  id: string;
  rating: PracticeRating;
  error_context: string;
  practiced_at: string;
};

export type PracticeStateRow = {
  practice_count: number;
  again_count: number;
  hard_count: number;
  good_count: number;
  easy_count: number;
  last_error_context: string;
  last_rating: PracticeRating;
  last_practiced_at: string;
  next_review_at: string;
  fsrs_state: number;
  fsrs_stability: number;
  fsrs_difficulty: number;
  fsrs_reps: number;
  fsrs_lapses: number;
  fsrs_scheduled_days: number;
  fsrs_learning_step: number;
  fsrs_schedule_status: PracticeScheduleStatus;
  updated_at: string;
};

export type ReviewState = Omit<PracticeStateRow, "updated_at" | "fsrs_learning_step">;

export type PracticeSummary = {
  practiceCount: number;
  successCount: number;
  failureCount: number;
  ratings: Record<PracticeRating, number>;
  lastRating: PracticeRating;
  lastErrorContext: string;
  lastPracticedAt: string;
  nextReviewAt: string;
  retrievability: number;
};

const GRADE_BY_RATING: Record<PracticeRating, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

// Use continuous 24h elapsed days with integer scheduled day intervals so reviews
// crossing UTC midnight do not suffer a calendar-day cliff and match retrievability.
const continuousDateChrono: typeof dateChrono = {
  ...dateChrono,
  create(ctx) {
    const base = dateChrono.create(ctx);
    return {
      ...base,
      difference: (from, to) => Math.max(0, (to.getTime() - from.getTime()) / MS_PER_DAY),
    };
  },
};

const scheduler = defineScheduler({ model: FSRS6Model, chrono: continuousDateChrono })
  .use(schedulerDesiredRetentionMiddleware)
  .use(schedulerStatsMiddleware)
  .use(schedulerScheduledDaysMiddleware)
  .use(schedulerMonotonicIntervalMiddleware)
  .use(schedulerMaximumIntervalMiddleware)
  .create({
    config: {
      weights: FSRS6_DEFAULT_WEIGHTS,
      enableShortTerm: false,
      numRelearningSteps: 0,
      desiredRetention: PRACTICE_DESIRED_RETENTION,
      maximumInterval: PRACTICE_MAXIMUM_INTERVAL,
    },
  });

export function compareBinary(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function clampLimit(limit: number | undefined, fallback = 10): number {
  return typeof limit === "number" && Number.isSafeInteger(limit) && limit >= 1
    ? Math.min(limit, PRACTICE_READ_LIMIT)
    : fallback;
}

export function isPracticeTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_MS_TIMESTAMP.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value;
}

export function cleanErrorContext(
  rating: PracticeRating,
  raw?: string | null,
): { ok: true; value: string } | { ok: false; error: string } {
  if (raw == null) return { ok: true, value: "" };
  if (raw.length > 1000) {
    return { ok: false, error: "errorContext must be at most 1000 raw characters." };
  }
  // Strip C0/C1/DEL, invisible format chars, bidi controls and BOM while preserving ZWJ (\u200d).
  const value = raw
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!value) return { ok: true, value: "" };
  if (rating === "good" || rating === "easy") {
    return { ok: false, error: "errorContext is allowed only for again or hard ratings." };
  }
  if ([...value].length > PRACTICE_ERROR_CONTEXT_MAX_LENGTH) {
    return { ok: false, error: `errorContext must be at most ${PRACTICE_ERROR_CONTEXT_MAX_LENGTH} characters.` };
  }
  return { ok: true, value };
}

function sortEvents(events: readonly PracticeEventRow[]): PracticeEventRow[] {
  return [...events].sort((a, b) => compareBinary(a.practiced_at, b.practiced_at) || compareBinary(a.id, b.id));
}

function stateFromCard(
  card: ReturnType<typeof scheduler.review>["card"],
  counts: Record<PracticeRating, number>,
  practiceCount: number,
  lastRating: PracticeRating,
  lastErrorContext: string,
  lastPracticedAt: string,
  updatedAt: string,
): PracticeStateRow {
  return {
    practice_count: practiceCount,
    again_count: counts.again,
    hard_count: counts.hard,
    good_count: counts.good,
    easy_count: counts.easy,
    last_error_context: lastErrorContext,
    last_rating: lastRating,
    last_practiced_at: lastPracticedAt,
    next_review_at: card.dueAt.toISOString(),
    fsrs_state: card.state,
    fsrs_stability: card.stability,
    fsrs_difficulty: card.difficulty,
    fsrs_reps: card.reps,
    fsrs_lapses: card.lapses,
    fsrs_scheduled_days: card.scheduledDays,
    fsrs_learning_step: 0,
    fsrs_schedule_status: card.scheduleStatus,
    updated_at: updatedAt,
  };
}

export function isFirstLearningState(
  state: Pick<PracticeStateRow, "fsrs_state" | "fsrs_reps" | "fsrs_schedule_status" | "fsrs_stability" | "fsrs_difficulty">,
): boolean {
  return state.fsrs_schedule_status === "learning"
    && state.fsrs_reps === 0
    && state.fsrs_state === 0
    && state.fsrs_stability === 0
    && state.fsrs_difficulty === 0;
}

function firstEventCountsAndNote(event: PracticeEventRow) {
  const counts: Record<PracticeRating, number> = { again: 0, hard: 0, good: 0, easy: 0 };
  counts[event.rating] = 1;
  const lastErrorContext = (event.rating === "again" || event.rating === "hard") && event.error_context
    ? event.error_context
    : "";
  return { counts, lastErrorContext };
}

function firstLearningState(
  event: PracticeEventRow,
  updatedAt: string,
): PracticeStateRow {
  const { counts, lastErrorContext } = firstEventCountsAndNote(event);
  return {
    practice_count: 1,
    again_count: counts.again,
    hard_count: counts.hard,
    good_count: counts.good,
    easy_count: counts.easy,
    last_error_context: lastErrorContext,
    last_rating: event.rating,
    last_practiced_at: event.practiced_at,
    next_review_at: new Date(Date.parse(event.practiced_at) + MS_PER_DAY).toISOString(),
    fsrs_state: 0,
    fsrs_stability: 0,
    fsrs_difficulty: 0,
    fsrs_reps: 0,
    fsrs_lapses: 0,
    fsrs_scheduled_days: 1,
    fsrs_learning_step: 0,
    fsrs_schedule_status: "learning",
    updated_at: updatedAt,
  };
}

export function replayPracticeEvents(
  events: readonly PracticeEventRow[],
  _phraseId: string,
  updatedAt: string,
): PracticeStateRow {
  if (!events.length) {
    throw new Error("Cannot compute practice state without events.");
  }
  const ordered = sortEvents(events);
  const first = ordered[0];
  if (ordered.length === 1) {
    return firstLearningState(first, updatedAt);
  }
  const { counts, lastErrorContext: initialErrorContext } = firstEventCountsAndNote(first);
  let lastErrorContext = initialErrorContext;
  // Start real FSRS-6 scheduling on the second session (>=20 min later) so first exposure always returns tomorrow.
  let card = scheduler.newCard({
    now: new Date(ordered[1].practiced_at),
  });
  for (const event of ordered.slice(1)) {
    card = scheduler.review({
      card,
      grade: GRADE_BY_RATING[event.rating],
      now: new Date(event.practiced_at),
    }).card;
    counts[event.rating] += 1;
    if ((event.rating === "again" || event.rating === "hard") && event.error_context) {
      lastErrorContext = event.error_context;
    }
  }
  const last = ordered[ordered.length - 1];
  return stateFromCard(card, counts, ordered.length, last.rating, lastErrorContext, last.practiced_at, updatedAt);
}

function toFsrsCard(previous: ReviewState) {
  return {
    stability: previous.fsrs_stability,
    difficulty: previous.fsrs_difficulty,
    state: previous.fsrs_state as 0 | 1 | 2 | 3,
    scheduleStatus: previous.fsrs_schedule_status,
    dueAt: new Date(previous.next_review_at),
    lastReviewAt: new Date(previous.last_practiced_at),
    reps: previous.fsrs_reps,
    lapses: previous.fsrs_lapses,
    scheduledDays: previous.fsrs_scheduled_days,
  };
}

export function previewNextReviewDays(
  previous: ReviewState,
  now: Date = new Date(),
): Record<PracticeRating, number> {
  const card = isFirstLearningState(previous) ? scheduler.newCard({ now }) : toFsrsCard(previous);
  return {
    again: scheduler.review({ card, grade: GRADE_BY_RATING.again, now }).card.scheduledDays,
    hard: scheduler.review({ card, grade: GRADE_BY_RATING.hard, now }).card.scheduledDays,
    good: scheduler.review({ card, grade: GRADE_BY_RATING.good, now }).card.scheduledDays,
    easy: scheduler.review({ card, grade: GRADE_BY_RATING.easy, now }).card.scheduledDays,
  };
}

export function advancePracticeState(
  previous: PracticeStateRow,
  event: PracticeEventRow,
  updatedAt: string,
): PracticeStateRow {
  const reviewedAt = new Date(event.practiced_at);
  const { card } = scheduler.review({
    card: isFirstLearningState(previous) ? scheduler.newCard({ now: reviewedAt }) : toFsrsCard(previous),
    grade: GRADE_BY_RATING[event.rating],
    now: reviewedAt,
  });
  const counts: Record<PracticeRating, number> = {
    again: previous.again_count,
    hard: previous.hard_count,
    good: previous.good_count,
    easy: previous.easy_count,
  };
  counts[event.rating] += 1;
  const lastErrorContext = (event.rating === "again" || event.rating === "hard") && event.error_context
    ? event.error_context
    : previous.last_error_context;
  return stateFromCard(
    card,
    counts,
    previous.practice_count + 1,
    event.rating,
    lastErrorContext,
    event.practiced_at,
    updatedAt,
  );
}

export function estimateRetrievability(
  state: Pick<PracticeStateRow, "fsrs_stability" | "fsrs_difficulty" | "last_practiced_at"> | null,
  now: Date = new Date(),
): number | null {
  if (!state) return null;
  // Placeholder until FSRS-6 starts on the second session so agents do not misread new cards as 0% recall.
  if (state.fsrs_stability <= 0) return PRACTICE_DESIRED_RETENTION;
  const elapsedDays = Math.max(0, (now.getTime() - Date.parse(state.last_practiced_at)) / MS_PER_DAY);
  const raw = scheduler.model.forgettingCurve(
    { stability: state.fsrs_stability, difficulty: state.fsrs_difficulty },
    elapsedDays,
  );
  const clamped = Math.min(1, Math.max(0, raw));
  return Math.round(clamped * 10_000) / 10_000;
}

export function presentPracticeSummary(
  state: ReviewState,
  now: Date = new Date(),
): PracticeSummary {
  const retrievability = estimateRetrievability(state, now) ?? 0;
  return {
    practiceCount: state.practice_count,
    successCount: state.hard_count + state.good_count + state.easy_count,
    failureCount: state.again_count,
    ratings: {
      again: state.again_count,
      hard: state.hard_count,
      good: state.good_count,
      easy: state.easy_count,
    },
    lastRating: state.last_rating,
    lastErrorContext: state.last_error_context,
    lastPracticedAt: state.last_practiced_at,
    nextReviewAt: state.next_review_at,
    retrievability,
  };
}

export function hasReachedLearned(
  state: Pick<PracticeStateRow, "fsrs_scheduled_days" | "last_rating">,
): boolean {
  return state.last_rating !== "again" && state.fsrs_scheduled_days >= LEARNED_INTERVAL_DAYS;
}

export function isProblematicPractice(
  state: Pick<PracticeStateRow, "again_count" | "hard_count" | "last_rating">,
): boolean {
  return state.again_count >= 2
    || (state.again_count >= 1 && state.hard_count >= 1)
    || state.last_rating === "again";
}
