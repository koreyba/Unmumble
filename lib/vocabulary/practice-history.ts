import {
  cleanErrorContext, clampLimit, isPracticeTimestamp, presentPracticeSummary, replayPracticeEvents,
  type PracticeEventRow, type PracticeRating, type PracticeSummary,
} from "./fsrs-engine.ts";
import {
  ACTIVE_PHRASE_EXISTS_SQL, EVENT_SNAPSHOT_SQL, eventSnapshot, MAX_CONCURRENCY_RETRIES,
  readOrderedEvents, updateEventStatement,
} from "./practice-events.ts";
import { undoAutoMoveUnlessLearned } from "./review-moves.ts";
import { upsertStateStatement } from "./practice-state.ts";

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
