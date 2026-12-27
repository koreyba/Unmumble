import type { BrowserStorage } from "./browser-storage.ts";
import type { WorkspacePhrase } from "./catalog/guest-catalog.ts";
import {
  compareBinary,
  hasReachedLearned,
  isPracticeTimestamp,
  MS_PER_DAY,
  PRACTICE_RATINGS,
  presentPracticeSummary,
  replayPracticeEvents,
  type PracticeEventRow,
  type PracticeRating,
} from "./vocabulary/fsrs-engine.ts";
import { buildReviewBoard, isSamePracticeSession, type ReviewBoard, type ReviewCard } from "./vocabulary/review-board.ts";

/** Kept apart from the guest library, because the trainer rewrites that one without fields it does not know. */
export const GUEST_REVIEW_STORAGE_KEY = "unmumble-guest-review-v1";

const MAX_REVIEWED_PHRASES = 700;

type PracticeEvents = Record<string, PracticeEventRow[]>;
type GuestReviewState = { version: 1; autoMoveToLearned: boolean; events: PracticeEvents };
type GuestReviewPhrase = Pick<
  WorkspacePhrase,
  "id" | "text" | "source_type" | "status" | "translation" | "context" | "updated_at"
>;

/** A status change the guest library has to save. */
export type GuestReviewMove = { phraseId: string; status: "learning_now" | "learnt"; updatedAt: string };
export type GuestReviewReply = { data: unknown; move?: GuestReviewMove };

type ReviewExample = {
  id: string;
  text: string;
  /** Message id: the meaning is shown in the interface language. */
  translation: string;
  context: string;
  history: ReadonlyArray<readonly [daysAgo: number, rating: PracticeRating]>;
};

/** Histories are relative to today, so a first visit always finds words that are due, struggling and upcoming. */
const REVIEW_EXAMPLES: readonly ReviewExample[] = [
  {
    id: "example-run-into",
    text: "run into",
    translation: "repeat.exampleRunInto",
    context: "I ran into an old friend at the airport.",
    history: [[9, "good"], [7, "again"], [5, "again"]],
  },
  {
    id: "example-figure-out",
    text: "figure out",
    translation: "repeat.exampleFigureOut",
    context: "I can't figure out how this works.",
    history: [[6, "good"], [4, "good"]],
  },
  {
    id: "example-put-off",
    text: "put off",
    translation: "repeat.examplePutOff",
    context: "Stop putting off that phone call.",
    history: [[2, "good"]],
  },
  {
    id: "example-get-rid-of",
    text: "get rid of",
    translation: "repeat.exampleGetRidOf",
    context: "We finally got rid of the old couch.",
    history: [[3, "good"], [1, "good"]],
  },
  {
    id: "example-look-forward-to",
    text: "look forward to",
    translation: "repeat.exampleLookForwardTo",
    context: "I'm looking forward to the weekend.",
    history: [[6, "good"], [4, "good"], [1, "good"]],
  },
];

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function isRating(value: unknown): value is PracticeRating {
  return typeof value === "string" && (PRACTICE_RATINGS as readonly string[]).includes(value);
}

function normalizeEvents(value: unknown): PracticeEventRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate): PracticeEventRow[] => {
    const event = object(candidate);
    if (typeof event.id !== "string" || !event.id || !isRating(event.rating) || !isPracticeTimestamp(event.practiced_at)) {
      return [];
    }
    return [{
      id: event.id,
      rating: event.rating,
      error_context: typeof event.error_context === "string" ? event.error_context : "",
      practiced_at: event.practiced_at,
    }];
  }).sort((a, b) => compareBinary(a.practiced_at, b.practiced_at) || compareBinary(a.id, b.id));
}

export function normalizeGuestReview(value: unknown): GuestReviewState {
  const input = object(value);
  const { autoMoveToLearned = true } = input;
  const events = Object.entries(object(input.events))
    .slice(0, MAX_REVIEWED_PHRASES)
    .map(([phraseId, list]) => [phraseId, normalizeEvents(list)] as const)
    .filter(([, list]) => list.length > 0);
  return { version: 1, autoMoveToLearned: autoMoveToLearned === true, events: Object.fromEntries(events) };
}

