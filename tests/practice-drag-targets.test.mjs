import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveRowInsertIndex, swipeAt, targetForBucketZone,
} from "../app/components/workspace/practice-drag-targets.ts";

test("swipe requires a horizontal gesture, respects tour direction and has a higher deletion threshold", () => {
  const start = { phrase: { status: "learning_now" }, width: 400 };
  assert.equal(swipeAt(start, 90, 60), null);
  assert.equal(swipeAt(start, 90, 0, "left"), null);
  assert.equal(swipeAt(start, -80, 0)?.action, "to_learn");
  assert.equal(swipeAt(start, 79, 0)?.ready, false);
  assert.equal(swipeAt(start, 80, 0)?.ready, true);
  const last = { ...start, phrase: { status: "learnt" } };
  assert.equal(swipeAt(last, 119, 0)?.ready, false);
  assert.equal(swipeAt(last, 120, 0)?.action, "remove");
  assert.equal(swipeAt(last, 120, 0)?.ready, true);
});

test("dragging keeps the last target until the pointer clears the midpoint by six pixels", () => {
  const slots = [{ id: "first", mid: 20 }, { id: "second", mid: 60 }];
  const zone = { bucket: "today", slots };
  const target = y => targetForBucketZone(zone, y, "first", "today");
  assert.equal(target(65), undefined);
  const after = target(66);
  assert.deepEqual(after, { kind: "row", phraseId: "second", bucket: "today", position: "after" });
  assert.deepEqual(targetForBucketZone(zone, 54, "first", "today", after), after);
  assert.equal(targetForBucketZone(zone, 53, "first", "today", after), undefined);
  assert.equal(resolveRowInsertIndex(slots, "first", "second", after.position), 1);
  assert.equal(resolveRowInsertIndex(slots, "first", "gone", "before"), -1);
  assert.deepEqual(targetForBucketZone({ bucket: "earlier", slots: [] }, 0, "first", "today"),
    { kind: "bucket", bucket: "earlier" });
});
