import { expect, it } from "vitest";
import { INVALID_TIME_ZONE_ERROR } from "@/lib/vocabulary/page-filters";
import { getUpcomingReviews, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";
import { callMcp } from "./mcp";

it("forecasts upcoming reviews by local day with counts, paging and strict MCP input", async () => {
  const userId = "up-user";
  const created = "2026-10-01T00:00:00.000Z";
  const cards: Array<[id: string, status: string]> = [
    ["up-due", "learning_now"], ["up-early", "learning_now"], ["up-tomorrow", "learning_now"],
    ["up-day2", "learning_now"], ["up-day7", "learnt"], ["up-day8", "learning_now"],
    ["up-to-learn", "to_learn"], ["up-removed", "pick"], ["up-unpracticed", "learning_now"], ["up-dst", "learning_now"],
  ];
  await db.batch([
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'up@example.org', 'Up', ?, ?)").bind(userId, created, created),
    ...cards.flatMap(([id, status]) => [
      db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'custom', ?, ?, ?, ?)`).bind(id, id, id, `${id} перевод`, userId, `${id}-key`, created, created),
      db.prepare("INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .bind(userId, id, status === "pick" ? "learning_now" : status, created, created),
    ]),
  ]);
  const log = (phraseId: string, rating: "again" | "good" | "easy", at: string) =>
    recordPracticeReviews(db, userId, [{ phraseId, rating }], new Date(at));

  await log("up-due", "good", "2026-12-22T10:00:00.000Z"); // due later today
  await log("up-early", "good", "2026-12-22T23:30:00.000Z"); // due 00:30 Dec 24 CET, still Dec 23 in UTC
  await log("up-tomorrow", "again", "2026-12-23T06:00:00.000Z"); // practiced today, due tomorrow
  for (const id of ["up-day2", "up-day7", "up-day8"]) await log(id, "good", "2026-12-21T06:00:00.000Z");
  await log("up-day2", "good", "2026-12-22T12:00:00.000Z"); // +3d
  await log("up-day7", "easy", "2026-12-22T12:00:00.000Z"); // +8d
  await log("up-day8", "easy", "2026-12-23T06:30:00.000Z"); // +8d
  await log("up-to-learn", "good", "2026-12-23T06:00:00.000Z");
  await log("up-removed", "good", "2026-12-23T06:00:00.000Z");
  await db.prepare("UPDATE phrase_progress SET status = 'pick' WHERE user_id = ? AND phrase_id = 'up-removed'").bind(userId).run();

  const now = new Date("2026-12-23T07:00:00.000Z"); // 08:00 CET
  const zagreb = { now, timeZone: "Europe/Zagreb" };
  const week = await getUpcomingReviews(db, userId, zagreb);
  expect(week).toMatchObject({ evaluatedAt: now.toISOString(), timeZone: "Europe/Zagreb", dueToday: 1, nextCursor: null, hasMore: false });
  expect(week.days).toEqual([
    { day: 1, date: "2026-12-24", total: 2, learning: 2, learned: 0 },
    { day: 2, date: "2026-12-25", total: 1, learning: 1, learned: 0 },
  ]);
  expect(week.cards.map(card => card.phraseId)).toEqual(["up-early", "up-tomorrow", "up-day2"]);
  expect(week.cards[1]).toEqual({
    phraseId: "up-tomorrow", text: "up-tomorrow", category: "learning", translation: "up-tomorrow перевод",
    date: "2026-12-24", nextReviewAt: "2026-12-24T06:00:00.000Z", lastRating: "again",
  });

  // Day boundaries follow timeZone: in UTC, up-early is still due today.
  const utcTomorrow = await getUpcomingReviews(db, userId, { now, fromDay: 1, toDay: 1 });
  expect(utcTomorrow.dueToday).toBe(2);
  expect(utcTomorrow.cards.map(card => card.phraseId)).toEqual(["up-tomorrow"]);

  // A later start skips nearer days and still covers a week by default.
  const later = await getUpcomingReviews(db, userId, { ...zagreb, fromDay: 2 });
  expect(later.days.map(day => day.day)).toEqual([2, 8]);
  // Learned cards are out of review, so they appear only on request.
  const learned = await getUpcomingReviews(db, userId, { ...zagreb, category: "learned" });
  expect(learned.dueToday).toBe(0);
  expect(learned.cards.map(card => card.phraseId)).toEqual(["up-day7"]);

  // Counts cover the whole range on every page.
  const first = await getUpcomingReviews(db, userId, { ...zagreb, toDay: 8, limit: 3 });
  expect(first.hasMore).toBe(true);
  expect(first.nextCursor).toEqual({ nextReviewAt: "2026-12-25T12:00:00.000Z", phraseId: "up-day2" });
  const second = await getUpcomingReviews(db, userId, { ...zagreb, toDay: 8, limit: 3, cursor: first.nextCursor! });
  expect(second.days).toEqual(first.days);
  expect(second.cards.map(card => card.phraseId)).toEqual(["up-day8"]);
  expect(second.nextCursor).toBeNull();

  // On a 25h day, a card practiced at 00:30 falls due at 23:30 the same day. It counts for tomorrow, not today.
  const fallBack = new Date("2026-11-01T04:30:00.000Z");
  await recordPracticeReviews(db, userId, [{ phraseId: "up-dst", rating: "again" }], fallBack);
  const dst = await getUpcomingReviews(db, userId, { now: fallBack, timeZone: "America/New_York", toDay: 1 });
  expect(dst.dueToday).toBe(0);
  expect(dst.cards).toEqual([expect.objectContaining({ phraseId: "up-dst", date: "2026-11-02", nextReviewAt: "2026-11-02T04:30:00.000Z" })]);

  // Another learner sees nothing, and MCP rejects invalid ranges, zones and cursors.
  const stranger = await callMcp("get_upcoming_reviews", { fromDay: 276, toDay: 365 }, "temp-user");
  expect(stranger.structuredContent).toMatchObject({ dueToday: expect.any(Number), hasMore: false });
  expect(JSON.stringify(stranger.structuredContent)).not.toContain("up-");
  const reversed = await callMcp("get_upcoming_reviews", { fromDay: 3, toDay: 2 });
  expect(reversed.isError).toBe(true);
  expect(reversed.content?.[0]?.text).toBe("toDay cannot be earlier than fromDay.");
  const tooLong = await callMcp("get_upcoming_reviews", { toDay: 91 });
  expect(tooLong.isError).toBe(true);
  expect(tooLong.content?.[0]?.text).toBe("Ask for at most 90 days in one call.");
  const badZone = await callMcp("get_upcoming_reviews", { timeZone: "Mars/Olympus" });
  expect(badZone.content?.[0]?.text).toBe(INVALID_TIME_ZONE_ERROR);
  for (const args of [
    { fromDay: 0 }, { toDay: 366 }, { fromDay: 1.5 }, { category: "to_learn" }, { limit: 21 },
    { cursor: { nextReviewAt: "2026-12-25", phraseId: "up-day2" } },
  ]) {
    expect((await callMcp("get_upcoming_reviews", args)).isError).toBe(true);
  }
});
