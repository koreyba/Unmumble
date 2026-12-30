import assert from "node:assert/strict";
import test from "node:test";
import { markProgressViewed } from "../lib/progress/feedback.ts";
import { buildProgress, DEFAULT_GOAL } from "../lib/progress/model.ts";

const now = new Date("2026-03-30T16:00:00.000Z");
const dateOf = day => "2026-03-" + String(day).padStart(2, "0");
const card = (phraseId, day, rating = "good", time = "10:00") => ({
  phraseId, rating, practicedAt: dateOf(day) + "T" + time + ":00.000Z",
});
const empty = { waiting: 0, ready: 0, saved: 0, learned: 0, listened: 0, messages: 0, videos: 0 };
const snapshot = (events, activity = {}, zone = "UTC") =>
  buildProgress(events, now, zone, DEFAULT_GOAL, { ...empty, ...activity });

test("empty account has no false recall, streak or achievements", () => {
  const p = snapshot([]);
  assert.equal(p.recall, null);
  assert.equal(p.xp, 0);
  assert.equal(p.streak, 0);
  assert.deepEqual(p.week.map(day => day.date), [24, 25, 26, 27, 28, 29, 30].map(dateOf));
  assert.ok(p.badges.every(b => b.stars === 0 && b.next === 1));
});

test("one point per local day and card, even for a miss, with honest recall on returns only", () => {
  const intro = ["a", "b", "c", "d"].map(id => card(id, 17));
  const attempts = [
    card("a", 24, "again"), card("a", 24, "easy", "11:00"),
    card("b", 25, "hard"), card("c", 26), card("d", 30, "easy"),
    card("new", 30), card("future", 31),
  ];
  const p = snapshot([...intro, ...attempts]);
  assert.equal(p.recall, 75);
  assert.deepEqual(p.ratings, { again: 1, hard: 1, good: 1, easy: 1 });
  assert.equal(p.previous, 4);
  assert.deepEqual(p.week.map(day => day.points), [1, 1, 1, 0, 0, 0, 2]);
  assert.equal(p.practice, 9);
  assert.equal(p.xp, 14);
  assert.equal(p.badges.find(b => b.id === "reviews").count, 4);
  assert.equal(snapshot([...intro, attempts[0]]).recall, 0);
  assert.equal(snapshot(intro).recall, null);
});

test("local day boundaries survive the spring DST transition and keep the comparison window disjoint", () => {
  const p = snapshot([
    card("a", 16), card("a", 23, "again", "23:01"), card("a", 24),
    card("a", 28, "good", "23:30"), card("a", 29, "hard", "22:01"),
  ], {}, "Europe/Zagreb");
  assert.equal(p.previous, 0);
  assert.deepEqual(p.week.map(day => day.points), [1, 0, 0, 0, 0, 1, 1]);
  assert.equal(p.recall, 67);
});

test("listening, chat and Review share a streak but only reviewed cards advance the daily goal", () => {
  const days = Array.from({ length: 14 }, (_, i) => dateOf(17 + i));
  const streak = additionalPracticeDays => snapshot([], { additionalPracticeDays });
  const p = snapshot([card("p", 24, "again"), card("q", 24)], {
    additionalPracticeDays: [...days.filter(d => d !== dateOf(24)), dateOf(30)],
  });
  assert.deepEqual([p.streak, p.best, p.weeks, p.xp, p.practicedToday], [14, 14, 2, 22, true]);
  assert.equal(p.week[6].points, 0);
  assert.equal(p.recall, null);
  const yesterday = streak(days.slice(0, -1));
  assert.deepEqual([yesterday.streak, yesterday.weeks, yesterday.practicedToday], [13, 1, false]);
  const gap = streak([...days.slice(0, -2), dateOf(30)]);
  assert.deepEqual([gap.streak, gap.best, gap.xp], [1, 12, 10]);
  assert.equal(streak(days.slice(0, -2)).streak, 0);
  assert.equal(snapshot([card("p", 30)], { additionalPracticeDays: [dateOf(30)] }).streak, 1);
});

test("a listening day lights the flame once without moving the card ring", () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const show = events => markProgressViewed("A", snapshot(events, { additionalPracticeDays: [dateOf(30)] }), storage);
  assert.equal(markProgressViewed("A", snapshot([]), storage).newDay, false);
  assert.deepEqual(show([]), { from: undefined, newDay: true });
  assert.deepEqual(show([]), { from: undefined, newDay: false });
  assert.deepEqual(show([card("q", 30)]), { from: 0, newDay: false });
});

test("all six activities earn capped stars, the next milestone advances and removals recompute", () => {
  const p = snapshot([], { saved: 25, learned: 1, messages: 500, chat: { words: 13, withVoice: 2 }, listened: 49, videos: 5 });
  assert.deepEqual(p.badges.map(b => [b.id, b.stars, b.next]), [
    ["saved", 2, 100], ["reviews", 0, 1], ["learned", 1, 10],
    ["listened", 2, 50], ["videos", 2, 20], ["words", 3, null],
  ]);
  assert.equal(p.xp, 50);
  assert.equal(snapshot([], { saved: 24 }).xp, 5);
});

test("milestones survive a smaller collection and chat volume alone never gives points", () => {
  const p = snapshot([], { awards: { saved: 2, learned: 1, words: 1 }, messages: 200 });
  assert.equal(p.xp, 20);
  assert.deepEqual(p.badges[0], { id: "saved", count: 0, stars: 2, next: 100 });
  assert.equal(snapshot([], { messages: 200 }).xp, 0);
});

test("the ring resumes from the last displayed total per account and local date", () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const entry = snapshot([card("p", 30)]);
  assert.deepEqual(markProgressViewed("A", entry, storage), { from: 0, newDay: true });
  assert.deepEqual(markProgressViewed("A", entry, storage), { from: undefined, newDay: false });
  assert.deepEqual(markProgressViewed("B", entry, storage), { from: 0, newDay: true });
  const grown = snapshot([card("p", 30), card("q", 30)]);
  assert.equal(markProgressViewed("A", grown, storage).from, 1);
  assert.equal(markProgressViewed("A", entry, storage).from, undefined);
  const next = buildProgress([card("r", 31)], new Date("2026-03-31T12:00Z"), "UTC", 5);
  assert.equal(markProgressViewed("B", next, storage).from, 0);
});
