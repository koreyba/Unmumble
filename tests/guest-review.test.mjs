import assert from "node:assert/strict";
import test from "node:test";
import { guestExamples } from "../lib/review-examples.ts";
import { createGuestReview, GUEST_REVIEW_STORAGE_KEY, normalizeGuestReview } from "../lib/guest-review.ts";

const DAY = 86_400_000;
const start = new Date("2026-12-22T12:00:00.000Z");
const after = (days) => new Date(start.getTime() + days * DAY);

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

function phrase(id, overrides = {}) {
  return {
    id,
    text: id,
    source_type: "custom",
    status: "learning_now",
    translation: "",
    context: "",
    updated_at: "2026-12-20T12:00:00.000Z",
    ...overrides,
  };
}

const post = (body) => ({ method: "POST", body: JSON.stringify(body) });
const rate = (review, phrases, phraseId, rating, now) =>
  review.handle("/api/practice-memory", post({ phraseId, rating, timeZone: "UTC" }), phrases, now);
const ids = (items) => items.map((item) => item.phraseId);

test("a first visit shows sample cards that are due, struggling and upcoming", () => {
  // Late and early hours, and a day that lasts 25 hours, must not empty Review today.
  for (const [iso, timeZone] of [
    ["2026-12-22T00:05:00.000Z", "UTC"],
    ["2026-12-22T23:55:00.000Z", "UTC"],
    ["2026-10-25T22:30:00.000Z", "Europe/Zagreb"],
  ]) {
    const now = new Date(iso);
    const board = createGuestReview(memoryStorage(), now).board([], timeZone, now);
    assert.deepEqual(ids(board.dueToday).sort(), ["example-figure-out", "example-put-off", "example-run-into"], iso);
    assert.deepEqual(ids(board.upcoming), ["example-get-rid-of", "example-look-forward-to"], iso);
    assert.equal(board.dueToday.find((item) => item.phraseId === "example-run-into").problematic, true);
    assert.equal(board.exampleIds.length, 5);
  }
});

test("German previews reuse the review schedule without English or account cards", () => {
  const board = createGuestReview(null, start, { sampleCards: guestExamples.de }).board([], "UTC", start);
  assert.deepEqual(board.dueToday.map(item => item.text), ["Ich weiß nicht", "Guten Morgen", "Vielen Dank"]);
  assert.deepEqual(board.upcoming.map(item => item.text), ["Kein Problem", "Bis später"]);
  assert.deepEqual(board.dueToday.filter(item => item.problematic).map(item => item.text), ["Guten Morgen"]);
  assert.equal(new Set(board.exampleIds).size, 5);
  for (const card of [...board.dueToday, ...board.upcoming]) {
    assert.match(card.phraseId, /^example-de-/);
    assert.ok(card.context.includes(card.text));
    assert.ok(board.exampleIds.includes(card.phraseId));
  }
});

test("grading a sample card reschedules it but is never saved", () => {
  const storage = memoryStorage();
  const review = createGuestReview(storage, start);
  const reply = rate(review, [], "example-run-into", "good", start);
  assert.equal(reply.move, undefined);
  assert.ok(!ids(reply.data.board.dueToday).includes("example-run-into"));
  assert.equal(storage.getItem(GUEST_REVIEW_STORAGE_KEY), null);
  assert.ok(ids(createGuestReview(storage, start).board([], "UTC", start).dueToday).includes("example-run-into"));
});

test("a guest's own word goes from Not in review yet to tomorrow, survives a reload, and replaces the samples", () => {
  const storage = memoryStorage();
  const phrases = [
    phrase("older"),
    phrase("newer", { updated_at: "2026-12-21T12:00:00.000Z" }),
    phrase("later", { status: "to_learn" }),
    phrase("known", { status: "learnt" }),
  ];
  const review = createGuestReview(storage, start);
  assert.deepEqual(ids(review.board(phrases, "UTC", start).unpracticed), ["newer", "older"]);

  const { data } = rate(review, phrases, "newer", "good", start);
  assert.equal(data.result.practice.nextReviewAt, after(1).toISOString());
  assert.deepEqual(ids(data.board.unpracticed), ["older"]);
  assert.ok(data.board.exampleIds, "the samples stay until the next visit");

  const reopened = createGuestReview(storage, after(1)).board(phrases, "UTC", after(1));
  assert.equal(reopened.exampleIds, undefined);
  assert.deepEqual(ids(reopened.dueToday), ["newer"]);
  assert.deepEqual(reopened.upcoming, []);
});

