import assert from "node:assert/strict";
import test from "node:test";
import { assertDeltas, caption, createTrainer, observeVideo } from "./helpers/trainer-harness.mjs";

test("one observed caption keeps both caption directions disabled", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [caption("a1", 600, "first")]);

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, true);
  assert.match(trainer.controls.status.textContent, /Observed captions: 1/);
});

test("two observed captions enable only the direction with a cached neighbor", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
  ]);

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);

  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", 600, "first"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("an explicit Pause cancels controlled Next so the user can retry immediately", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.controls.next.click();

  trainer.controls.playPause.click();
  const playCountBeforeRetry = trainer.widgetCalls.play;
  trainer.controls.next.click();

  assert.equal(trainer.widgetCalls.play, playCountBeforeRetry + 1);
});

test("caption buttons follow cached neighbors immediately without a transient lock", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);

  trainer.controls.previous.click();

  assert.equal(trainer.widgetCalls.move.length, 1);
  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.controls.previous.click();

  assert.equal(trainer.widgetCalls.move.length, 2);
  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("missing target callbacks do not override neighbor-derived button state", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
  ]);

  trainer.controls.previous.click();

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("three observed captions allow one-caption navigation in both directions from the middle", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a2", 603, "second"));

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", 600, "first"));
  trainer.controls.next.click();
  trainer.events.onCaptionChange(caption("a2", 603, "second"));

  assertDeltas(trainer.widgetCalls.move, [-4, -3, 3]);
  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, false);
});
