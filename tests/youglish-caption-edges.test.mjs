import assert from "node:assert/strict";
import test from "node:test";
import { assertDeltas, caption, createTrainer } from "./helpers/trainer-harness.mjs";

test("an untimed first-caption edge reuses symmetric relative moves in both directions", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.advanceTime(4_000);
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  trainer.events.onPlayerStateChange({ state: 2 });

  trainer.controls.previous.click();

  assertDeltas(trainer.widgetCalls.move, [-4]);
  assert.equal(trainer.widgetCalls.replay, 0);
  trainer.events.onCaptionChange(caption("a1", 604.5, "first"));
  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);

  trainer.controls.next.click();

  assertDeltas(trainer.widgetCalls.move, [-4, 4]);
  assert.equal(trainer.widgetCalls.play, 0);
  trainer.events.onCaptionChange(caption("a2", 605, "second"));
  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);
});

test("buffering discards the old interval and restarts edge measurement on PLAYING", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.advanceTime(1_000);
  trainer.events.onPlayerStateChange({ state: 3 });
  trainer.advanceTime(5_000);
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.advanceTime(1_000);
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  trainer.events.onPlayerStateChange({ state: 2 });

  trainer.controls.previous.click();

  assertDeltas(trainer.widgetCalls.move, [-1]);
  assert.equal(trainer.widgetCalls.replay, 0);
});

test("time already replayed inside the first caption is subtracted from the fast forward move", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.advanceTime(4_000);
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));

  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.advanceTime(1_500);
  trainer.controls.next.click();

  assertDeltas(trainer.widgetCalls.move, [-4, 2.5]);
});

test("time already played inside the second caption is included in the fast backward move", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.advanceTime(4_000);
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  trainer.advanceTime(1_000);

  trainer.controls.previous.click();

  assertDeltas(trainer.widgetCalls.move, [-5]);
});

test("time spent on another video cannot become an untimed caption edge", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.advanceTime(1_000);
  trainer.events.onVideoChange({ trackNumber: 1, video: "video-b" });
  trainer.events.onCaptionChange(caption("b1", 120, "other video"));
  trainer.advanceTime(5_000);
  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  trainer.events.onPlayerStateChange({ state: 2 });

  trainer.controls.previous.click();

  assert.equal(trainer.widgetCalls.move.length, 0);
  assert.equal(trainer.widgetCalls.replay, 1);
});

test("an untimed edge is measured in media time at reduced playback speed", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onSpeedChange({ speed: 0.75 });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.advanceTime(4_000);
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  trainer.events.onPlayerStateChange({ state: 2 });

  trainer.controls.previous.click();

  assertDeltas(trainer.widgetCalls.move, [-3]);
});

test("a skipped cached neighbor cannot overwrite its learned edge with a farther caption", async t => {
  const trainer = await createTrainer({ trace: true });
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.advanceTime(4_000);
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.advanceTime(8_000);
  trainer.events.onCaptionChange(caption("a3", 607, "third"));

  const trace = trainer.trace();
  const applied = trace.events.filter(event => event.type === "widget.caption-applied").at(-1);

  assert.equal(applied.state.history[0].nextOffsetSeconds, 4);
});

test("inserting a new neighbor invalidates an edge learned for the old neighbor", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.advanceTime(4_000);
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.events.onCaptionChange(caption("a-between", 601, "inserted"));

  trainer.controls.previous.click();

  assert.equal(trainer.widgetCalls.move.length, 0);
  assert.equal(trainer.widgetCalls.replay, 1);
});

test("an untimed edge starts measuring when playback begins after the first caption callback", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.events.onPlayerStateChange({ state: -1 });
  trainer.advanceTime(1_000);
  trainer.events.onPlayerStateChange({ state: 3 });
  trainer.advanceTime(100);
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.advanceTime(5_000);
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  trainer.events.onPlayerStateChange({ state: 2 });

  trainer.controls.previous.click();

  assertDeltas(trainer.widgetCalls.move, [-5]);
  assert.equal(trainer.widgetCalls.replay, 0);
});
