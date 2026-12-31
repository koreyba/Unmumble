import assert from "node:assert/strict";
import test from "node:test";
import {
  PRACTICE_TIME_BUCKETS,
  groupPracticePhrasesByTime,
  planPracticeTimeReorder,
  practiceTimeBucket,
  practiceTimeBucketBounds,
  timestampForPracticeTimeBucket,
} from "../lib/practice-time-groups.ts";

function localIso(year, month, day, hour = 12, minute = 0) {
  return new Date(year, month - 1, day, hour, minute, 0, 0).toISOString();
}

function applyAndSort(items, updates, sort) {
  const byId = new Map(updates.map((u) => [u.id, u.updated_at]));
  const next = items.map((item) => byId.has(item.id) ? { ...item, updated_at: byId.get(item.id) } : item);
  return next.sort((a, b) => {
    const at = Date.parse(a.updated_at || a.created_at || "") || 0;
    const bt = Date.parse(b.updated_at || b.created_at || "") || 0;
    return (sort === "added_desc" ? bt - at : at - bt) || a.id.localeCompare(b.id);
  });
}

test("practiceTimeBucket classifies local calendar boundaries into four buckets", () => {
  const now = new Date(2026, 11, 17, 14, 30, 0, 0); // Dec 17, 2026 14:30 local
  assert.equal(practiceTimeBucket(localIso(2026, 12, 17, 0, 1), now), "today");
  assert.equal(practiceTimeBucket(localIso(2026, 12, 16, 23, 59), now), "last_7_days");
  assert.equal(practiceTimeBucket(localIso(2026, 12, 10, 0, 0), now), "last_7_days");
  assert.equal(practiceTimeBucket(localIso(2026, 12, 9, 23, 59), now), "last_30_days");
  assert.equal(practiceTimeBucket(localIso(2026, 11, 17, 0, 0), now), "last_30_days");
  assert.equal(practiceTimeBucket(localIso(2026, 11, 16, 23, 59), now), "earlier");
  assert.equal(practiceTimeBucket({ updated_at: "", created_at: "" }, now), "earlier");
});

test("groupPracticePhrasesByTime respects silence threshold and sort order", () => {
  const now = new Date(2026, 11, 17, 14, 30, 0, 0);
  const singleBucket = [
    { id: "a", updated_at: localIso(2026, 12, 17, 10, 0) },
    { id: "b", updated_at: localIso(2026, 12, 17, 9, 0) },
  ];
  assert.equal(groupPracticePhrasesByTime(singleBucket, "added_desc", now).grouped, false);

  const mixed = [
    { id: "today", updated_at: localIso(2026, 12, 17, 10, 0) },
    { id: "week", updated_at: localIso(2026, 12, 14, 10, 0) },
    { id: "month", updated_at: localIso(2026, 12, 1, 10, 0) },
    { id: "old", updated_at: localIso(2026, 10, 1, 10, 0) },
  ];

  const desc = groupPracticePhrasesByTime(mixed, "added_desc", now);
  assert.equal(desc.grouped, true);
  assert.deepEqual(desc.groups.map((g) => g.id), ["today", "last_7_days", "last_30_days", "earlier"]);

  const asc = groupPracticePhrasesByTime([...mixed].reverse(), "added_asc", now);
  assert.equal(asc.grouped, true);
  assert.deepEqual(asc.groups.map((g) => g.id), ["earlier", "last_30_days", "last_7_days", "today"]);

  assert.equal(groupPracticePhrasesByTime(mixed, "alpha_asc", now).grouped, false);
  assert.equal(groupPracticePhrasesByTime(mixed, "alpha_desc", now).grouped, false);
});

test("timestampForPracticeTimeBucket produces valid past timestamps inside each target bucket", () => {
  const now = new Date(2026, 11, 17, 14, 30, 0, 0);
  for (const bucket of PRACTICE_TIME_BUCKETS) {
    const existing = [
      { id: "first", updated_at: timestampForPracticeTimeBucket(bucket, now) },
    ];
    const next = timestampForPracticeTimeBucket(bucket, now, existing);
    assert.equal(practiceTimeBucket(next, now), bucket);
    assert.ok(Date.parse(next) <= now.getTime(), `${bucket} timestamp must not be in the future`);
    if (bucket !== "today") {
      assert.ok(Date.parse(next) >= Date.parse(existing[0].updated_at), `${bucket} moves newly dragged phrase to top`);
    }
  }
});

