import { z } from "zod";
import { MAX_TIME_ZONE_LENGTH, parseTimeZone } from "@/lib/vocabulary/page-filters";
import {
  deletePracticeEvent,
  getReviewCandidates,
  getUpcomingReviews,
  isPracticeTimestamp,
  listPracticeHistory,
  PRACTICE_LOG_BATCH_LIMIT,
  PRACTICE_RATINGS,
  PRACTICE_READ_LIMIT,
  recordPracticeReviews,
} from "@/lib/vocabulary/spaced-repetition";
import { defineTool, type ToolContext } from "./define";
import { fail, result } from "./result";

const id = z.string().trim().min(1).max(120);
const timestamp = z.string().max(32).refine(isPracticeTimestamp, "Use a canonical UTC ISO millisecond timestamp.");
const rating = z.enum(PRACTICE_RATINGS);
const limit = z.number().int().min(1).max(PRACTICE_READ_LIMIT).optional();
const MAX_UPCOMING_DAY = 365;
// Counts per day ignore limit, so the range keeps them within the chat's result size.
const MAX_UPCOMING_RANGE = 90;
const upcomingDay = z.number().int().min(1).max(MAX_UPCOMING_DAY).optional();

const logInput = z.strictObject({
  entries: z.array(z.strictObject({
    phraseId: id.describe("Saved phrase ID."),
    rating: rating.describe("FSRS grade: again (missed), hard (effort, form error or light hint), good (normal recall), easy (instant recall)."),
    errorContext: z.string().max(1000).nullish().describe("Note on the mistake or hint (<=200 chars). Only for again or hard; pass null or omit otherwise."),
  })).min(1).max(PRACTICE_LOG_BATCH_LIMIT).describe(`1–${PRACTICE_LOG_BATCH_LIMIT} practice outcomes to record.`),
});

const candidatesInput = z.strictObject({
  limit: limit.describe(`Maximum candidates to return (1–${PRACTICE_READ_LIMIT}).`),
  category: z.enum(["learning", "learned"]).optional().describe("Restrict to 'learning' or 'learned' cards (never 'to_learn'). Learned cards are out of review by default, so pass 'learned' only when the user asks to revisit them; it also includes unpracticed learned cards."),
  includeLearned: z.boolean().optional().describe("Also include due learned cards when category is omitted. Defaults to false (cannot be false when category is 'learned')."),
  includeNew: z.boolean().optional().describe("Include unpracticed learning cards (reason 'new')."),
  timeZone: z.string().max(MAX_TIME_ZONE_LENGTH).trim().min(1).optional().describe("IANA timezone for end-of-day due cutoff (e.g. Europe/Zagreb). Defaults to UTC."),
});

const upcomingInput = z.strictObject({
  fromDay: upcomingDay.describe(`First day to include, counted from today in timeZone: 1 is tomorrow, 2 the day after (1–${MAX_UPCOMING_DAY}, default 1).`),
  toDay: upcomingDay.describe(`Last day to include (1–${MAX_UPCOMING_DAY}, default fromDay + 6), at most ${MAX_UPCOMING_RANGE} days in one call. Set it equal to fromDay for a single day.`),
  category: z.enum(["learning", "learned"]).optional().describe("Cards to forecast (never 'to_learn'). Defaults to 'learning'. Learned cards are out of review, so pass 'learned' only when the user asks about them."),
  timeZone: z.string().max(MAX_TIME_ZONE_LENGTH).trim().min(1).optional().describe("IANA timezone that defines local days (e.g. Europe/Zagreb). Defaults to UTC."),
  limit: limit.describe(`Maximum cards to return (1–${PRACTICE_READ_LIMIT}, default ${PRACTICE_READ_LIMIT}).`),
  cursor: z.strictObject({
    nextReviewAt: timestamp.describe("nextReviewAt of the last card on the previous page."),
    phraseId: id.describe("phraseId of the last card on the previous page."),
  }).optional().describe("Pass nextCursor from the previous page unchanged with the same days, category and timeZone."),
});

const historyInput = z.strictObject({
  phraseId: id.describe("Saved phrase ID whose practice history to list."),
  limit: limit.describe(`Maximum events to return (1–${PRACTICE_READ_LIMIT}).`),
  cursor: z.strictObject({
    phraseId: id.describe("Phrase ID matching the request."),
    practicedAt: timestamp.describe("Canonical UTC ISO millisecond timestamp of the last event."),
    eventId: id.describe("Event ID of the last event."),
  }).optional().describe("Pass nextCursor from the previous page unchanged with the same phraseId."),
});

