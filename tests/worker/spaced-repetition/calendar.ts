import { expect, it } from "vitest";
import { startOfNextLocalDayIso } from "@/lib/vocabulary/page-filters";
import { getReviewBoard, getReviewCandidates, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";

it("includes cards due later the same local day using strict midnight cutoffs and DST-safe timeZone handling", async () => {
  const userId = "tz-user";
  await db.batch([
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'tz@example.org', 'TZ', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')").bind(userId),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('tz-later-today', 'later today', 'later today', 'позже сегодня', 'custom', 'tz-user', 'tzk1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-problem-today', 'problem today', 'problem today', 'проблемное сегодня', 'custom', 'tz-user', 'tzk2', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-midnight', 'next midnight', 'next midnight', 'ровно полночь', 'custom', 'tz-user', 'tzk3', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-early', 'early morning', 'early morning', 'рано утром', 'custom', 'tz-user', 'tzk4', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('tz-user', 'tz-later-today', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-user', 'tz-problem-today', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-user', 'tz-midnight', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('tz-user', 'tz-early', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
  ]);

  // tz-later-today: 1st exposure Dec 19, 2nd review 'good' Dec 20 22:30Z -> due Dec 23 22:30Z (23:30 CET, later today).
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-later-today", rating: "good" }], new Date("2026-12-19T22:30:00.000Z"));
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-later-today", rating: "good" }], new Date("2026-12-20T22:30:00.000Z"));
  // tz-problem-today: again on Dec 22 22:00Z -> due Dec 23 22:00Z (23:00 CET), problematic=true.
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-problem-today", rating: "again", errorContext: "missed" }], new Date("2026-12-22T22:00:00.000Z"));
  // tz-midnight: again on Dec 22 23:00Z -> due Dec 23 23:00Z (exact 00:00 Dec 24 CET).
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-midnight", rating: "again" }], new Date("2026-12-22T23:00:00.000Z"));
  // tz-early: good on Dec 22 23:30Z -> due Dec 23 23:30Z (00:30 Dec 24 CET, still Dec 23 in UTC).
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-early", rating: "good" }], new Date("2026-12-22T23:30:00.000Z"));

  const morning = new Date("2026-12-23T07:00:00.000Z"); // 08:00 CET in Europe/Zagreb
  expect(startOfNextLocalDayIso("Europe/Zagreb", morning)).toBe("2026-12-23T23:00:00.000Z");
  expect(startOfNextLocalDayIso("UTC", morning)).toBe("2026-12-24T00:00:00.000Z");
  // America/Havana springs forward at midnight on 2026-03-08 (00:00 -> 01:00 CDT = 05:00Z).
  expect(startOfNextLocalDayIso("America/Havana", new Date("2026-03-07T15:00:00.000Z"))).toBe("2026-03-08T05:00:00.000Z");

  // In Europe/Zagreb, tz-later-today and tz-problem-today are due today; exact midnight (again -> problematic) & 00:30 tomorrow (good -> upcoming) stay out.
  const zagrebBoard = await getReviewBoard(db, userId, morning, "Europe/Zagreb");
  expect(zagrebBoard.dueToday.map(i => i.phraseId).sort((a, b) => a.localeCompare(b))).toEqual(["tz-later-today", "tz-problem-today"]);
  expect(zagrebBoard.problematic.map(i => i.phraseId)).toEqual(["tz-midnight"]);
  expect(zagrebBoard.upcoming.map(i => i.phraseId)).toEqual(["tz-early"]);

  // In UTC, tz-midnight (23:00Z) and tz-early (23:30Z) are still Dec 23 so all four are due today.
  const utcBoard = await getReviewBoard(db, userId, morning, "UTC");
  expect(utcBoard.dueToday.map(i => i.phraseId).sort((a, b) => a.localeCompare(b))).toEqual([
    "tz-early", "tz-later-today", "tz-midnight", "tz-problem-today",
  ]);

  // Early morning review after late-night 'again' preserves monotonic positive intervals and moves to tomorrow.
  const earlyItem = zagrebBoard.dueToday.find(i => i.phraseId === "tz-problem-today")!;
  expect(earlyItem.problematic).toBe(true);
  expect(earlyItem.nextDays).toBeDefined();
  expect(earlyItem.nextDays!.again).toBeGreaterThanOrEqual(1);
  expect(earlyItem.nextDays!.again).toBeLessThanOrEqual(earlyItem.nextDays!.hard);
  expect(earlyItem.nextDays!.hard).toBeLessThanOrEqual(earlyItem.nextDays!.good);
  expect(earlyItem.nextDays!.good).toBeLessThanOrEqual(earlyItem.nextDays!.easy);
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-problem-today", rating: "again" }], morning);
  const afterMorning = await getReviewBoard(db, userId, morning, "Europe/Zagreb");
  expect(afterMorning.dueToday.map(i => i.phraseId)).toEqual(["tz-later-today"]);
  expect(afterMorning.problematic.map(i => i.phraseId).sort((a, b) => a.localeCompare(b))).toEqual(["tz-midnight", "tz-problem-today"]);

  // Extreme offsets: Pacific/Kiritimati (UTC+14) and Etc/GMT+12 (UTC-12).
  expect(startOfNextLocalDayIso("Pacific/Kiritimati", new Date("2026-12-23T12:00:00.000Z"))).toBe("2026-12-24T10:00:00.000Z");
  expect(startOfNextLocalDayIso("Etc/GMT+12", new Date("2026-12-23T12:00:00.000Z"))).toBe("2026-12-24T12:00:00.000Z");

  // getReviewCandidates matches getReviewBoard for the same timeZone, including exact -1ms cutoff.
  const zagrebCandidates = await getReviewCandidates(db, userId, { includeNew: false, now: morning, timeZone: "Europe/Zagreb" });
  expect(zagrebCandidates.candidates.map(c => c.phraseId)).toEqual(["tz-later-today"]);
  const oneMsBeforeMidnight = new Date("2026-12-23T22:59:59.999Z");
  const rightBeforeCutoff = await getReviewCandidates(db, userId, { includeNew: false, now: oneMsBeforeMidnight, timeZone: "Europe/Zagreb" });
  expect(rightBeforeCutoff.candidates.map(c => c.phraseId)).toEqual(["tz-later-today"]);
  const utcCandidates = await getReviewCandidates(db, userId, { includeNew: false, now: morning, timeZone: "UTC" });
  expect(utcCandidates.candidates.map(c => c.phraseId).sort((a, b) => a.localeCompare(b))).toEqual(["tz-early", "tz-later-today", "tz-midnight"]);

  // Fall-back 25h DST day (America/New_York 2026-11-01): rating 'again' at 00:30 EDT (+24h = 23:30 EST same day)
  // leaves Review today immediately because last_practiced_at is already in the current local day,
  // while a card practiced Oct 31 and due at 23:30 EST Nov 1 remains due today.
  await db.batch([
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('tz-dst-rated', 'dst rated', 'dst rated', 'оценено сегодня', 'custom', 'tz-user', 'tzk5', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'),
      ('tz-dst-due', 'dst due', 'dst due', 'пора вечером', 'custom', 'tz-user', 'tzk6', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('tz-user', 'tz-dst-rated', 'learning_now', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'),
      ('tz-user', 'tz-dst-due', 'learning_now', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`),
  ]);
  const fallBackNow = new Date("2026-11-01T04:30:00.000Z"); // 00:30 EDT Nov 1
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-dst-rated", rating: "again" }], fallBackNow);
  await recordPracticeReviews(db, userId, [{ phraseId: "tz-dst-due", rating: "again" }], new Date("2026-11-01T03:30:00.000Z")); // 23:30 EST/EDT Oct 31 (still Oct 31 local!)
  const fallBackBoard = await getReviewBoard(db, userId, fallBackNow, "America/New_York");
  expect(fallBackBoard.dueToday.map(i => i.phraseId)).toEqual(["tz-dst-due"]);
  expect(fallBackBoard.problematic.map(i => i.phraseId)).toContain("tz-dst-rated");
  const fallBackCandidates = await getReviewCandidates(db, userId, { includeNew: false, now: fallBackNow, timeZone: "America/New_York" });
  expect(fallBackCandidates.candidates.map(c => c.phraseId)).toEqual(["tz-dst-due"]);
});
