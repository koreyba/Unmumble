import { vocabularyCategoryFromStatus, type VocabularyCategory, type VocabularyStatus } from "./contracts.ts";
import { personalMeaningJoin, practiceContext, practiceTranslation } from "./edit-practice-phrase.ts";
import { calendarDaysBetween, localDateOf, localDayBoundsIso } from "./page-filters.ts";
import {
  advancePracticeState,
  clampLimit,
  cleanErrorContext,
  compareBinary,
  estimateRetrievability,
  hasReachedLearned,
  isFirstLearningState,
  isPracticeTimestamp,
  isProblematicPractice,
  PRACTICE_LOG_BATCH_LIMIT,
  PRACTICE_RATINGS,
  PRACTICE_READ_LIMIT,
  presentPracticeSummary,
  previewNextReviewDays,
  replayPracticeEvents,
  type PracticeEventRow,
  type PracticeRating,
  type PracticeScheduleStatus,
  type PracticeStateRow,
  type PracticeSummary,
} from "./fsrs-engine.ts";

export {
  clampLimit,
  cleanErrorContext,
  estimateRetrievability,
  isFirstLearningState,
  isPracticeTimestamp,
  isProblematicPractice,
  PRACTICE_LOG_BATCH_LIMIT,
  PRACTICE_RATINGS,
  PRACTICE_READ_LIMIT,
  presentPracticeSummary,
  previewNextReviewDays,
  replayPracticeEvents,
  type PracticeRating,
  type PracticeSummary,
};

const PRACTICE_DEBOUNCE_MS = 20 * 60 * 1000;
const MAX_CONCURRENCY_RETRIES = 2;
const DEFAULT_UPCOMING_DAYS = 7;
const ACTIVE_STATUS_SQL = "'to_learn', 'learning_now', 'learnt', 'learned'";

type PracticeReviewCategory = Exclude<VocabularyCategory, "to_learn">;
type PracticeCandidateReason = "recent_again" | "due" | "due_learned" | "new";

