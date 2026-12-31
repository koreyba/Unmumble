import {
  advancePracticeState,
  clampLimit,
  cleanErrorContext,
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
  type PracticeStateRow,
  type PracticeSummary,
} from "./fsrs-engine.ts";
import { isSamePracticeSession } from "./review-board.ts";

export { getReviewCandidates } from "./review-candidates.ts";
export { getReviewBoard } from "./review-queue.ts";
export { getUpcomingReviews, type UpcomingReviewCursor } from "./upcoming-reviews.ts";
export type { ReviewBoard, ReviewBoardItem, ReviewNewItem } from "./review-board.ts";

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

const MAX_CONCURRENCY_RETRIES = 2;
const ACTIVE_STATUS_SQL = "'to_learn', 'learning_now', 'learnt', 'learned'";

export type PracticeHistoryEntry = {
  eventId: string;
  rating: PracticeRating;
  errorContext: string;
  practicedAt: string;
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
      if (latest && isSamePracticeSession(latest.practiced_at, now)) {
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
