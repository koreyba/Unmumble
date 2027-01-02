import assert from "node:assert/strict";
import test from "node:test";
import { caption, captionWithoutId, createTrainer, observeVideo } from "./helpers/trainer-harness.mjs";

test("Replay from the middle returns to the first caption without losing cached forward captions", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a2", 603, "second"));

  trainer.controls.replay.click();
  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onCaptionChange(caption("a1", 600, "first"));

  assert.equal(trainer.widgetCalls.replay, 1);
  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
  assert.match(trainer.controls.status.textContent, /Observed captions: 3/);
});

test("Replay keeps forward navigation when the first caption has no timestamp", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));

  assert.equal(trainer.widgetCalls.replay, 1);
  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("Replay without provider caption IDs unlocks on the first caption and restores Next", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    captionWithoutId(600, "first"),
    captionWithoutId(603, "second"),
  ]);

  trainer.controls.replay.click();
  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onCaptionChange(captionWithoutId(600, "first"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
  assert.equal(trainer.controls.replay.disabled, false);
  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);
});

test("Replay exposes the first caption neighbors immediately without a callback", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);

  trainer.controls.replay.click();
  trainer.events.onCaptionChange(caption("a3", 607, "third"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("Next from a timestamp-less Replay target plays only until the cached next caption", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  const moveCountBeforeNext = trainer.widgetCalls.move.length;

  trainer.controls.next.click();

  assert.equal(trainer.widgetCalls.move.length, moveCountBeforeNext);
  assert.ok(trainer.widgetCalls.play >= 1, "Next must use controlled playback without an invented seek");

  trainer.events.onCaptionChange(caption("a2", 603, "second"));

  assert.ok(trainer.widgetCalls.pause >= 1, "controlled playback must stop at the cached next caption");
  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);
});

test("Replay after Pause starts the phrase and keeps playing past the first caption", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.controls.playPause.click();
  trainer.events.onPlayerStateChange({ state: 2 });
  const before = trainer.widgetCalls.commands.length;

  trainer.controls.replay.click();
  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onCaptionChange(caption("a1", 600, "first"));
  assert.match(trainer.controls.captionText.textContent, /first/);
  trainer.events.onPlayerStateChange({ state: 3 });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a2", 603, "second"));

  assert.deepEqual(trainer.widgetCalls.commands.slice(before).map(c => c.command), ["replay", "play"]);
  assert.match(trainer.controls.captionText.textContent, /second/);
});

test("Replay overrides a Pause that the player has not acknowledged yet", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);
  observeVideo(trainer, "video-a", [caption("a1", 600, "first")]);
  trainer.events.onPlayerStateChange({ state: 1 });

  trainer.controls.playPause.click();
  trainer.controls.replay.click();
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.events.onCaptionChange(caption("a1", 600, "first"));

  assert.deepEqual(trainer.widgetCalls.commands.slice(-3).map(c => c.command), ["pause", "replay", "play"]);
});

test("Replay from a paused player continues even when the first caption callback is missing", async t => {
  const trainer = await createTrainer({ virtualTimers: true });
  t.after(trainer.close);
  observeVideo(trainer, "video-a", [caption("a1", undefined, "first")]);
  trainer.events.onPlayerStateChange({ state: 2 });

  trainer.controls.replay.click();
  trainer.tick(500);

  assert.equal(trainer.widgetCalls.play, 1);
  assert.equal(trainer.widgetCalls.pause, 0);
});

test("a rejected Replay does not start playback or pause a later caption", async t => {
  const trainer = await createTrainer({ replayError: new Error("replay rejected") });
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.events.onPlayerStateChange({ state: 2 });

  trainer.controls.replay.click();
  trainer.events.onCaptionChange(caption("a1", 600, "first"));

  assert.equal(trainer.widgetCalls.play, 0);
  assert.equal(trainer.widgetCalls.pause, 0);
});

test("a second Replay click is coalesced while the first Replay is unconfirmed", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
  ]);

  trainer.controls.replay.click();
  trainer.controls.replay.click();

  assert.equal(trainer.widgetCalls.replay, 1);
  assert.equal(trainer.widgetCalls.play, 0, "an already playing video needs no extra play command");
});