test("planPracticeTimeReorder computes exact midpoints inside bucket bounds without escaping", () => {
  const now = new Date(2026, 11, 17, 14, 30, 0, 0);
  const earlier = [
    { id: "e1", updated_at: localIso(2026, 11, 10, 12, 0) },
    { id: "e2", updated_at: localIso(2026, 11, 2, 12, 0) },
    { id: "e3", updated_at: localIso(2026, 10, 1, 12, 0) },
  ];

  // No-op stays empty.
  assert.deepEqual(planPracticeTimeReorder("earlier", earlier, "e2", 1, "added_desc", now), []);

  // Move e3 between e1 and e2 -> 1 update, strictly inside Earlier.
  const midUpdates = planPracticeTimeReorder("earlier", earlier, "e3", 1, "added_desc", now);
  assert.equal(midUpdates.length, 1);
  assert.equal(practiceTimeBucket(midUpdates[0].updated_at, now), "earlier");
  assert.deepEqual(applyAndSort(earlier, midUpdates, "added_desc").map((i) => i.id), ["e1", "e3", "e2"]);

  // Move e3 to the very top of Earlier -> still strictly inside Earlier (never jumps to last_30_days).
  const topUpdates = planPracticeTimeReorder("earlier", earlier, "e3", 0, "added_desc", now);
  assert.equal(topUpdates.length, 1);
  assert.equal(practiceTimeBucket(topUpdates[0].updated_at, now), "earlier");
  assert.deepEqual(applyAndSort(earlier, topUpdates, "added_desc").map((i) => i.id), ["e3", "e1", "e2"]);

  // Reordering under oldest-first (added_asc) also lands in the exact requested slot.
  const earlierAsc = [...earlier].reverse(); // e3, e2, e1
  const ascUpdates = planPracticeTimeReorder("earlier", earlierAsc, "e1", 1, "added_asc", now);
  assert.equal(ascUpdates.length, 1);
  assert.equal(practiceTimeBucket(ascUpdates[0].updated_at, now), "earlier");
  assert.deepEqual(applyAndSort(earlierAsc, ascUpdates, "added_asc").map((i) => i.id), ["e3", "e1", "e2"]);
});

test("planPracticeTimeReorder cleanly rebalances colliding or missing timestamps inside the bucket", () => {
  const now = new Date(2026, 11, 17, 14, 30, 0, 0);
  const sameTs = localIso(2026, 10, 15, 12, 0);
  const collided = [
    { id: "a", updated_at: sameTs },
    { id: "b", updated_at: sameTs },
    { id: "c", updated_at: sameTs },
    { id: "d", updated_at: sameTs },
  ];
  const updates = planPracticeTimeReorder("earlier", collided, "d", 1, "added_desc", now);
  assert.ok(updates.length >= 2);
  const { minMs, maxMs } = practiceTimeBucketBounds("earlier", now);
  for (const u of updates) {
    const ms = Date.parse(u.updated_at);
    assert.ok(ms >= minMs && ms <= maxMs);
    assert.equal(practiceTimeBucket(u.updated_at, now), "earlier");
  }
  assert.deepEqual(applyAndSort(collided, updates, "added_desc").map((i) => i.id), ["a", "d", "b", "c"]);

  // Legacy items without timestamps still reorder cleanly inside Earlier.
  const untimed = [
    { id: "x", updated_at: "", created_at: "" },
    { id: "y", updated_at: "", created_at: "" },
    { id: "z", updated_at: "", created_at: "" },
  ];
  const untimedUpdates = planPracticeTimeReorder("earlier", untimed, "z", 0, "added_desc", now);
  assert.deepEqual(applyAndSort(untimed, untimedUpdates, "added_desc").map((i) => i.id), ["z", "x", "y"]);
});

test("MCP uses the learner's local midnight across daylight saving and the date line", async () => {
  const { practiceDateRange } = await import("../lib/vocabulary/page-filters.ts");
  const now = new Date("2026-03-30T00:15:00Z");
  assert.deepEqual(practiceDateRange("last_7_days", "Europe/Zagreb", now), {
    updatedFrom: "2026-03-22T23:00:00.000Z",
    updatedBefore: "2026-03-29T22:00:00.000Z",
  });
  assert.deepEqual(practiceDateRange("today", "Pacific/Kiritimati", now), { updatedFrom: "2026-03-29T10:00:00.000Z" });
  assert.equal(practiceDateRange("earlier", "UTC", now).updatedBefore,
    practiceDateRange("last_30_days", "UTC", now).updatedFrom);
  assert.throws(() => practiceDateRange("today", "bad-zone", now), RangeError);
});

test("time collisions adjust the smallest local window without moving distant cards", () => {
  const now = new Date(2026, 11, 17, 14, 30);
  for (const sort of ["added_asc", "added_desc"]) {
    const dates = [1, 2, 2, 2, 3, 4, 5];
    if (sort === "added_desc") dates.reverse();
    const group = dates.map((day, i) => ({ id: String(i), updated_at: localIso(2025, 1, day) }));
    const target = dates.indexOf(2) + 1;
    const updates = planPracticeTimeReorder("earlier", group, "6", target, sort, now);
    assert.ok(updates.length <= 4);
    const ids = group.slice(0, -1).map(item => item.id);
    ids.splice(target, 0, "6");
    assert.deepEqual(applyAndSort(group, updates, sort).map(item => item.id), ids);
  }
});

test("reordering at both ends of a dense group keeps every item inside the bucket", () => {
  const now = new Date(2026, 11, 17, 14, 30);
  const { minMs, maxMs } = practiceTimeBucketBounds("today", now);
  for (const sort of ["added_asc", "added_desc"]) {
    for (const first of [true, false]) {
      const ms = (sort === "added_asc") === first ? minMs : maxMs;
      const group = Array.from({ length: 1000 }, (_, i) => ({ id: String(i).padStart(4, "0"), updated_at: new Date(ms).toISOString() }));
      const expected = group.map(item => item.id);
      const dragged = first ? expected.pop() : expected.shift();
      const position = first ? 0 : expected.length;
      expected.splice(position, 0, dragged);
      const updates = planPracticeTimeReorder("today", group, dragged, position, sort, now);
      assert.ok(updates.every(item => practiceTimeBucket(item, now) === "today"));
      assert.deepEqual(applyAndSort(group, updates, sort).map(item => item.id), expected);
    }
  }
});
