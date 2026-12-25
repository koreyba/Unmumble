import { z } from "zod";
import { MAX_TIME_ZONE_LENGTH, parseTimeZone } from "@/lib/vocabulary/page-filters";
import {
  deletePracticeEvent,
  getReviewCandidates,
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

const logInput = z.strictObject({
  entries: z.array(z.strictObject({
    phraseId: id.describe("Saved phrase ID."),
    rating: rating.describe("FSRS grade: again (missed), hard (effort, form error or light hint), good (normal recall), easy (instant recall)."),
    errorContext: z.string().max(1000).nullish().describe("Note on the mistake or hint (<=200 chars). Only for again or hard; pass null or omit otherwise."),
  })).min(1).max(PRACTICE_LOG_BATCH_LIMIT).describe(`1–${PRACTICE_LOG_BATCH_LIMIT} practice outcomes to record.`),
});

const candidatesInput = z.strictObject({
  limit: limit.describe(`Maximum candidates to return (1–${PRACTICE_READ_LIMIT}).`),
  category: z.enum(["learning", "learned"]).optional().describe("Restrict to 'learning' or 'learned' cards (never 'to_learn'). Passing 'learned' also includes unpracticed learned cards."),
  includeLearned: z.boolean().optional().describe("Include due learned cards when category is omitted (cannot be false when category is 'learned')."),
  includeNew: z.boolean().optional().describe("Include unpracticed learning cards (reason 'new')."),
  timeZone: z.string().max(MAX_TIME_ZONE_LENGTH).trim().min(1).optional().describe("IANA timezone for end-of-day due cutoff (e.g. Europe/Zagreb). Defaults to UTC."),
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
    description: "Record 1–20 practice outcomes using FSRS grades: again (missed), hard (recalled with effort, form error or light hint), good (normal recall), easy (instant recall). Grade the first cold recall before hints or explanation, not the final answer after practice. Supply errorContext (<=200 chars) only for again or hard; pass null or omit otherwise. Server assigns timestamps and updates scheduling without changing card categories: the first practice always schedules tomorrow (+24h) regardless of grade (placeholder retrievability 0.9), and FSRS-6 (90% target retention) starts on the second session (>=20 min later). Repeated logs for the same phrase within 20 minutes update the latest session event (preserving an existing errorContext on again/hard if omitted). Check results[i].ok (partial or total entry failures do not set isError).",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    inputSchema: logInput,
    // Asking after every answer would interrupt a review. A wrong entry can be replaced or deleted later.
    confirmInChat: false,
    run: async ({ entries }) => result(await recordPracticeReviews(db, subject, entries)),
  }), defineTool({
    name: "get_review_candidates",
    description: "Return prioritized words to practice from learning and learned cards only (never to_learn). Treats any card scheduled before the next local day in timeZone (default UTC) as due. Prioritizes due first-practice cards from yesterday first (placeholder retrievability 0.9 until FSRS-6 starts on the second session), then multi-review due learning cards by lowest FSRS recall probability (reason 'recent_again' or 'due'), then due learned cards ('due_learned', unless includeLearned is false), then unpracticed learning cards ('new', unless includeNew is false). Pass category='learning' or 'learned' to restrict to one group; category='learned' also includes unpracticed learned cards (counts.newLearned). counts report pre-limit totals for queried buckets (unqueried buckets report 0).",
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
