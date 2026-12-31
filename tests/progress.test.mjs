import assert from "node:assert/strict";
import test from "node:test";
import { achievement, milestone, stageProgress } from "../lib/progress/milestones.ts";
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

test("repeated instants, offsets and invalid dates keep the first rating for each local return", () => {
  const events = [
    card("a", 26), card("b", 26), card("c", 26),
    { ...card("a", 27), practicedAt: "2026-03-27T99:00:00.000Z" },
    ...["a", "b", "c"].map(phraseId => ({
      phraseId, practicedAt: "2026-03-28T23:45:00-03:00", rating: "hard",
    })),
    card("a", 29, "easy", "03:00"), card("future", 31),
  ];
  const utc = snapshot(events);
  assert.equal(utc.practice, 6);
  assert.deepEqual(utc.ratings, { again: 0, hard: 3, good: 0, easy: 0 });
  assert.deepEqual(utc.week.map(d => d.points), [0, 0, 3, 0, 0, 3, 0]);
  assert.deepEqual(snapshot(events, {}, "Etc/UTC"), utc);
  const west = snapshot(events, {}, "America/New_York");
  assert.deepEqual(west.week.map(d => d.points), [0, 0, 3, 0, 3, 0, 0]);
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

test("all six activities continue beyond their old milestones", () => {
  const p = snapshot([], { saved: 25, learned: 1, messages: 500, chat: { words: 13, withVoice: 2 }, listened: 49, videos: 5 });
  assert.deepEqual(p.badges.map(b => [b.id, b.stars, b.next]), [
    ["saved", 2, 50], ["reviews", 0, 1], ["learned", 1, 10],
    ["listened", 3, 50], ["videos", 2, 10], ["words", 4, 15],
  ]);
  assert.equal(p.xp, 60);
  assert.equal(snapshot([], { saved: 24 }).xp, 5);
});

test("milestones survive a smaller collection and chat volume alone never gives points", () => {
  const p = snapshot([], { awards: { saved: 2, learned: 1, words: 1 }, messages: 200 });
  assert.equal(p.xp, 20);
  assert.deepEqual(p.badges[0], { id: "saved", count: 0, stars: 2, next: 50 });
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

test("every track always has a reachable next star, including at the former cap", () => {
  const starts = {
    saved: [1, 25, 50, 100, 150, 200, 250],
    reviews: [1, 25, 50, 100, 150, 200, 250],
    learned: [1, 10, 25, 50, 75, 100],
    listened: [1, 10, 25, 50, 75, 100],
    videos: [1, 5, 10, 20, 30, 40],
    words: [1, 3, 5, 10, 15, 20],
  };
  for (const [id, targets] of Object.entries(starts)) {
    targets.forEach((value, i) => {
      assert.equal(milestone(id, i + 1), value);
      assert.equal(achievement(id, value - 1).next, value);
      assert.equal(achievement(id, value).stars, i + 1);
      assert.equal(stageProgress(achievement(id, value)), 0);
    });
    const high = achievement(id, 1_000_000_001);
    assert.ok(high.next > high.count && high.next - high.count <= 50);
    assert.equal(milestone(id, high.stars + 1), high.next);
  }
  assert.equal(stageProgress(achievement("saved", 123)), 0.46);
  assert.equal(stageProgress(achievement("saved", 5, 4)), 0);
  assert.equal(snapshot([], { saved: 150, awards: { saved: 4 } }).xp, 25);
});

test("chat milestones continue independently of the 50-message challenge", () => {
  const recent = { words: 1, withVoice: 1 };
  const p = snapshot([], { chat: recent, wordUses: 37 });
  assert.deepEqual(p.chat, recent);
  assert.deepEqual(p.badges.at(-1), { id: "words", count: 37, stars: 9, next: 40 });
  assert.equal(snapshot([], { chat: recent, wordUses: 0 }).badges.at(-1).stars, 0);
  assert.equal(snapshot([], { awards: { words: 4 } }).badges.at(-1).next, 15);
});