const deleteEventInput = z.strictObject({
  phraseId: id.describe("Saved phrase ID owning the event."),
  eventId: id.describe("eventId from get_practice_history to delete."),
});

export function practiceMemoryTools({ db, user: { subject } }: Pick<ToolContext, "db" | "user">) {
  return [defineTool({
    name: "log_practice",
    description: "Record 1–20 practice outcomes using FSRS grades: again (missed), hard (recalled with effort, form error or light hint), good (normal recall), easy (instant recall). Grade the first cold recall before hints or explanation, not the final answer after practice. Supply errorContext (<=200 chars) only for again or hard; pass null or omit otherwise. Server assigns timestamps and updates scheduling. Card categories stay unchanged unless the user turned on automatic moves in Review: then a learning card whose next interval reaches 90 days moves to learned (results[i].movedToLearned is true). The first practice always schedules tomorrow (+24h) regardless of grade (placeholder retrievability 0.9), and FSRS-6 (90% target retention) starts on the second session (>=20 min later). Repeated logs for the same phrase within 20 minutes update the latest session event (preserving an existing errorContext on again/hard if omitted). Check results[i].ok (partial or total entry failures do not set isError).",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    inputSchema: logInput,
    run: async ({ entries }) => result(await recordPracticeReviews(db, subject, entries)),
  }), defineTool({
    name: "get_review_candidates",
    description: "Return prioritized words to practice from learning cards (never to_learn; learned cards are out of review unless requested). Treats any card scheduled before the next local day in timeZone (default UTC) as due. Prioritizes due first-practice cards from yesterday first (placeholder retrievability 0.9 until FSRS-6 starts on the second session), then multi-review due learning cards by lowest FSRS recall probability (reason 'recent_again' or 'due'), then due learned cards ('due_learned', only when includeLearned is true), then unpracticed learning cards ('new', unless includeNew is false). Pass category='learning' or 'learned' to restrict to one group; category='learned' also includes unpracticed learned cards (counts.newLearned). counts report pre-limit totals for queried buckets (unqueried buckets report 0). For future days, use get_upcoming_reviews.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: candidatesInput,
    async run(input) {
      if (input.category === "learned" && input.includeLearned === false) {
        return fail("includeLearned cannot be false when category is 'learned'.");
      }
      const timeZone = parseTimeZone(input.timeZone);
      if (!timeZone.ok) {
        return fail(timeZone.error);
      }
      return result(await getReviewCandidates(db, subject, { ...input, timeZone: timeZone.value }));
    },
  }), defineTool({
    name: "get_upcoming_reviews",
    description: "Forecast which practiced learning cards come up for review on future days (default: the next 7 days, starting tomorrow). Learned cards are out of review and appear only with category='learned'. For tomorrow only, set fromDay and toDay to 1. Returns days (card counts per local date for the whole range, omitting dates without reviews) and cards ordered by nextReviewAt; continue with nextCursor as cursor. dueToday counts cards still due today, which carry over to tomorrow if skipped. Never-practiced cards have no review date and are not included. Dates change after each log_practice. This is for planning only: use get_review_candidates to choose what to practice now.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: upcomingInput,
    async run(input) {
      const { fromDay = 1, toDay = fromDay } = input;
      if (toDay < fromDay) {
        return fail("toDay cannot be earlier than fromDay.");
      }
      if (toDay - fromDay >= MAX_UPCOMING_RANGE) {
        return fail(`Ask for at most ${MAX_UPCOMING_RANGE} days in one call.`);
      }
      const timeZone = parseTimeZone(input.timeZone);
      if (!timeZone.ok) {
        return fail(timeZone.error);
      }
      return result(await getUpcomingReviews(db, subject, { ...input, timeZone: timeZone.value }));
    },
  }), defineTool({
    name: "get_practice_history",
    description: "List compact practice history (eventId, rating, errorContext, practicedAt) for one saved phrase, newest first. Set limit to 1–20 and pass nextCursor back as cursor with the same phraseId.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: historyInput,
    async run({ phraseId, limit, cursor }) {
      const page = await listPracticeHistory(db, subject, phraseId, { limit, cursor });
      return page.ok ? result(page) : fail(page.error);
    },
  }), defineTool({
    name: "delete_practice_event",
    description: "Delete one mistaken practice history entry by phraseId and eventId from get_practice_history, then recompute counts, lastErrorContext and FSRS scheduling from the remaining history. Deleting the final event resets practice to null.",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    inputSchema: deleteEventInput,
    async run({ phraseId, eventId }) {
      const deleted = await deletePracticeEvent(db, subject, phraseId, eventId);
      return deleted ? result(deleted) : fail("Practice event not found.");
    },
  })];
}
