import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer, observeVideo } from "./helpers/trainer-harness.mjs";

test("returning to a previously visited video restores its observed caption history", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
    caption("a3", 607, "third"),
  ]);
  observeVideo(trainer, "video-b", [
    caption("b1", 120, "other first"),
    caption("b2", 124, "other second"),
  ]);
  observeVideo(trainer, "video-a", [caption("a1", 600, "first")]);

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
  assert.match(trainer.controls.status.textContent, /Observed captions: 3/);
});

test("a duplicate onVideoChange for the active video does not erase its history", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onCaptionChange(caption("a1", 600, "first"));

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);
});

test("a late caption tagged with the previous video cannot contaminate the active video", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
  ]);
  observeVideo(trainer, "video-b", [caption("b1", 120, "other first")]);

  trainer.events.onCaptionChange(caption("a3", 607, "late old-video caption", "video-a"));

  assert.match(trainer.controls.status.textContent, /Observed captions: 1/);
});

test("a caption carrying its video ID is retained when it arrives before onVideoChange", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onCaptionChange(caption("a1", 600, "first", "video-a"));
  trainer.events.onVideoChange({ trackNumber: 0, video: "video-a" });
  trainer.events.onCaptionChange(caption("a2", 603, "second", "video-a"));

  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);
  assert.equal(trainer.controls.previous.disabled, false);
});

test("an empty onVideoChange payload does not discard the active video cursor", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", 600, "first"),
    caption("a2", 603, "second"),
  ]);

  trainer.events.onVideoChange({ trackNumber: 0, video: "" });

  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);
  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);
});

test("identical caption IDs remain isolated between video histories", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("same-1", 600, "A first"),
    caption("same-2", 603, "A second"),
  ]);
  observeVideo(trainer, "video-b", [
    caption("same-1", 120, "B first"),
    caption("same-2", 124, "B second"),
  ]);
  observeVideo(trainer, "video-a", [caption("same-1", 600, "A first")]);

  assert.match(trainer.controls.status.textContent, /Observed captions: 2/);
  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});