const REVIEW_STATUSES: Record<PracticeReviewCategory, readonly VocabularyStatus[]> = {
  learning: ["learning_now"],
  learned: ["learnt", "learned"],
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

/** A saved Learning Now card with no practice yet, so it is not in the review schedule. */
export type ReviewNewItem = Omit<ReviewBoardItem, "practice"> & { practice: null };

export type ReviewBoard = {
  evaluatedAt: string;
  autoMoveToLearned: boolean;
  dueToday: ReviewBoardItem[];
  problematic: ReviewBoardItem[];
  upcoming: ReviewBoardItem[];
  unpracticed: ReviewNewItem[];
};

export type UpcomingReviewCursor = {
  nextReviewAt: string;
  phraseId: string;
};

type UpcomingReviewDay = {
  day: number;
  date: string;
  total: number;
  learning: number;
  learned: number;
};

type UpcomingReviewCard = {
  phraseId: string;
  text: string;
  category: PracticeReviewCategory;
  translation: string;
  date: string;
  nextReviewAt: string;
  lastRating: PracticeRating;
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
  nextEvent?: { rating: PracticeRating; errorContext: string };
  practice?: PracticeSummary;
  movedToLearned?: true;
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

function eventSnapshot(events: readonly PracticeEventRow[]): string {
  return JSON.stringify(events.map(event => [event.id, event.rating, event.error_context, event.practiced_at]));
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

/**
 * Runs right after the state write of a practice. It stamps the card with the
 * practice time, so undoAutoMoveStatement can tell this move from a manual one.
 */
function autoMoveStatement(db: D1Database, userId: string, phraseId: string, practicedAt: string) {
  return db.prepare(`
    UPDATE phrase_progress SET status = 'learnt', updated_at = ?
    WHERE user_id = ? AND phrase_id = ? AND status = 'learning_now' AND changes() = 1
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND auto_move_to_learned = 1)
  `).bind(practicedAt, userId, phraseId, userId);
}

/** Returns a card to Learning Now when the practice that moved it is corrected or deleted. */
function undoAutoMoveStatement(
  db: D1Database,
  userId: string,
  phraseId: string,
  practicedAt: string,
  nowIso: string,
) {
  return db.prepare(`
    UPDATE phrase_progress SET status = 'learning_now', updated_at = ?
    WHERE user_id = ? AND phrase_id = ? AND status = 'learnt' AND updated_at = ? AND changes() = 1
  `).bind(nowIso, userId, phraseId, practicedAt);
}

function undoAutoMoveUnlessLearned(
  db: D1Database,
  userId: string,
  phraseId: string,
  state: Parameters<typeof hasReachedLearned>[0] | null,
  latest: PracticeEventRow | undefined,
  nowIso: string,
) {
  if (!latest || (state && hasReachedLearned(state))) return [];
  return [undoAutoMoveStatement(db, userId, phraseId, latest.practiced_at, nowIso)];
}

export async function setAutoMoveToLearned(
  db: D1Database,
  userId: string,
  enabled: boolean,
  now: Date = new Date(),
): Promise<void> {
  await db.prepare("UPDATE users SET auto_move_to_learned = ?, updated_at = ? WHERE id = ?")
    .bind(enabled ? 1 : 0, now.toISOString(), userId)
    .run();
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

function compareDueItems(
  a: { phraseId: string; practice: PracticeSummary | null; firstLearning: boolean },
  b: { phraseId: string; practice: PracticeSummary | null; firstLearning: boolean },
): number {
  // Prioritize Day-1 follow-ups first without misreporting their retrievability as 0.
  const fa = a.firstLearning ? 0 : 1;
  const fb = b.firstLearning ? 0 : 1;
  if (fa !== fb) return fa - fb;
  const ra = a.practice!.retrievability;
  const rb = b.practice!.retrievability;
  if (ra !== rb) return ra - rb;
  const aa = a.practice!.lastRating === "again" ? 0 : 1;
  const ab = b.practice!.lastRating === "again" ? 0 : 1;
  return (aa - ab)
    || compareBinary(a.practice!.nextReviewAt, b.practice!.nextReviewAt)
    || compareBinary(a.phraseId, b.phraseId);
}

// Exclude cards already practiced today so 25h/26h DST fall-back days do not keep rated cards in Review today.
function isDueToday(state: PracticeStateRow, today: { startIso: string; endIso: string }): boolean {
  return state.next_review_at < today.endIso && state.last_practiced_at < today.startIso;
}

function updateEventStatement(
  db: D1Database,
  userId: string,
  phraseId: string,
  eventId: string,
  rating: PracticeRating,
  errorContext: string,
  snapshot: string,
) {
  return db.prepare(`
    UPDATE phrase_practice_events
    SET rating = ?, error_context = ?
    WHERE id = ? AND user_id = ? AND phrase_id = ?
      AND EXISTS (${ACTIVE_PHRASE_EXISTS_SQL})
      AND ${EVENT_SNAPSHOT_SQL} = ?
  `).bind(rating, errorContext, eventId, userId, phraseId, userId, phraseId, userId, phraseId, snapshot);
}

function practicedRowsQuery(
  db: D1Database,
  userId: string,
  statuses: readonly string[],
  bounds?: { dueBefore: string; practicedBefore?: string },
) {
  const placeholders = statuses.map(() => "?").join(", ");
  return db.prepare(`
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
      ${bounds ? "AND state.next_review_at < ?" : ""}
      ${bounds?.practicedBefore ? "AND state.last_practiced_at < ?" : ""}
      AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
      AND progress.status IN (${placeholders})
  `).bind(
    userId,
    userId,
    ...(bounds ? [bounds.dueBefore] : []),
    ...(bounds?.practicedBefore ? [bounds.practicedBefore] : []),
    ...statuses,
  );
}

function unpracticedCountQuery(db: D1Database, userId: string, statuses: readonly string[]) {
  const placeholders = statuses.map(() => "?").join(", ");
  return db.prepare(`
    SELECT COUNT(*) AS n
    FROM phrase_progress AS progress
    JOIN phrases AS p ON p.id = progress.phrase_id
    WHERE progress.user_id = ?
      AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
      AND progress.status IN (${placeholders})
      AND NOT EXISTS (
        SELECT 1 FROM phrase_practice_state AS state
        WHERE state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
      )
  `).bind(userId, ...statuses);
}

const UNPRACTICED_ORDER_SQL = {
  oldest: "julianday(progress.updated_at) ASC, p.id ASC",
  // The most recently moved cards first, so a word just added is at the top.
  board: "julianday(progress.updated_at) DESC, p.id ASC",
} as const;

function unpracticedRowsQuery(
  db: D1Database,
  userId: string,
  statuses: readonly string[],
  order: keyof typeof UNPRACTICED_ORDER_SQL,
  limit = -1, // SQLite reads a negative LIMIT as "no limit".
) {
  const placeholders = statuses.map(() => "?").join(", ");
  return db.prepare(`
    SELECT p.id AS phrase_id, p.text, p.source_type, progress.status,
           ${practiceTranslation} AS translation,
           CASE WHEN progress.practice_meaning_id = '' THEN '' ELSE ${practiceContext} END AS context
    FROM phrase_progress AS progress
    JOIN phrases AS p ON p.id = progress.phrase_id
    ${personalMeaningJoin}
    WHERE progress.user_id = ?
      AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
      AND progress.status IN (${placeholders})
      AND NOT EXISTS (
        SELECT 1 FROM phrase_practice_state AS state
        WHERE state.user_id = progress.user_id AND state.phrase_id = progress.phrase_id
      )
    ORDER BY ${UNPRACTICED_ORDER_SQL[order]}
    LIMIT ?
  `).bind(userId, userId, ...statuses, limit);
}

export async function recordPracticeReviews(
  db: D1Database,
  userId: string,
  entries: readonly PracticeLogEntryInput[],
  now: Date = new Date(),
  options?: { includeUndoMeta?: boolean },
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
        const learned = hasReachedLearned(nextState);
        const [eventWrite, , moveWrite] = await db.batch([
          updateEventStatement(db, userId, entry.phraseId, target.id, entry.rating, nextNote, eventSnapshot(events)),
          upsertStateStatement(db, userId, entry.phraseId, nextState, true),
          learned
            ? autoMoveStatement(db, userId, entry.phraseId, target.practiced_at)
            : undoAutoMoveStatement(db, userId, entry.phraseId, target.practiced_at, nowIso),
        ]);
        if (eventWrite.meta.changes !== 1) continue;
        cache.set(entry.phraseId, { active: true, state: nextState, latest: nextEvent, eventCount: nextEvents.length });
        return {
          ok: true as const,
          debounced: true,
          eventId: target.id,
          ...(options?.includeUndoMeta ? {
            previousEvent: { rating: target.rating, errorContext: target.error_context },
            nextEvent: { rating: entry.rating, errorContext: nextNote },
          } : {}),
          practice: presentPracticeSummary(nextState, now),
          ...(learned && moveWrite.meta.changes === 1 ? { movedToLearned: true as const } : {}),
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
      const [eventWrite, , moveWrite] = await db.batch([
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
        ...(hasReachedLearned(nextState) ? [autoMoveStatement(db, userId, entry.phraseId, nowIso)] : []),
      ]);
      if (eventWrite.meta.changes !== 1) continue;
      cache.set(entry.phraseId, { active: true, state: nextState, latest: newEvent, eventCount: eventCount + 1 });
      return {
        ok: true as const,
        debounced: false,
        eventId,
        practice: presentPracticeSummary(nextState, now),
        ...(moveWrite?.meta.changes === 1 ? { movedToLearned: true as const } : {}),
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
    timeZone?: string;
  } = {},
): Promise<{
  evaluatedAt: string;
  candidates: ReviewCandidate[];
  counts: { dueLearning: number; dueLearned: number; newLearning: number; newLearned?: number };
}> {
  const {
    category,
    includeLearned = false,
    includeNew = true,
    now = new Date(),
    timeZone = "UTC",
  } = options;
  const limit = clampLimit(options.limit);
  const nowIso = now.toISOString();
  const dueWindow = localDayBoundsIso(timeZone, now);
  // Never include to_learn or removed (pick) cards in review recommendations.
  const dueStatuses = category === "learning"
    ? ["learning_now"]
    : category === "learned"
      ? ["learnt", "learned"]
      : includeLearned
        ? ["learning_now", "learnt", "learned"]
        : ["learning_now"];
  const newStatuses = category === "learned" ? ["learnt", "learned"] : ["learning_now"];

  // Query 1 drives from phrase_practice_state using idx_phrase_practice_state_user_due.
  const dueQuery = practicedRowsQuery(db, userId, dueStatuses, {
    dueBefore: dueWindow.endIso,
    practicedBefore: dueWindow.startIso,
  });
  // Query 2 fetches only unpracticed cards for the eligible bucket (never unpracticed learned in mixed mode).
  const newCountQuery = unpracticedCountQuery(db, userId, newStatuses);

  const newRowsQuery = unpracticedRowsQuery(db, userId, newStatuses, "oldest", limit);

  const [dueResult, newCountResult, newRowsResult] = includeNew
    ? await db.batch([dueQuery, newCountQuery, newRowsQuery])
    : await db.batch([dueQuery, newCountQuery]);

  const dueLearning: Array<{ candidate: ReviewCandidate; phraseId: string; practice: PracticeSummary; firstLearning: boolean }> = [];
  const dueLearned: Array<{ candidate: ReviewCandidate; phraseId: string; practice: PracticeSummary; firstLearning: boolean }> = [];

  for (const row of dueResult.results as CandidateRow[]) {
    const mappedCategory = vocabularyCategoryFromStatus(row.status);
    if (mappedCategory === "to_learn") continue;
    const state = rowToState(row);
    const summary = presentPracticeSummary(state, now);
    const firstLearning = isFirstLearningState(state);
    if (mappedCategory === "learning") {
      dueLearning.push({
        candidate: projectCandidate(row, "learning", state.last_rating === "again" ? "recent_again" : "due", summary),
        phraseId: row.phrase_id,
        practice: summary,
        firstLearning,
      });
    } else {
      dueLearned.push({
        candidate: projectCandidate(row, "learned", "due_learned", summary),
        phraseId: row.phrase_id,
        practice: summary,
        firstLearning,
      });
    }
  }

  dueLearning.sort(compareDueItems);
  dueLearned.sort(compareDueItems);

  const newTotal = Number((newCountResult.results[0] as { n: number } | undefined)?.n ?? 0);
  const newCandidates: ReviewCandidate[] = includeNew && newRowsResult
    ? (newRowsResult.results as CandidateRow[]).map(row =>
      projectCandidate(row, category === "learned" ? "learned" : "learning", "new", null))
    : [];

  return {
    evaluatedAt: nowIso,
    candidates: [
      ...dueLearning.map(entry => entry.candidate),
      ...dueLearned.map(entry => entry.candidate),
      ...newCandidates,
    ].slice(0, limit),
    counts: {
      dueLearning: dueLearning.length,
      dueLearned: dueLearned.length,
      newLearning: category === "learned" ? 0 : newTotal,
      ...(category === "learned" ? { newLearned: newTotal } : {}),
    },
  };
}

export async function getReviewBoard(
  db: D1Database,
  userId: string,
  now: Date = new Date(),
  timeZone = "UTC",
): Promise<ReviewBoard> {
  const nowIso = now.toISOString();
  const dueWindow = localDayBoundsIso(timeZone, now);
  // Only Learning Now is in review. A Learned card keeps its history and rejoins when moved back.
  const reviewStatuses = ["learning_now"] as const;
  const [practicedResult, unpracticedResult, settingsResult] = await db.batch([
    practicedRowsQuery(db, userId, reviewStatuses),
    unpracticedRowsQuery(db, userId, reviewStatuses, "board"),
    db.prepare("SELECT auto_move_to_learned AS enabled FROM users WHERE id = ?").bind(userId),
  ]);
  const settings = settingsResult.results[0] as { enabled: number } | undefined;

  const nowMs = now.getTime();
  const dueTodayEntries: Array<{ item: ReviewBoardItem; phraseId: string; practice: PracticeSummary; firstLearning: boolean }> = [];
  const problematic: ReviewBoardItem[] = [];
  const upcoming: ReviewBoardItem[] = [];

  for (const row of practicedResult.results as CandidateRow[]) {
    const mappedCategory = vocabularyCategoryFromStatus(row.status);
    if (mappedCategory === "to_learn") continue;
    const state = rowToState(row);
    const practice = presentPracticeSummary(state, now);
    const isProblematic = isProblematicPractice(state);
    const firstLearning = isFirstLearningState(state);
    const lastMs = Date.parse(state.last_practiced_at);
    const isFirstSessionDebounced = firstLearning
      && Number.isFinite(lastMs)
      && (nowMs < lastMs || nowMs - lastMs < PRACTICE_DEBOUNCE_MS);
    const item: ReviewBoardItem = {
      phraseId: row.phrase_id,
      text: row.text,
      sourceType: row.source_type,
      category: mappedCategory,
      translation: row.translation,
      context: row.context,
      problematic: isProblematic,
      nextDays: isFirstSessionDebounced
        ? { again: 1, hard: 1, good: 1, easy: 1 }
        : previewNextReviewDays(state, now),
      practice,
    };
    if (isDueToday(state, dueWindow)) {
      dueTodayEntries.push({ item, phraseId: row.phrase_id, practice, firstLearning });
    } else if (isProblematic) {
      problematic.push(item);
    } else {
      upcoming.push(item);
    }
  }

  const unpracticed = (unpracticedResult.results as CandidateRow[]).flatMap((row): ReviewNewItem[] => {
    const category = vocabularyCategoryFromStatus(row.status);
    if (category === "to_learn") return [];
    return [{
      phraseId: row.phrase_id,
      text: row.text,
      sourceType: row.source_type,
      category,
      translation: row.translation,
      context: row.context,
      problematic: false,
      practice: null,
    }];
  });

  dueTodayEntries.sort(compareDueItems);
  const dueToday = dueTodayEntries.map(entry => entry.item);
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
    autoMoveToLearned: settings?.enabled === 1,
    dueToday,
    problematic,
    upcoming,
    unpracticed,
  };
}

/**
 * Lists practiced cards of one category (learning by default, because learned
 * cards are out of review) by the local day they become due, from `fromDay` to
 * `toDay` inclusive (1 is tomorrow). Cards already due today are only counted,
 * because getReviewCandidates returns them.
 */
export async function getUpcomingReviews(
  db: D1Database,
  userId: string,
  options: {
    fromDay?: number;
    toDay?: number;
    category?: PracticeReviewCategory;
    limit?: number;
    cursor?: UpcomingReviewCursor;
    now?: Date;
    timeZone?: string;
  } = {},
): Promise<{
  evaluatedAt: string;
  timeZone: string;
  dueToday: number;
  days: UpcomingReviewDay[];
  cards: UpcomingReviewCard[];
  nextCursor: UpcomingReviewCursor | null;
  hasMore: boolean;
}> {
  const {
    fromDay = 1,
    toDay = fromDay + DEFAULT_UPCOMING_DAYS - 1,
    category = "learning",
    cursor,
    now = new Date(),
    timeZone = "UTC",
  } = options;
  const limit = clampLimit(options.limit, PRACTICE_READ_LIMIT);
  const today = localDayBoundsIso(timeZone, now);
  const { results } = await practicedRowsQuery(db, userId, REVIEW_STATUSES[category], {
    dueBefore: localDayBoundsIso(timeZone, now, toDay).endIso,
  }).all<CandidateRow>();

  let dueToday = 0;
  const days = new Map<number, UpcomingReviewDay>();
  const upcoming: UpcomingReviewCard[] = [];

  for (const row of results) {
    const mappedCategory = vocabularyCategoryFromStatus(row.status);
    if (mappedCategory === "to_learn") continue;
    const state = rowToState(row);
    if (isDueToday(state, today)) {
      dueToday += 1;
      continue;
    }
    // A card practiced today can fall due before midnight on a 25h day. It is next offered tomorrow.
    const dueAt = state.next_review_at < today.endIso ? today.endIso : state.next_review_at;
    const day = calendarDaysBetween(now.getTime(), Date.parse(dueAt), timeZone);
    if (day < fromDay) continue;
    const date = localDateOf(dueAt, timeZone);
    const summary = days.get(day) ?? { day, date, total: 0, learning: 0, learned: 0 };
    summary.total += 1;
    summary[mappedCategory] += 1;
    days.set(day, summary);
    upcoming.push({
      phraseId: row.phrase_id,
      text: row.text,
      category: mappedCategory,
      translation: row.translation,
      date,
      nextReviewAt: state.next_review_at,
      lastRating: state.last_rating,
    });
  }

  const compareCards = (a: UpcomingReviewCursor, b: UpcomingReviewCursor) =>
    compareBinary(a.nextReviewAt, b.nextReviewAt) || compareBinary(a.phraseId, b.phraseId);
  upcoming.sort(compareCards);
  const remaining = cursor ? upcoming.filter(card => compareCards(card, cursor) > 0) : upcoming;
  const cards = remaining.slice(0, limit);
  const hasMore = remaining.length > cards.length;
  const last = cards.at(-1);

  return {
    evaluatedAt: now.toISOString(),
    timeZone,
    dueToday,
    days: [...days.values()].sort((a, b) => a.day - b.day),
    cards,
    nextCursor: hasMore && last ? { nextReviewAt: last.nextReviewAt, phraseId: last.phraseId } : null,
    hasMore,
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
      // Without its latest practice the card loses the move that practice made, however long its earlier gap was.
      ...undoAutoMoveUnlessLearned(
        db, userId, phraseId, events.at(-1)?.id === eventId ? null : recomputed, events.at(-1), nowIso,
      ),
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
  expected: { rating: PracticeRating; errorContext: string },
  now: Date = new Date(),
  /** The correction being undone also moved the card, so its earlier grade must not keep it in Learned. */
  undoMove = false,
): Promise<
  | { ok: true; restored: true; phraseId: string; eventId: string; practice: PracticeSummary }
  | { ok: false; reason: "not_found" | "conflict" }
> {
  const cleaned = cleanErrorContext(rating, rawErrorContext);
  if (!cleaned.ok) return { ok: false, reason: "conflict" };
  const nowIso = now.toISOString();
  for (let attempt = 0; attempt <= MAX_CONCURRENCY_RETRIES; attempt += 1) {
    const [active, events] = await Promise.all([
      db.prepare(ACTIVE_PHRASE_EXISTS_SQL).bind(userId, phraseId).first(),
      readOrderedEvents(db, userId, phraseId),
    ]);
    if (!active) return { ok: false, reason: "not_found" };
    const latest = events.at(-1);
    if (!latest || latest.id !== eventId) {
      return events.some(event => event.id === eventId)
        ? { ok: false, reason: "conflict" }
        : { ok: false, reason: "not_found" };
    }
    if (latest.rating !== expected.rating || latest.error_context !== expected.errorContext) {
      return { ok: false, reason: "conflict" };
    }

    const updatedEvents = [
      ...events.slice(0, -1),
      { ...latest, rating, error_context: cleaned.value },
    ];
    const recomputed = replayPracticeEvents(updatedEvents, phraseId, nowIso);
    const [updated] = await db.batch([
      updateEventStatement(db, userId, phraseId, eventId, rating, cleaned.value, eventSnapshot(events)),
      upsertStateStatement(db, userId, phraseId, recomputed, true),
      ...undoAutoMoveUnlessLearned(db, userId, phraseId, undoMove ? null : recomputed, latest, nowIso),
    ]);
    if (updated.meta.changes === 1) {
      return {
        ok: true,
        restored: true,
        phraseId,
        eventId,
        practice: presentPracticeSummary(recomputed, now),
      };
    }
  }
  return { ok: false, reason: "conflict" };
}
