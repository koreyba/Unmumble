import assert from "node:assert/strict";
import test from "node:test";
import { assertDeltas, caption, createTrainer, observeVideo } from "./helpers/trainer-harness.mjs";

test("a manual seek to a distant unseen range starts a segment with no cross-gap previous caption", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);
  trainer.events.onCaptionChange(caption("b1", 1800, "twenty minutes later"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, true);
});

test("caption navigation stays inside the active distant segment", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);
  trainer.events.onCaptionChange(caption("b1", 1800, "later first"));
  trainer.events.onCaptionChange(caption("b2", 1804, "later second"));

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);

  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("b1", 1800, "later first"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("a manual seek to a known caption reactivates its earlier segment", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);
  trainer.events.onCaptionChange(caption("b1", 1800, "later first"));
  trainer.events.onCaptionChange(caption("b2", 1804, "later second"));
  trainer.events.onCaptionChange(caption("a2", 603, "second"));

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", 600, "first"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("a new caption inside a known segment range joins that segment", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);
  trainer.events.onCaptionChange(caption("a-between", 604, "inserted"));

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.controls.next.click();

  assertDeltas(trainer.widgetCalls.move.slice(-1), [3]);
});

test("a caption inside an inactive segment range reactivates that cached segment", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a3", 607, "third"),
    caption("b1", 1800, "later first"),
    caption("b2", 1804, "later second"),
  ]);
  trainer.events.onCaptionChange(caption("a2", 604, "inserted into earlier range"));

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, false);
  trainer.controls.next.click();
  assertDeltas(trainer.widgetCalls.move.slice(-1), [3]);
});

test("a large backward manual seek starts a safe isolated segment", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("b1", 1800, "later first"),
    caption("b2", 1804, "later second"),
  ]);
  trainer.events.onCaptionChange(caption("a1", 600, "much earlier"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, true);
});
