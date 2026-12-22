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
import { vocabularyCategoryFromStatus, type VocabularyCategory, type VocabularyStatus } from "./contracts.ts";
import { personalMeaningJoin, practiceContext, practiceTranslation } from "./edit-practice-phrase.ts";

export const PRACTICE_RATINGS = ["again", "hard", "good", "easy"] as const;
export const PRACTICE_LOG_BATCH_LIMIT = 20;
export const PRACTICE_READ_LIMIT = 20;

const PRACTICE_DESIRED_RETENTION = 0.9;
const PRACTICE_DEBOUNCE_MS = 20 * 60 * 1000;
const PRACTICE_ERROR_CONTEXT_MAX_LENGTH = 200;
const PRACTICE_MAXIMUM_INTERVAL = 36_500;
const MAX_CONCURRENCY_RETRIES = 2;
const MS_PER_DAY = 86_400_000;
const ACTIVE_STATUS_SQL = "'to_learn', 'learning_now', 'learnt', 'learned'";
const ISO_MS_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})\.(\d{3})Z$/u;

export type PracticeRating = (typeof PRACTICE_RATINGS)[number];
type PracticeReviewCategory = Exclude<VocabularyCategory, "to_learn">;
type PracticeScheduleStatus = "new" | "learning" | "review";
type PracticeCandidateReason = "recent_again" | "due" | "due_learned" | "new";

type PracticeEventRow = {
  id: string;
  rating: PracticeRating;
  error_context: string;
  practiced_at: string;
};

