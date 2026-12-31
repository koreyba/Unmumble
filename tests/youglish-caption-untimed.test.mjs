import assert from "node:assert/strict";
import test from "node:test";
import { caption, captionWithoutId, createTrainer, observeVideo } from "./helpers/trainer-harness.mjs";

test("a late current_time cannot move an untimed first caption behind the second caption", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);

  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", 604.5, "first"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.events.onCaptionChange(caption("a2", 605, "second"));

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);
  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);
});

test("a no-ID replay anchor keeps its position when a later callback gains current_time", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    captionWithoutId(undefined, "first"),
    captionWithoutId(603, "second"),
  ]);

  trainer.controls.previous.click();
  trainer.events.onCaptionChange(captionWithoutId(604.5, "first"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.events.onCaptionChange(captionWithoutId(604.8, "second"));

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);
  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);
});

test("Replay keeps an untimed first caption before cached forward captions despite clock drift", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);

  trainer.controls.replay.click();
  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onCaptionChange(caption("a1", 604.5, "first"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.events.onCaptionChange(caption("a2", 605, "second"));

  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);
});

test("repeated back-and-forward playback cannot invert an untimed two-caption history", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);

  for (let cycle = 0; cycle < 2; cycle += 1) {
    trainer.controls.previous.click();
    trainer.events.onCaptionChange(caption("a1", 604.5 + cycle, "first"));
    assert.equal(trainer.controls.previous.disabled, true);
    assert.equal(trainer.controls.next.disabled, false);

    trainer.events.onCaptionChange(caption("a2", 605 + cycle, "second"));
    assert.equal(trainer.controls.previous.disabled, false);
    assert.equal(trainer.controls.next.disabled, true);
  }
  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);
});

test("an untimed first caption remains the boundary of a three-caption history", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);

  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a2", 608, "second"));
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", 609, "first"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.events.onCaptionChange(caption("a2", 610, "second"));
  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.events.onCaptionChange(caption("a3", 611, "third"));
  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);
  assert.match(trainer.controls.status.textContent, /Observed captions: 3/);
});
