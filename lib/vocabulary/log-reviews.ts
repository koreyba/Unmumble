import {
  advancePracticeState, cleanErrorContext, hasReachedLearned, presentPracticeSummary, replayPracticeEvents,
  type PracticeEventRow, type PracticeRating, type PracticeSummary,
} from "./fsrs-engine.ts";
import {
  ACTIVE_PHRASE_EXISTS_SQL, APPEND_GUARD_SQL, eventSnapshot, MAX_CONCURRENCY_RETRIES,
  latestSnapshot, readOrderedEvents, updateEventStatement,
} from "./practice-events.ts";
import { isSamePracticeSession } from "./review-board.ts";
import { autoMoveStatement, undoAutoMoveStatement } from "./review-moves.ts";
import { reviewInputs } from "./review-inputs.ts";
import { upsertStateStatement } from "./practice-state.ts";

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
  const notes = entries.map(entry => cleanErrorContext(entry.rating, entry.errorContext));
  const ids = new Set(entries.filter((_, index) => notes[index].ok).map(entry => entry.phraseId));
  const cache = await reviewInputs(db, userId, [...ids]);
  let recorded = 0;
  let updated = 0;
  let failed = 0;

  async function logOne(entry: PracticeLogEntryInput, errorContext: string, hasExplicitContext: boolean) {
    for (let attempt = 0; attempt <= MAX_CONCURRENCY_RETRIES; attempt += 1) {
      const current = attempt === 0
        ? cache.get(entry.phraseId)
        : (await reviewInputs(db, userId, [entry.phraseId])).get(entry.phraseId);
      if (!current) {
        cache.delete(entry.phraseId);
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
          upsertStateStatement(db, userId, entry.phraseId, nextState),
          learned
            ? autoMoveStatement(db, userId, entry.phraseId, target.practiced_at)
            : undoAutoMoveStatement(db, userId, entry.phraseId, target.practiced_at, nowIso),
        ]);
        if (eventWrite.meta.changes !== 1) continue;
        cache.set(entry.phraseId, { state: nextState, latest: nextEvent, eventCount: nextEvents.length });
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
        upsertStateStatement(db, userId, entry.phraseId, nextState),
        ...(hasReachedLearned(nextState) ? [autoMoveStatement(db, userId, entry.phraseId, nowIso)] : []),
      ]);
      if (eventWrite.meta.changes !== 1) continue;
      cache.set(entry.phraseId, { state: nextState, latest: newEvent, eventCount: eventCount + 1 });
      return {
        ok: true as const,
        debounced: false,
        eventId,
        practice: presentPracticeSummary(nextState, now),
        ...(moveWrite?.meta.changes === 1 ? { movedToLearned: true as const } : {}),
      };
    }
    cache.delete(entry.phraseId);
    return { ok: false as const, error: "Practice card changed while logging. Retry." };
  }

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const cleaned = notes[index];
    if (!cleaned.ok) {
      failed += 1;
      results.push({ index, phraseId: entry.phraseId, ok: false, error: cleaned.error });
      continue;
    }
    const outcome = await logOne(entry, cleaned.value, entry.errorContext != null);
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