function exampleEvents(now: Date): PracticeEvents {
  return Object.fromEntries(REVIEW_EXAMPLES.map(({ id, history }) => [
    id,
    history.map(([daysAgo, rating]) => ({
      id: `${id}-${daysAgo}`,
      rating,
      error_context: "",
      practiced_at: new Date(now.getTime() - daysAgo * MS_PER_DAY).toISOString(),
    })),
  ]));
}

function eventId() {
  return `practice-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`;
}

/**
 * Runs Review for a guest inside the browser. It answers the same requests as
 * the practice-memory API, with the same scheduler, so the Review tab has one
 * code path. Until the guest reviews a word of their own, it adds sample cards.
 * Grades given to those stay in memory and start over on the next visit.
 */
export function createGuestReview(storage: BrowserStorage | null, createdAt = new Date(), includeExamples = true) {
  let saved = normalizeGuestReview(null);

  // Another tab may have saved since the last call, so storage wins over memory.
  function read(): GuestReviewState {
    try {
      const raw = storage?.getItem(GUEST_REVIEW_STORAGE_KEY);
      if (raw) saved = normalizeGuestReview(JSON.parse(raw));
    } catch {
      // Unreadable or blocked storage: keep what this tab already knows.
    }
    return saved;
  }

  function write(next: GuestReviewState) {
    saved = next;
    try {
      storage?.setItem(GUEST_REVIEW_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Review still works until the tab closes.
    }
  }

  let examples: PracticeEvents = !includeExamples || Object.keys(read().events).length ? {} : exampleEvents(createdAt);

  function eventsOf(phraseId: string): PracticeEventRow[] {
    return examples[phraseId] ?? read().events[phraseId] ?? [];
  }

  function saveEvents(phraseId: string, events: PracticeEventRow[]) {
    if (Object.hasOwn(examples, phraseId)) {
      examples = { ...examples, [phraseId]: events };
      return;
    }
    const state = read();
    const next = { ...state.events, [phraseId]: events };
    if (!events.length) delete next[phraseId];
    write({ ...state, events: next });
  }

  function board(phrases: readonly GuestReviewPhrase[], timeZone = "UTC", now = new Date()): ReviewBoard {
    const { autoMoveToLearned } = read();
    const nowIso = now.toISOString();
    const activeExamples = REVIEW_EXAMPLES.filter(({ id }) => examples[id]?.length);
    const own = phrases
      .filter((phrase) => phrase.status === "learning_now")
      .sort((a, b) => compareBinary(b.updated_at, a.updated_at) || compareBinary(a.id, b.id))
      .map((phrase): ReviewCard => ({
        phraseId: phrase.id,
        text: phrase.text,
        sourceType: phrase.source_type,
        status: "learning_now",
        translation: phrase.translation,
        context: phrase.context,
      }));
    const cards = [
      ...activeExamples.map(({ id, text, translation, context }): ReviewCard => ({
        phraseId: id, text, sourceType: "custom", status: "learning_now", translation, context,
      })),
      ...own,
    ];
    return {
      ...buildReviewBoard({
        practiced: cards.flatMap((card) => {
          const events = eventsOf(card.phraseId);
          return events.length ? [{ card, state: replayPracticeEvents(events, card.phraseId, nowIso) }] : [];
        }),
        unpracticed: own.filter((card) => !eventsOf(card.phraseId).length),
        autoMoveToLearned,
        now,
        timeZone,
      }),
      ...(activeExamples.length ? { exampleIds: activeExamples.map(({ id }) => id) } : {}),
    };
  }

  function rate(phraseId: string, rating: PracticeRating, phrases: readonly GuestReviewPhrase[], now: Date) {
    const phrase = phrases.find((item) => item.id === phraseId && item.status === "learning_now");
    if (!phrase && !examples[phraseId]?.length) return null;
    const events = eventsOf(phraseId);
    const latest = events.at(-1);
    const nowIso = now.toISOString();
    // A second grade within the same session corrects the first one instead of adding another practice.
    const corrected = latest && isSamePracticeSession(latest.practiced_at, now) ? latest : null;
    const event: PracticeEventRow = corrected
      ? { ...corrected, rating, error_context: rating === "again" || rating === "hard" ? corrected.error_context : "" }
      : { id: eventId(), rating, error_context: "", practiced_at: nowIso };
    const nextEvents = [...(corrected ? events.slice(0, -1) : events), event];
    const state = replayPracticeEvents(nextEvents, phraseId, nowIso);
    saveEvents(phraseId, nextEvents);
    const movedToLearned = Boolean(phrase) && read().autoMoveToLearned && hasReachedLearned(state);
    return {
      result: {
        eventId: event.id,
        debounced: corrected !== null,
        ...(corrected ? {
          previousEvent: { rating: corrected.rating, errorContext: corrected.error_context },
          nextEvent: { rating: event.rating, errorContext: event.error_context },
        } : {}),
        practice: presentPracticeSummary(state, now),
        ...(movedToLearned ? { movedToLearned: true } : {}),
      },
      // Stamped with the practice time, so an undo can tell this move from a manual one.
      move: movedToLearned ? { phraseId, status: "learnt" as const, updatedAt: event.practiced_at } : undefined,
    };
  }

  /** Deletes a grade, or gives the latest one its earlier value back. */
  function changeHistory(
    method: string,
    body: Record<string, unknown>,
    phrases: readonly GuestReviewPhrase[],
    now: Date,
  ): { move?: GuestReviewMove } | null {
    const phraseId = String(body.phraseId ?? "");
    const events = eventsOf(phraseId);
    const latest = events.at(-1);
    const target = events.find((event) => event.id === body.eventId);
    if (!latest || !target) return null;
    if (method === "DELETE") {
      saveEvents(phraseId, events.filter((event) => event !== target));
    } else {
      if (target !== latest || !isRating(body.rating) || object(body.expected).rating !== latest.rating) return null;
      const errorContext = typeof body.errorContext === "string" ? body.errorContext : "";
      saveEvents(phraseId, [...events.slice(0, -1), { ...latest, rating: body.rating, error_context: errorContext }]);
    }
    const phrase = phrases.find((item) => item.id === phraseId);
    const undoesMove = phrase?.status === "learnt"
      && phrase.updated_at === latest.practiced_at
      && (method === "DELETE" ? target === latest : body.undoMove === true);
    return undoesMove ? { move: { phraseId, status: "learning_now", updatedAt: now.toISOString() } } : {};
  }

  /** Answers a Review request, or returns null when it cannot be carried out. */
  function handle(
    url: string,
    init: RequestInit | undefined,
    phrases: readonly GuestReviewPhrase[],
    now = new Date(),
  ): GuestReviewReply | null {
    const { pathname, searchParams } = new URL(url, "https://guest.invalid");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? object(JSON.parse(init.body)) : {};
    const timeZone = typeof body.timeZone === "string" ? body.timeZone : undefined;
    const boardAfter = (move?: GuestReviewMove) => board(
      move
        ? phrases.map((phrase) => phrase.id === move.phraseId
          ? { ...phrase, status: move.status, updated_at: move.updatedAt }
          : phrase)
        : phrases,
      timeZone,
      now,
    );

    switch (`${method} ${pathname}`) {
      case "POST /api/practice-memory": {
        const rated = isRating(body.rating) ? rate(String(body.phraseId ?? ""), body.rating, phrases, now) : null;
        return rated && { data: { result: rated.result, board: boardAfter(rated.move) }, move: rated.move };
      }
      case "GET /api/practice-memory/history": {
        const events = eventsOf(searchParams.get("phraseId") ?? "");
        const limit = Number(searchParams.get("limit")) || events.length;
        return {
          data: {
            entries: [...events].reverse().slice(0, limit).map((event) => ({
              eventId: event.id,
              rating: event.rating,
              errorContext: event.error_context,
              practicedAt: event.practiced_at,
            })),
          },
        };
      }
      case "DELETE /api/practice-memory/history":
      case "PATCH /api/practice-memory/history": {
        const changed = changeHistory(method, body, phrases, now);
        return changed && { data: { board: boardAfter(changed.move) }, move: changed.move };
      }
      case "PUT /api/practice-memory/settings": {
        const autoMoveToLearned = body.autoMoveToLearned === true;
        write({ ...read(), autoMoveToLearned });
        return { data: { autoMoveToLearned } };
      }
      case "PATCH /api/phrases": {
        if (body.status !== "learning_now" && body.status !== "learnt") return null;
        const updatedAt = now.toISOString();
        return {
          data: { updated_at: updatedAt },
          move: { phraseId: String(body.id ?? ""), status: body.status, updatedAt },
        };
      }
      default:
        return null;
    }
  }

  return { board, handle };
}

export type GuestReview = ReturnType<typeof createGuestReview>;