type PracticeStateRow = {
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

export type PracticeHistoryEntry = {
  eventId: string;
  rating: PracticeRating;
  errorContext: string;
  practicedAt: string;
};

export type ReviewBoardItem = {
  phraseId: string;
  text: string;
  sourceType: "preset" | "custom";
  category: PracticeReviewCategory;
  translation: string;
  context: string;
  problematic: boolean;
  nextDays?: Record<PracticeRating, number>;
  practice: PracticeSummary;
};

export type ReviewBoard = {
  evaluatedAt: string;
  dueToday: ReviewBoardItem[];
  problematic: ReviewBoardItem[];
  upcoming: ReviewBoardItem[];
  unpracticedCount: number;
};

export type PracticeHistoryCursor = {
  phraseId: string;
  practicedAt: string;
  eventId: string;
};

type PracticeLogEntryInput = {
  phraseId: string;
  rating: PracticeRating;
  errorContext?: string | null;
};

type PracticeLogEntryResult = {
  index: number;
  phraseId: string;
  ok: boolean;
  debounced?: boolean;
  eventId?: string;
  previousEvent?: { rating: PracticeRating; errorContext: string };
  practice?: PracticeSummary;
  error?: string;
};

type ReviewCandidate = {
  phraseId: string;
  text: string;
  sourceType: "preset" | "custom";
  category: PracticeReviewCategory;
  translation: string;
  context: string;
  reason: PracticeCandidateReason;
  practice: PracticeSummary | null;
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

function compareBinary(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function clampLimit(limit: number | undefined, fallback = 10): number {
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
  // Strip C0/C1/DEL, invisible format chars, bidi controls and BOM while preserving ZWJ (\u200d).
  const value = raw
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]+/gu, " ")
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

function eventSnapshot(events: readonly PracticeEventRow[]): string {
  return JSON.stringify(events.map(event => [event.id, event.rating, event.error_context, event.practiced_at]));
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

export function replayPracticeEvents(
  events: readonly PracticeEventRow[],
  _phraseId: string,
  updatedAt: string,
): PracticeStateRow {
  if (!events.length) {
    throw new Error("Cannot compute practice state without events.");
  }
  const ordered = sortEvents(events);
  let card = scheduler.newCard({
    now: new Date(ordered[0].practiced_at),
  });
  const counts: Record<PracticeRating, number> = { again: 0, hard: 0, good: 0, easy: 0 };
  let lastErrorContext = "";
  for (const event of ordered) {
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

function toFsrsCard(previous: PracticeStateRow) {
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
  previous: PracticeStateRow,
  now: Date = new Date(),
): Record<PracticeRating, number> {
  const card = toFsrsCard(previous);
  return {
    again: scheduler.review({ card, grade: GRADE_BY_RATING.again, now }).card.scheduledDays,
    hard: scheduler.review({ card, grade: GRADE_BY_RATING.hard, now }).card.scheduledDays,
    good: scheduler.review({ card, grade: GRADE_BY_RATING.good, now }).card.scheduledDays,
    easy: scheduler.review({ card, grade: GRADE_BY_RATING.easy, now }).card.scheduledDays,
  };
}

function advancePracticeState(
  previous: PracticeStateRow,
  event: PracticeEventRow,
  updatedAt: string,
): PracticeStateRow {
  const reviewedAt = new Date(event.practiced_at);
  const { card } = scheduler.review({
    card: toFsrsCard(previous),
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
  const elapsedDays = Math.max(0, (now.getTime() - Date.parse(state.last_practiced_at)) / MS_PER_DAY);
  const raw = scheduler.model.forgettingCurve(
    { stability: state.fsrs_stability, difficulty: state.fsrs_difficulty },
    elapsedDays,
  );
  const clamped = Math.min(1, Math.max(0, raw));
  return Math.round(clamped * 10_000) / 10_000;
}

export function presentPracticeSummary(
  state: PracticeStateRow,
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

const ACTIVE_PHRASE_EXISTS_SQL = `
  SELECT 1 FROM phrase_progress AS progress
  JOIN phrases AS p ON p.id = progress.phrase_id
  WHERE progress.user_id = ? AND progress.phrase_id = ?
    AND progress.status IN (${ACTIVE_STATUS_SQL})
    AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
`;

const STATE_COLUMNS_SQL = `
  practice_count, again_count, hard_count, good_count, easy_count,
  last_error_context, last_rating, last_practiced_at, next_review_at,
  fsrs_state, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses,
  fsrs_scheduled_days, fsrs_learning_step, fsrs_schedule_status, updated_at
`;

const EVENT_SNAPSHOT_SQL = `
  COALESCE(
    (SELECT json_group_array(json_array(id, rating, error_context, practiced_at))
     FROM (SELECT id, rating, error_context, practiced_at
           FROM phrase_practice_events
           WHERE user_id = ? AND phrase_id = ?
           ORDER BY practiced_at ASC, id ASC)),
    '[]'
  )
`;

const APPEND_GUARD_SQL = `
  (SELECT COUNT(*) FROM phrase_practice_events WHERE user_id = ? AND phrase_id = ?) = ?
  AND COALESCE(
    (SELECT json_array(id, rating, error_context, practiced_at)
     FROM phrase_practice_events
     WHERE user_id = ? AND phrase_id = ?
     ORDER BY practiced_at DESC, id DESC LIMIT 1),
    'null'
  ) = ?
`;

function latestSnapshot(latest: PracticeEventRow | null): string {
  return latest ? JSON.stringify([latest.id, latest.rating, latest.error_context, latest.practiced_at]) : "null";
}

async function readPhraseAndState(db: D1Database, userId: string, phraseId: string) {
  const [active, state, latest, countRow] = await db.batch([
    db.prepare(ACTIVE_PHRASE_EXISTS_SQL).bind(userId, phraseId),
    db.prepare(`SELECT ${STATE_COLUMNS_SQL} FROM phrase_practice_state WHERE user_id = ? AND phrase_id = ?`)
      .bind(userId, phraseId),
    db.prepare(`
      SELECT id, rating, error_context, practiced_at FROM phrase_practice_events
      WHERE user_id = ? AND phrase_id = ?
      ORDER BY practiced_at DESC, id DESC LIMIT 1
    `).bind(userId, phraseId),
    db.prepare("SELECT COUNT(*) AS n FROM phrase_practice_events WHERE user_id = ? AND phrase_id = ?")
      .bind(userId, phraseId),
  ]);
  const eventCount = Number((countRow.results[0] as { n: number } | undefined)?.n ?? 0);
  return {
    active: active.results.length > 0,
    state: (state.results[0] as PracticeStateRow | undefined) ?? null,
    latest: (latest.results[0] as PracticeEventRow | undefined) ?? null,
    eventCount,
  };
}

async function readOrderedEvents(
  db: D1Database,
  userId: string,
  phraseId: string,
): Promise<PracticeEventRow[]> {
  const { results } = await db.prepare(`
    SELECT id, rating, error_context, practiced_at
    FROM phrase_practice_events
    WHERE user_id = ? AND phrase_id = ?
    ORDER BY practiced_at ASC, id ASC
  `).bind(userId, phraseId).all<PracticeEventRow>();
  return results;
}

function upsertStateStatement(
  db: D1Database,
  userId: string,
  phraseId: string,
  state: PracticeStateRow,
  requirePriorChange = false,
) {
  return db.prepare(`
    INSERT INTO phrase_practice_state (
      user_id, phrase_id, practice_count, again_count, hard_count, good_count, easy_count,
      last_error_context, last_rating, last_practiced_at, next_review_at,
      fsrs_state, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses,
      fsrs_scheduled_days, fsrs_learning_step, fsrs_schedule_status, updated_at
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    ${requirePriorChange ? "WHERE changes() = 1" : ""}
    ON CONFLICT(user_id, phrase_id) DO UPDATE SET
      practice_count = excluded.practice_count,
      again_count = excluded.again_count,
      hard_count = excluded.hard_count,
      good_count = excluded.good_count,
      easy_count = excluded.easy_count,
      last_error_context = excluded.last_error_context,
      last_rating = excluded.last_rating,
      last_practiced_at = excluded.last_practiced_at,
      next_review_at = excluded.next_review_at,
      fsrs_state = excluded.fsrs_state,
      fsrs_stability = excluded.fsrs_stability,
      fsrs_difficulty = excluded.fsrs_difficulty,
      fsrs_reps = excluded.fsrs_reps,
      fsrs_lapses = excluded.fsrs_lapses,
      fsrs_scheduled_days = excluded.fsrs_scheduled_days,
      fsrs_learning_step = excluded.fsrs_learning_step,
      fsrs_schedule_status = excluded.fsrs_schedule_status,
      updated_at = excluded.updated_at
  `).bind(
    userId,
    phraseId,
    state.practice_count,
    state.again_count,
    state.hard_count,
    state.good_count,
    state.easy_count,
    state.last_error_context,
    state.last_rating,
    state.last_practiced_at,
    state.next_review_at,
    state.fsrs_state,
    state.fsrs_stability,
    state.fsrs_difficulty,
    state.fsrs_reps,
    state.fsrs_lapses,
    state.fsrs_scheduled_days,
    state.fsrs_learning_step,
    state.fsrs_schedule_status,
    state.updated_at,
  );
}

export async function getPracticeSummary(
  db: D1Database,
  userId: string,
  phraseId: string,
  now: Date = new Date(),
): Promise<PracticeSummary | null> {
  const row = await db.prepare(`
    SELECT ${STATE_COLUMNS_SQL}
    FROM phrase_practice_state
    WHERE user_id = ? AND phrase_id = ?
      AND EXISTS (${ACTIVE_PHRASE_EXISTS_SQL})
  `).bind(userId, phraseId, userId, phraseId).first<PracticeStateRow>();
  return row ? presentPracticeSummary(row, now) : null;
}

export async function recordPracticeReviews(
  db: D1Database,
  userId: string,
  entries: readonly PracticeLogEntryInput[],
  now: Date = new Date(),
): Promise<{
  recorded: number;
  updated: number;
  failed: number;
  results: PracticeLogEntryResult[];
}> {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const results: PracticeLogEntryResult[] = [];
  const cache = new Map<string, Awaited<ReturnType<typeof readPhraseAndState>>>();
  let recorded = 0;
  let updated = 0;
  let failed = 0;

  async function logOne(entry: PracticeLogEntryInput, index: number, errorContext: string, hasExplicitContext: boolean) {
    for (let attempt = 0; attempt <= MAX_CONCURRENCY_RETRIES; attempt += 1) {
      let current = cache.get(entry.phraseId);
      if (!current || attempt > 0) {
        current = await readPhraseAndState(db, userId, entry.phraseId);
        cache.set(entry.phraseId, current);
      }
      if (!current.active) {
        return { ok: false as const, error: "Phrase not found or not saved in Practice." };
      }
      const { latest, state, eventCount } = current;
      const latestMs = latest ? Date.parse(latest.practiced_at) : Number.NaN;
      // Treat slight backward clock skew as inside the current session window rather than crashing FSRS.
      const isDebounced = Boolean(
        latest && Number.isFinite(latestMs) && (nowMs < latestMs || nowMs - latestMs < PRACTICE_DEBOUNCE_MS),
      );

      if (isDebounced && latest) {
        const events = await readOrderedEvents(db, userId, entry.phraseId);
        const target = events.at(-1);
        if (!target || target.id !== latest.id) continue;
        // Preserve the existing error note on debounced again/hard updates when errorContext is omitted.
        const nextNote = (entry.rating === "again" || entry.rating === "hard") && !hasExplicitContext
          ? target.error_context
          : errorContext;
        const nextEvent: PracticeEventRow = {
          ...target,
          rating: entry.rating,
          error_context: nextNote,
        };
        const nextEvents = [...events.slice(0, -1), nextEvent];
        const nextState = replayPracticeEvents(nextEvents, entry.phraseId, nowIso);
        const [eventWrite] = await db.batch([
          db.prepare(`
            UPDATE phrase_practice_events
            SET rating = ?, error_context = ?
            WHERE id = ? AND user_id = ? AND phrase_id = ?
              AND EXISTS (${ACTIVE_PHRASE_EXISTS_SQL})
              AND ${EVENT_SNAPSHOT_SQL} = ?
          `).bind(
            entry.rating,
            nextNote,
            target.id,
            userId,
            entry.phraseId,
            userId,
            entry.phraseId,
            userId,
            entry.phraseId,
            eventSnapshot(events),
          ),
          upsertStateStatement(db, userId, entry.phraseId, nextState, true),
        ]);
        if (eventWrite.meta.changes !== 1) continue;
        cache.set(entry.phraseId, { active: true, state: nextState, latest: nextEvent, eventCount: nextEvents.length });
        return {
          ok: true as const,
          debounced: true,
          eventId: target.id,
          previousEvent: { rating: target.rating, errorContext: target.error_context },
          practice: presentPracticeSummary(nextState, now),
        };
      }

      const eventId = `practice-${crypto.randomUUID()}`;
      const newEvent: PracticeEventRow = {
        id: eventId,
        rating: entry.rating,
        error_context: errorContext,
        practiced_at: nowIso,
      };
      // Incremental O(1) step when state matches the event count; replay only to self-heal mismatch.
      const nextState = state && state.practice_count === eventCount && latest
        ? advancePracticeState(state, newEvent, nowIso)
        : replayPracticeEvents(
          [...(latest ? await readOrderedEvents(db, userId, entry.phraseId) : []), newEvent],
          entry.phraseId,
          nowIso,
        );
      const [eventWrite] = await db.batch([
        db.prepare(`
          INSERT INTO phrase_practice_events (id, user_id, phrase_id, rating, error_context, practiced_at)
          SELECT ?, ?, ?, ?, ?, ?
          WHERE EXISTS (${ACTIVE_PHRASE_EXISTS_SQL})
            AND ${APPEND_GUARD_SQL}
        `).bind(
          eventId,
          userId,
          entry.phraseId,
          entry.rating,
          errorContext,
          nowIso,
          userId,
          entry.phraseId,
          userId,
          entry.phraseId,
          eventCount,
          userId,
          entry.phraseId,
          latestSnapshot(latest),
        ),
        upsertStateStatement(db, userId, entry.phraseId, nextState, true),
      ]);
      if (eventWrite.meta.changes !== 1) continue;
      cache.set(entry.phraseId, { active: true, state: nextState, latest: newEvent, eventCount: eventCount + 1 });
      return {
        ok: true as const,
        debounced: false,
        eventId,
        practice: presentPracticeSummary(nextState, now),
      };
    }
    void index;
    return { ok: false as const, error: "Practice card changed while logging. Retry." };
  }

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const cleaned = cleanErrorContext(entry.rating, entry.errorContext);
    if (!cleaned.ok) {
      failed += 1;
      results.push({ index, phraseId: entry.phraseId, ok: false, error: cleaned.error });
      continue;
    }
    const outcome = await logOne(entry, index, cleaned.value, entry.errorContext != null);
    if (!outcome.ok) {
      failed += 1;
      results.push({ index, phraseId: entry.phraseId, ok: false, error: outcome.error });
    } else if (outcome.debounced) {
      updated += 1;
      results.push({ index, phraseId: entry.phraseId, ...outcome });
    } else {
      recorded += 1;
      results.push({ index, phraseId: entry.phraseId, ...outcome });
    }
  }

  return { recorded, updated, failed, results };
}

type CandidateRow = {
  phrase_id: string;
  text: string;
  source_type: "preset" | "custom";
  status: VocabularyStatus;
  translation: string;
  context: string;
  practice_count: number | null;
  again_count: number | null;
  hard_count: number | null;
  good_count: number | null;
  easy_count: number | null;
  last_error_context: string | null;
  last_rating: PracticeRating | null;
  last_practiced_at: string | null;
  next_review_at: string | null;
  fsrs_state: number | null;
  fsrs_stability: number | null;
  fsrs_difficulty: number | null;
  fsrs_reps: number | null;
  fsrs_lapses: number | null;
  fsrs_scheduled_days: number | null;
  fsrs_learning_step: number | null;
  fsrs_schedule_status: PracticeScheduleStatus | null;
  state_updated_at: string | null;
};

function rowToState(row: CandidateRow): PracticeStateRow {
  if (
    row.practice_count === null
    || row.again_count === null
    || row.hard_count === null
    || row.good_count === null
    || row.easy_count === null
    || row.last_error_context === null
    || row.last_rating === null
    || row.last_practiced_at === null
    || row.next_review_at === null
    || row.fsrs_state === null
    || row.fsrs_stability === null
    || row.fsrs_difficulty === null
    || row.fsrs_reps === null
    || row.fsrs_lapses === null
    || row.fsrs_scheduled_days === null
    || row.fsrs_learning_step === null
    || row.fsrs_schedule_status === null
    || row.state_updated_at === null
  ) {
    throw new Error(`Corrupt phrase_practice_state row for ${row.phrase_id}.`);
  }
  return {
    practice_count: row.practice_count,
    again_count: row.again_count,
    hard_count: row.hard_count,
    good_count: row.good_count,
    easy_count: row.easy_count,
    last_error_context: row.last_error_context,
    last_rating: row.last_rating,
    last_practiced_at: row.last_practiced_at,
    next_review_at: row.next_review_at,
    fsrs_state: row.fsrs_state,
    fsrs_stability: row.fsrs_stability,
    fsrs_difficulty: row.fsrs_difficulty,
    fsrs_reps: row.fsrs_reps,
    fsrs_lapses: row.fsrs_lapses,
    fsrs_scheduled_days: row.fsrs_scheduled_days,
    fsrs_learning_step: row.fsrs_learning_step,
    fsrs_schedule_status: row.fsrs_schedule_status,
    updated_at: row.state_updated_at,
  };
}

function projectCandidate(
  row: CandidateRow,
  category: PracticeReviewCategory,
  reason: PracticeCandidateReason,
  practice: PracticeSummary | null,
): ReviewCandidate {
  return {
    phraseId: row.phrase_id,
    text: row.text,
    sourceType: row.source_type,
    category,
    translation: row.translation,
    context: row.context,
    reason,
    practice,
  };
}

export async function getReviewCandidates(
  db: D1Database,
  userId: string,
  options: {
    limit?: number;
    category?: PracticeReviewCategory;
    includeLearned?: boolean;
    includeNew?: boolean;
    now?: Date;
  } = {},
): Promise<{
  evaluatedAt: string;
  candidates: ReviewCandidate[];
  counts: { dueLearning: number; dueLearned: number; newLearning: number; newLearned?: number };
}> {
  const {
    category,
    includeLearned = true,
    includeNew = true,
    now = new Date(),
  } = options;
  const limit = clampLimit(options.limit);
  const nowIso = now.toISOString();
  // Never include to_learn or removed (pick) cards in review recommendations.
  const dueStatuses = category === "learning"
    ? ["learning_now"]
    : category === "learned"
      ? ["learnt", "learned"]
      : includeLearned
        ? ["learning_now", "learnt", "learned"]
        : ["learning_now"];
  const newStatuses = category === "learned" ? ["learnt", "learned"] : ["learning_now"];
  const statusPlaceholders = (list: readonly string[]) => list.map(() => "?").join(", ");

  // Query 1 drives from phrase_practice_state using idx_phrase_practice_state_user_due.
  const dueQuery = db.prepare(`
    SELECT p.id AS phrase_id, p.text, p.source_type, progress.status,
           ${practiceTranslation} AS translation,
           CASE WHEN progress.practice_meaning_id = '' THEN '' ELSE ${practiceContext} END AS context,
           state.practice_count, state.again_count, state.hard_count, state.good_count, state.easy_count,
           state.last_error_context, state.last_rating, state.last_practiced_at, state.next_review_at,
           state.fsrs_state, state.fsrs_stability, state.fsrs_difficulty, state.fsrs_reps,
           state.fsrs_lapses, state.fsrs_scheduled_days, state.fsrs_learning_step,
           state.fsrs_schedule_status, state.updated_at AS state_updated_at
    FROM phrase_practice_state AS state
    JOIN phrase_progress AS progress
      ON progress.user_id = state.user_id AND progress.phrase_id = state.phrase_id
    JOIN phrases AS p ON p.id = progress.phrase_id
    ${personalMeaningJoin}
    WHERE state.user_id = ?
      AND state.next_review_at <= ?
      AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
      AND progress.status IN (${statusPlaceholders(dueStatuses)})
  `).bind(userId, userId, nowIso, ...dueStatuses);

  // Query 2 fetches only unpracticed cards for the eligible bucket (never unpracticed learned in mixed mode).
  const newCountQuery = db.prepare(`
    SELECT COUNT(*) AS n
    FROM phrase_progress AS progress
    JOIN phrases AS p ON p.id = progress.phrase_id
    WHERE progress.user_id = ?
      AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
      AND progress.status IN (${statusPlaceholders(newStatuses)})
      AND NOT EXISTS (
        SELECT 1 FROM phrase_practice_state AS state
        WHERE state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
      )
  `).bind(userId, ...newStatuses);

  const newRowsQuery = db.prepare(`
    SELECT p.id AS phrase_id, p.text, p.source_type, progress.status,
           ${practiceTranslation} AS translation,
           CASE WHEN progress.practice_meaning_id = '' THEN '' ELSE ${practiceContext} END AS context
    FROM phrase_progress AS progress
    JOIN phrases AS p ON p.id = progress.phrase_id
    ${personalMeaningJoin}
    WHERE progress.user_id = ?
      AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
      AND progress.status IN (${statusPlaceholders(newStatuses)})
      AND NOT EXISTS (
        SELECT 1 FROM phrase_practice_state AS state
        WHERE state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
      )
    ORDER BY julianday(progress.updated_at) ASC, p.id ASC
    LIMIT ?
  `).bind(userId, userId, ...newStatuses, limit);

  const [dueResult, newCountResult, newRowsResult] = includeNew
    ? await db.batch([dueQuery, newCountQuery, newRowsQuery])
    : await db.batch([dueQuery, newCountQuery]);

  const dueLearning: ReviewCandidate[] = [];
  const dueLearned: ReviewCandidate[] = [];

  for (const row of dueResult.results as CandidateRow[]) {
    const mappedCategory = vocabularyCategoryFromStatus(row.status);
    if (mappedCategory === "to_learn") continue;
    const state = rowToState(row);
    const summary = presentPracticeSummary(state, now);
    if (mappedCategory === "learning") {
      dueLearning.push(projectCandidate(row, "learning", state.last_rating === "again" ? "recent_again" : "due", summary));
    } else {
      dueLearned.push(projectCandidate(row, "learned", "due_learned", summary));
    }
  }

  const compareDue = (a: ReviewCandidate, b: ReviewCandidate) => {
    const ra = a.practice!.retrievability;
    const rb = b.practice!.retrievability;
    if (ra !== rb) return ra - rb;
    const aa = a.practice!.lastRating === "again" ? 0 : 1;
    const ab = b.practice!.lastRating === "again" ? 0 : 1;
    if (aa !== ab) return aa - ab;
    return compareBinary(a.practice!.nextReviewAt, b.practice!.nextReviewAt) || compareBinary(a.phraseId, b.phraseId);
  };
  dueLearning.sort(compareDue);
  dueLearned.sort(compareDue);

  const newTotal = Number((newCountResult.results[0] as { n: number } | undefined)?.n ?? 0);
  const newCandidates: ReviewCandidate[] = includeNew && newRowsResult
    ? (newRowsResult.results as CandidateRow[]).map(row =>
      projectCandidate(row, category === "learned" ? "learned" : "learning", "new", null))
    : [];

  return {
    evaluatedAt: nowIso,
    candidates: [...dueLearning, ...dueLearned, ...newCandidates].slice(0, limit),
    counts: {
      dueLearning: dueLearning.length,
      dueLearned: dueLearned.length,
      newLearning: category === "learned" ? 0 : newTotal,
      ...(category === "learned" ? { newLearned: newTotal } : {}),
    },
  };
}

export function isProblematicPractice(
  state: Pick<PracticeStateRow, "again_count" | "hard_count" | "last_rating">,
): boolean {
  return state.again_count >= 2
    || (state.again_count >= 1 && state.hard_count >= 1)
    || state.last_rating === "again";
}

export async function getReviewBoard(
  db: D1Database,
  userId: string,
  now: Date = new Date(),
): Promise<ReviewBoard> {
  const nowIso = now.toISOString();
  // Strictly slice over learning_now and learnt/learned — never to_learn or pick.
  const [practicedResult, unpracticedResult] = await db.batch([
    db.prepare(`
      SELECT p.id AS phrase_id, p.text, p.source_type, progress.status,
             ${practiceTranslation} AS translation,
             CASE WHEN progress.practice_meaning_id = '' THEN '' ELSE ${practiceContext} END AS context,
             state.practice_count, state.again_count, state.hard_count, state.good_count, state.easy_count,
             state.last_error_context, state.last_rating, state.last_practiced_at, state.next_review_at,
             state.fsrs_state, state.fsrs_stability, state.fsrs_difficulty, state.fsrs_reps,
             state.fsrs_lapses, state.fsrs_scheduled_days, state.fsrs_learning_step,
             state.fsrs_schedule_status, state.updated_at AS state_updated_at
      FROM phrase_practice_state AS state
      JOIN phrase_progress AS progress
        ON progress.user_id = state.user_id AND progress.phrase_id = state.phrase_id
      JOIN phrases AS p ON p.id = progress.phrase_id
      ${personalMeaningJoin}
      WHERE state.user_id = ?
        AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
        AND progress.status IN ('learning_now', 'learnt', 'learned')
    `).bind(userId, userId),
    db.prepare(`
      SELECT COUNT(*) AS n
      FROM phrase_progress AS progress
      JOIN phrases AS p ON p.id = progress.phrase_id
      WHERE progress.user_id = ?
        AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
        AND progress.status IN ('learning_now', 'learnt', 'learned')
        AND NOT EXISTS (
          SELECT 1 FROM phrase_practice_state AS state
          WHERE state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
        )
    `).bind(userId),
  ]);

  const dueToday: ReviewBoardItem[] = [];
  const problematic: ReviewBoardItem[] = [];
  const upcoming: ReviewBoardItem[] = [];

  for (const row of practicedResult.results as CandidateRow[]) {
    const mappedCategory = vocabularyCategoryFromStatus(row.status);
    if (mappedCategory === "to_learn") continue;
    const state = rowToState(row);
    const practice = presentPracticeSummary(state, now);
    const isProblematic = isProblematicPractice(state);
    const item: ReviewBoardItem = {
      phraseId: row.phrase_id,
      text: row.text,
      sourceType: row.source_type,
      category: mappedCategory,
      translation: row.translation,
      context: row.context,
      problematic: isProblematic,
      nextDays: previewNextReviewDays(state, now),
      practice,
    };
    if (state.next_review_at <= nowIso) {
      dueToday.push(item);
    } else if (isProblematic) {
      problematic.push(item);
    } else {
      upcoming.push(item);
    }
  }

  dueToday.sort((a, b) => {
    if (a.practice.retrievability !== b.practice.retrievability) {
      return a.practice.retrievability - b.practice.retrievability;
    }
    const aa = a.practice.lastRating === "again" ? 0 : 1;
    const ab = b.practice.lastRating === "again" ? 0 : 1;
    return (aa - ab)
      || compareBinary(a.practice.nextReviewAt, b.practice.nextReviewAt)
      || compareBinary(a.phraseId, b.phraseId);
  });
  problematic.sort((a, b) =>
    (b.practice.ratings.again - a.practice.ratings.again)
    || (b.practice.ratings.hard - a.practice.ratings.hard)
    || (a.practice.retrievability - b.practice.retrievability)
    || compareBinary(a.phraseId, b.phraseId));
  upcoming.sort((a, b) =>
    compareBinary(a.practice.nextReviewAt, b.practice.nextReviewAt)
    || compareBinary(a.phraseId, b.phraseId));

  return {
    evaluatedAt: nowIso,
    dueToday,
    problematic,
    upcoming,
    unpracticedCount: Number((unpracticedResult.results[0] as { n: number } | undefined)?.n ?? 0),
  };
}

export async function listPracticeHistory(
  db: D1Database,
  userId: string,
  phraseId: string,
  options: { limit?: number; cursor?: PracticeHistoryCursor } = {},
): Promise<
  | { ok: true; entries: PracticeHistoryEntry[]; nextCursor: PracticeHistoryCursor | null; hasMore: boolean }
  | { ok: false; error: string }
> {
  const { cursor } = options;
  const limit = clampLimit(options.limit);
  if (cursor && cursor.phraseId !== phraseId) {
    return { ok: false, error: "Use nextCursor with the same phraseId or restart the list." };
  }
  if (cursor && !isPracticeTimestamp(cursor.practicedAt)) {
    return { ok: false, error: "Invalid cursor timestamp. Restart the list." };
  }
  const [active, history] = await db.batch([
    db.prepare(ACTIVE_PHRASE_EXISTS_SQL).bind(userId, phraseId),
    db.prepare(`
      SELECT id, rating, error_context, practiced_at
      FROM phrase_practice_events
      WHERE user_id = ? AND phrase_id = ?
        ${cursor ? "AND (practiced_at, id) < (?, ?)" : ""}
      ORDER BY practiced_at DESC, id DESC
      LIMIT ?
    `).bind(
      userId,
      phraseId,
      ...(cursor ? [cursor.practicedAt, cursor.eventId] : []),
      limit + 1,
    ),
  ]);
  if (!active.results.length) {
    return { ok: false, error: "Phrase not found." };
  }

  const rows = history.results as PracticeEventRow[];
  const entries = rows.slice(0, limit).map(row => ({
    eventId: row.id,
    rating: row.rating,
    errorContext: row.error_context,
    practicedAt: row.practiced_at,
  }));
  const last = rows[limit - 1];
  const nextCursor = rows.length > limit
    ? { phraseId, practicedAt: last.practiced_at, eventId: last.id }
    : null;
  return { ok: true, entries, nextCursor, hasMore: nextCursor !== null };
}

export async function deletePracticeEvent(
  db: D1Database,
  userId: string,
  phraseId: string,
  eventId: string,
  now: Date = new Date(),
): Promise<{ deleted: true; phraseId: string; eventId: string; practice: PracticeSummary | null } | null> {
  const nowIso = now.toISOString();
  for (let attempt = 0; attempt <= MAX_CONCURRENCY_RETRIES; attempt += 1) {
    const [active, history] = await db.batch([
      db.prepare(ACTIVE_PHRASE_EXISTS_SQL).bind(userId, phraseId),
      db.prepare(`
        SELECT id, rating, error_context, practiced_at
        FROM phrase_practice_events
        WHERE user_id = ? AND phrase_id = ?
        ORDER BY practiced_at ASC, id ASC
      `).bind(userId, phraseId),
    ]);
    if (!active.results.length) return null;
    const events = history.results as PracticeEventRow[];
    if (!events.some(event => event.id === eventId)) return null;

    const remaining = events.filter(event => event.id !== eventId);
    const recomputed = remaining.length ? replayPracticeEvents(remaining, phraseId, nowIso) : null;
    const [deleted] = await db.batch([
      db.prepare(`
        DELETE FROM phrase_practice_events
        WHERE id = ? AND user_id = ? AND phrase_id = ?
          AND EXISTS (${ACTIVE_PHRASE_EXISTS_SQL})
          AND ${EVENT_SNAPSHOT_SQL} = ?
      `).bind(eventId, userId, phraseId, userId, phraseId, userId, phraseId, eventSnapshot(events)),
      recomputed
        ? upsertStateStatement(db, userId, phraseId, recomputed, true)
        : db.prepare(`
          DELETE FROM phrase_practice_state
          WHERE user_id = ? AND phrase_id = ? AND changes() = 1
        `).bind(userId, phraseId),
    ]);
    if (deleted.meta.changes === 1) {
      return {
        deleted: true,
        phraseId,
        eventId,
        practice: recomputed ? presentPracticeSummary(recomputed, now) : null,
      };
    }
  }
  return null;
}

export async function restorePracticeEvent(
  db: D1Database,
  userId: string,
  phraseId: string,
  eventId: string,
  rating: PracticeRating,
  rawErrorContext: string,
  now: Date = new Date(),
): Promise<{ restored: true; phraseId: string; eventId: string; practice: PracticeSummary } | null> {
  const cleaned = cleanErrorContext(rating, rawErrorContext);
  if (!cleaned.ok) return null;
  const nowIso = now.toISOString();
  for (let attempt = 0; attempt <= MAX_CONCURRENCY_RETRIES; attempt += 1) {
    const [active, history] = await db.batch([
      db.prepare(ACTIVE_PHRASE_EXISTS_SQL).bind(userId, phraseId),
      db.prepare(`
        SELECT id, rating, error_context, practiced_at
        FROM phrase_practice_events
        WHERE user_id = ? AND phrase_id = ?
        ORDER BY practiced_at ASC, id ASC
      `).bind(userId, phraseId),
    ]);
    if (!active.results.length) return null;
    const events = history.results as PracticeEventRow[];
    const idx = events.findIndex(event => event.id === eventId);
    if (idx === -1) return null;

    const updatedEvents = events.map((event, i) =>
      i === idx ? { ...event, rating, error_context: cleaned.value } : event);
    const recomputed = replayPracticeEvents(updatedEvents, phraseId, nowIso);
    const [updated] = await db.batch([
      db.prepare(`
        UPDATE phrase_practice_events
        SET rating = ?, error_context = ?
        WHERE id = ? AND user_id = ? AND phrase_id = ?
          AND EXISTS (${ACTIVE_PHRASE_EXISTS_SQL})
          AND ${EVENT_SNAPSHOT_SQL} = ?
      `).bind(
        rating,
        cleaned.value,
        eventId,
        userId,
        phraseId,
        userId,
        phraseId,
        userId,
        phraseId,
        eventSnapshot(events),
      ),
      upsertStateStatement(db, userId, phraseId, recomputed, true),
    ]);
    if (updated.meta.changes === 1) {
      return {
        restored: true,
        phraseId,
        eventId,
        practice: presentPracticeSummary(recomputed, now),
      };
    }
  }
  return null;
}
