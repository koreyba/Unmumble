import assert from "node:assert/strict";
import test from "node:test";
import {
  assertDeltas,
  caption,
  captionWithoutId,
  createTrainer,
  observeVideo,
} from "./helpers/trainer-harness.mjs";

test("a repeated caption without a provider ID cannot create a phantom history entry", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    captionWithoutId(600, "first"),
    captionWithoutId(603, "second"),
  ]);

  trainer.events.onCaptionChange(captionWithoutId(607, "second"));

  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);

  trainer.controls.previous.click();

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("identical caption text outside the segment tolerance remains a distinct entry", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    captionWithoutId(600, "same words"),
    captionWithoutId(660, "same words"),
  ]);

  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);
  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, true);
});

test("out-of-order caption callbacks are navigated in timestamp order", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a3", 607, "third"),
    caption("a2", 603, "second"),
  ]);

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, false);
  trainer.controls.next.click();
  assertDeltas(trainer.widgetCalls.move.slice(-1), [4]);
});

test("a known caption callback without timing retains its cached timestamp", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", "600", "first"),
    caption("a2", "603", "second"),
  ]);
  trainer.events.onCaptionChange(caption("a2", "", "second refreshed"));

  trainer.controls.previous.click();
  assertDeltas(trainer.widgetCalls.move.slice(-1), [-3]);
});

test("captions with identical timestamps do not expose an unsafe zero-delta target", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 600, "second"),
  ]);

  assert.equal(trainer.controls.previous.disabled, true);
});

test("a duplicate caption ID with a distant timestamp cannot create a cross-gap seek", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.events.onCaptionChange(caption("a2", 1800, "second with provider drift"));

  trainer.controls.previous.click();
  assertDeltas(trainer.widgetCalls.move.slice(-1), [-3]);
});
