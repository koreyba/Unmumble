import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer } from "./helpers/trainer-harness.mjs";
import { untimedMatch, videoId } from "./helpers/trainer-match.mjs";

test("an early video save ignores a timestamp without a video ID after the widget switched videos", async t => {
  const trainer = await untimedMatch(t);
  trainer.controls.watchFullVideo.click();
  trainer.events.onVideoChange({ trackNumber: 1, video: "M7lc1UVf-VE" });
  trainer.events.onCaptionChange(caption("foreign", 100, "From a different video."));
  trainer.events.onPlayerStateChange({ state: 2 });
  assert.equal(trainer.controls.watchFullVideo.hidden, true);
  assert.deepEqual(trainer.storedVideos(), []);
  assert.equal(trainer.storedProgress(videoId), null);
  trainer.events.onCaptionChange(caption("next", 180, "Another [[[result]]].", "M7lc1UVf-VE"));
  assert.equal(trainer.controls.watchFullVideo.disabled, false);
  assert.deepEqual(trainer.storedVideos(), []);
});

test("an early video save ignores a late timestamp while Replay is waiting for its target", async t => {
  const trainer = await untimedMatch(t);
  trainer.advanceTime(1_000);
  trainer.controls.replay.click();
  trainer.controls.watchFullVideo.click();
  trainer.events.onCaptionChange(caption("stale", 500, "Ignored while returning.", videoId));
  assert.deepEqual(trainer.storedVideos(), []);
  trainer.events.onCaptionChange(caption("match", 100, "A [[[matched phrase]]].", videoId));
  trainer.confirmSignIn();
  assert.equal(trainer.pendingSave().payload.restoreAnchorTime, 100);
  assert.equal(trainer.pendingSave().payload.progress.seconds, 100);
});

test("saving after a replay uses the measured start instead of zero", async t => {
  const trainer = await untimedMatch(t);
  trainer.advanceTime(3_000);
  trainer.events.onCaptionChange(caption("later", 103, "Later.", videoId));
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("match", undefined, "A [[[matched phrase]]].", videoId));
  trainer.controls.watchFullVideo.click();
  trainer.confirmSignIn();
  assert.equal(trainer.pendingSave().payload.restoreAnchorTime, 100);
  assert.equal(trainer.pendingSave().payload.progress.seconds, 100);
  assert.equal(trainer.pendingSave().payload.progress.captionId, "match");
});

test("an early video save counts time at each playback speed before the first timestamp", async t => {
  const trainer = await untimedMatch(t);
  trainer.controls.watchFullVideo.click();
  trainer.advanceTime(2_000);
  trainer.document.getElementById("slowPlaybackBtn").click();
  trainer.advanceTime(4_000);
  trainer.events.onSpeedChange({ speed: 1 });
  trainer.advanceTime(1_000);
  trainer.events.onCaptionChange(caption("later", 106, "Later.", videoId));
  trainer.confirmSignIn();
  assert.equal(trainer.pendingSave().payload.restoreAnchorTime, 100);
});

test("restore anchor clock starts when a new result begins after the previous video ended", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onPlayerStateChange({ state: -1 });
  trainer.events.onVideoChange({ trackNumber: 1, video: "w66ecIT-Xkk" });
  trainer.events.onCaptionChange(caption(
    "matched",
    undefined,
    "That is [[[the actual match]]] in this video.",
    "w66ecIT-Xkk",
  ));
  trainer.events.onPlayerStateChange({ state: 3 });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.advanceTime(5_000);
  trainer.events.onCaptionChange(caption(
    "timed",
    105,
    "The first timed caption after the match.",
    "w66ecIT-Xkk",
  ));

  trainer.controls.watchFullVideo.click();
  trainer.confirmSignIn();
  assert.equal(trainer.pendingSave().payload.restoreAnchorTime, 100);
});
