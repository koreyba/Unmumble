import assert from "node:assert/strict";
import test from "node:test";
import { caption, nextTurn, observeVideo } from "./helpers/trainer-harness.mjs";
import { accountMatch, untimedMatch, videoId } from "./helpers/trainer-match.mjs";

test("an early video save sends the account only a timed start for the same video, including a real zero", async t => {
  const posts = [];
  const trainer = await accountMatch(t, posts);
  trainer.controls.watchFullVideo.click();
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.events.onCaptionChange(caption("wrong", 90, "Other video.", "M7lc1UVf-VE"));
  await nextTurn();
  assert.deepEqual(posts, []);
  trainer.events.onCaptionChange(caption("match", 0, "A [[[matched phrase]]].", videoId));
  await nextTurn();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].videoId, videoId);
  assert.equal(posts[0].restoreQuery, "matched phrase");
  assert.equal(posts[0].restoreAnchorTime, 0);
  assert.equal(posts[0].progress.seconds, 0);
  assert.equal(posts[0].progress.captionId, "match");
  assert.deepEqual(trainer.storedVideos(), []);
  trainer.events.onCaptionChange(caption("later", 12, "Keep playing.", videoId));
  trainer.events.onPlayerStateChange({ state: 2 });
  await nextTurn();
  assert.equal(posts.length, 1);
});

test("a save in progress cannot mark the next result saved or submit twice", async t => {
  let complete;
  let writes = 0;
  const trainer = await untimedMatch(t, {
    fetchImpl: async (url, options) => {
      if (url === "/api/videos" && options?.method === "POST") {
        writes++;
        await new Promise(resolve => { complete = resolve; });
      }
      return { ok: true, json: async () => ({ user: { id: "listener" }, phrases: [], videos: [] }) };
    },
  });
  const save = trainer.controls.watchFullVideo;
  save.click();
  trainer.events.onCaptionChange(caption("later", 104, "The next line.", videoId));
  await nextTurn();
  assert.equal(save.getAttribute("aria-busy"), "true");
  save.click();
  observeVideo(trainer, "M7lc1UVf-VE", [caption("next", 180, "Another [[[result]]].")]);
  complete();
  await nextTurn();
  assert.equal(writes, 1);
  assert.equal(save.getAttribute("aria-label"), "Save to Videos");
  assert.equal(save.disabled, false);
  observeVideo(trainer, videoId, [caption("match", 100, "[[[matched phrase]]]")]);
  assert.equal(save.getAttribute("aria-label"), "Saved to Videos");
  assert.equal(save.disabled, true);
});

test("an account video already in Videos cannot be overwritten by a Practice click", async t => {
  const writes = [];
  const trainer = await untimedMatch(t, {
    fetchImpl: async (url, options) => {
      if (options?.method === "POST") writes.push(url);
      return { ok: true, json: async () => ({ user: { id: "listener" }, videos: [{ videoId }], phrases: [] }) };
    },
  });
  trainer.controls.watchFullVideo.click();
  trainer.events.onCaptionChange(caption("next", 200, "Next.", videoId));
  await nextTurn();
  assert.equal(trainer.controls.watchFullVideo.getAttribute("aria-label"), "Saved to Videos");
  assert.deepEqual(writes, []);
});
