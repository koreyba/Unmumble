import assert from "node:assert/strict";
import test from "node:test";
import {
  PRACTICE_TIME_BUCKETS,
  groupPracticePhrasesByTime,
  practiceTimeBucket,
  timestampForPracticeTimeBucket,
} from "../lib/practice-time-groups.ts";

function localIso(year, month, day, hour = 12, minute = 0) {
  return new Date(year, month - 1, day, hour, minute, 0, 0).toISOString();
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
      { updated_at: timestampForPracticeTimeBucket(bucket, now) },
    ];
    const next = timestampForPracticeTimeBucket(bucket, now, existing);
    assert.equal(practiceTimeBucket(next, now), bucket);
    assert.ok(Date.parse(next) <= now.getTime(), `${bucket} timestamp must not be in the future`);
    if (bucket !== "today") {
      assert.ok(Date.parse(next) >= Date.parse(existing[0].updated_at), `${bucket} moves newly dragged phrase to top`);
    }
  }
});