test("a second grade in one session corrects the first, and undo restores it", () => {
  const phrases = [phrase("p")];
  const review = createGuestReview(memoryStorage(), start);
  const first = rate(review, phrases, "p", "good", start).data.result;
  const soon = new Date(start.getTime() + 60_000);
  const second = rate(review, phrases, "p", "again", soon).data.result;
  assert.equal(second.debounced, true);
  assert.equal(second.eventId, first.eventId);
  assert.equal(second.practice.practiceCount, 1);

  const undo = {
    method: "PATCH",
    body: JSON.stringify({ phraseId: "p", eventId: second.eventId, ...second.previousEvent, expected: second.nextEvent }),
  };
  assert.ok(review.handle("/api/practice-memory/history", undo, phrases, soon));
  const history = review.handle("/api/practice-memory/history?phraseId=p&limit=20", undefined, phrases, soon);
  assert.deepEqual(history.data.entries.map((entry) => entry.rating), ["good"]);
});

test("deleting the only grade takes the word out of review", () => {
  const phrases = [phrase("p")];
  const review = createGuestReview(memoryStorage(), start);
  const { eventId } = rate(review, phrases, "p", "good", start).data.result;
  const request = { method: "DELETE", body: JSON.stringify({ phraseId: "p", eventId }) };
  const reply = review.handle("/api/practice-memory/history", request, phrases, start);
  assert.deepEqual(ids(reply.data.board.unpracticed), ["p"]);
  assert.equal(review.handle("/api/practice-memory/history", request, phrases, start), null);
});

test("guests can turn off automatic moves and keep that choice after a reload", () => {
  const storage = memoryStorage();
  const review = createGuestReview(storage, start);
  review.handle("/api/practice-memory/settings", { method: "PUT", body: JSON.stringify({ autoMoveToLearned: false }) }, []);
  assert.equal(createGuestReview(storage, start).board([], "UTC", start).autoMoveToLearned, false);
});

test("automatic move to Learned is on by default for a guest and can be undone", () => {
  let phrases = [phrase("p")];
  const review = createGuestReview(memoryStorage(), start);
  assert.equal(review.board(phrases, "UTC", start).autoMoveToLearned, true);
  let now = start;
  let reply = rate(review, phrases, "p", "easy", now);
  for (let round = 0; round < 6 && !reply.move; round += 1) {
    now = new Date(reply.data.result.practice.nextReviewAt);
    reply = rate(review, phrases, "p", "easy", now);
  }
  assert.deepEqual(reply.move, { phraseId: "p", status: "learnt", updatedAt: now.toISOString() });
  assert.equal(reply.data.result.movedToLearned, true);
  assert.ok(!ids(reply.data.board.upcoming).includes("p"));

  phrases = [phrase("p", { status: "learnt", updated_at: reply.move.updatedAt })];
  const undo = { method: "DELETE", body: JSON.stringify({ phraseId: "p", eventId: reply.data.result.eventId }) };
  const undone = review.handle("/api/practice-memory/history", undo, phrases, now);
  assert.equal(undone.move.status, "learning_now");
  assert.ok(ids(undone.data.board.dueToday).includes("p"));
});

test("unknown phrases are refused, and damaged or blocked storage does not break Review", () => {
  assert.equal(rate(createGuestReview(memoryStorage(), start), [], "missing", "good", start), null);
  assert.deepEqual(
    normalizeGuestReview({ autoMoveToLearned: "yes", events: { a: [{ id: "1", rating: "great" }], b: "x" } }),
    { version: 1, autoMoveToLearned: false, events: {} },
  );
  const damaged = createGuestReview(memoryStorage({ [GUEST_REVIEW_STORAGE_KEY]: "{" }), start);
  assert.equal(damaged.board([], "UTC", start).dueToday.length, 3);

  const fail = () => { throw new Error("blocked"); };
  const blocked = createGuestReview({ getItem: fail, setItem: fail, removeItem: fail }, start);
  const phrases = [phrase("p")];
  assert.ok(rate(blocked, phrases, "p", "good", start));
  assert.ok(!ids(blocked.board(phrases, "UTC", start).unpracticed).includes("p"));
});
