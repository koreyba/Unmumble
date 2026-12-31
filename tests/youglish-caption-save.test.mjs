import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer, nextTurn } from "./helpers/trainer-harness.mjs";
import { accountMatch, untimedMatch, videoId } from "./helpers/trainer-match.mjs";

test("Save to Videos retains the first marked locator after playback advances", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });
  trainer.events.onCaptionChange(caption(
    "matched",
    100,
    "That is [[[the actual match]]] in this video.",
    "w66ecIT-Xkk",
  ));
  assert.equal(trainer.controls.watchFullVideo.hidden, false);

  trainer.events.onCaptionChange(caption(
    "later",
    104,
    "A later caption without provider markers.",
    "w66ecIT-Xkk",
  ));
  assert.equal(trainer.controls.watchFullVideo.hidden, false);

  const fetchCount = trainer.widgetCalls.fetch.length;
  trainer.controls.watchFullVideo.click();
  trainer.confirmSignIn();
  assert.equal(trainer.pendingSave().payload.restoreQuery, "the actual match");
  assert.equal(trainer.pendingSave().payload.progress.seconds, 104);
  assert.equal(trainer.widgetCalls.fetch.length, fetchCount);
});

test("Save to Videos keeps an actively playing result playing", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });
  trainer.events.onCaptionChange(caption(
    "matched",
    100,
    "That is [[[the actual match]]] in this video.",
    "w66ecIT-Xkk",
  ));
  trainer.events.onPlayerStateChange({ state: 1 });

  trainer.controls.watchFullVideo.click();

  assert.equal(trainer.widgetCalls.pause, 0);
});

test("Save to Videos is available on an untimed match and still measures the anchor before a later click", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });
  trainer.events.onCaptionChange(caption(
    "matched",
    undefined,
    "That is [[[the actual match]]] in this video.",
    "w66ecIT-Xkk",
  ));

  assert.equal(trainer.controls.watchFullVideo.hidden, false);

  trainer.advanceTime(5_000);
  trainer.events.onCaptionChange(caption(
    "timed",
    105,
    "The first timed caption after the match.",
    "w66ecIT-Xkk",
  ));

  assert.equal(trainer.controls.watchFullVideo.hidden, false);
  trainer.controls.watchFullVideo.click();

  trainer.confirmSignIn();
  assert.equal(trainer.pendingSave().payload.restoreAnchorTime, 100);
});

test("an early video save keeps playback in place and saves the original match at the first timed caption", async t => {
  const posts = [];
  const trainer = await accountMatch(t, posts);
  const before = trainer.location();
  const commands = trainer.widgetCalls.commands.length;
  const save = trainer.controls.watchFullVideo;
  save.click();
  assert.equal(save.getAttribute("aria-busy"), "true");
  assert.equal(save.disabled, true);
  assert.equal(trainer.storedProgress(videoId), null);
  assert.deepEqual(posts, []);

  trainer.advanceTime(2_000);
  trainer.events.onPlayerStateChange({ state: 3 });
  trainer.advanceTime(9_000);
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.advanceTime(3_000);
  trainer.events.onCaptionChange(caption("later", 105, "A later caption.", videoId));

  assert.deepEqual(trainer.widgetCalls.commands.slice(commands), []);
  assert.equal(trainer.location(), before);
  assert.equal(trainer.document.body.classList.contains("full-video-mode"), false);
  await nextTurn();
  assert.equal(save.getAttribute("aria-label"), "Saved to Videos");
  assert.equal(save.disabled, true);
  assert.equal(posts[0].progress.captionId, "match");
  const [saved] = posts;
  assert.equal(saved.restoreQuery, "matched phrase");
  assert.equal(saved.originCaption, "A matched phrase.");
  assert.equal(saved.restoreAnchorTime, 100);
  assert.equal(posts[0].progress.seconds, 100);
  trainer.events.onCaptionChange(caption("next", 111, "Another caption.", videoId));
  assert.equal(posts[0].progress.seconds, 100);
  assert.deepEqual(posts, [saved]);
});

test("leaving the page before timing preserves progress even if a late caption arrives", async t => {
  const trainer = await untimedMatch(t);
  const win = trainer.document.defaultView;
  const previous = { seconds: 481, captionId: "previous" };
  win.localStorage.setItem("unmumble-youtube-progress-v1:anonymous", JSON.stringify({ videos: { [videoId]: previous } }));
  trainer.events.onPlayerStateChange({ state: 2 });
  const commands = trainer.widgetCalls.commands.length;
  trainer.controls.watchFullVideo.click();
  assert.deepEqual(trainer.widgetCalls.commands.slice(commands), []);
  trainer.events.onCaptionChange(caption("match", null, "A [[[matched phrase]]].", videoId));
  trainer.events.onPlayerStateChange({ state: 2 });
  win.dispatchEvent(new win.Event("pagehide"));
  assert.deepEqual(trainer.storedProgress(videoId), previous);
  trainer.events.onCaptionChange(caption("late", 105, "Delayed caption.", videoId));
  assert.equal(trainer.controls.watchFullVideo.disabled, false);
  assert.deepEqual(trainer.storedVideos(), []);
  assert.deepEqual(trainer.storedProgress(videoId), previous);
  assert.equal(trainer.pendingSave(), null);
});

test("guest storage failure keeps the video save available for a retry", async t => {
  const trainer = await untimedMatch(t);
  const { Storage } = trainer.document.defaultView;
  const original = Storage.prototype.setItem;
  Storage.prototype.setItem = () => { throw new Error("Storage unavailable"); };
  trainer.controls.watchFullVideo.click();
  trainer.events.onCaptionChange(caption("later", 120, "Later.", videoId));
  assert.equal(trainer.controls.watchFullVideo.disabled, false);
  assert.equal(trainer.storedProgress(videoId), null);
  assert.deepEqual(trainer.storedVideos(), []);
  Storage.prototype.setItem = original;
  trainer.controls.watchFullVideo.click();
  trainer.confirmSignIn();
  assert.equal(trainer.pendingSave().payload.videoId, videoId);
  assert.deepEqual(trainer.storedVideos(), []);
});
