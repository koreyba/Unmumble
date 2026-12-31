import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer, nextTurn } from "./helpers/trainer-harness.mjs";

const video = "example0001";
const user = "viewer@home";
const url = "https://listen-to-learn.test/trainer?phrase=test&fullVideo=1&video=" + video
  + "&query=test&restoreQuery=the+test&restoreAnchorTime=10&resumeTime=50";

async function open(t, offline = false) {
  const calls = [];
  const trainer = await createTrainer({
    url, virtualTimers: true, requireReadyAndPlayingForMove: true,
    fetchImpl: async (path, init) => {
      if (path === "/api/videos" && init?.method === "POST") {
        const { progress, restoreAnchorTime, restoreQuery } = JSON.parse(init.body);
        calls.push([progress.seconds, progress.captionId, restoreAnchorTime, restoreQuery, init.keepalive]);
        if (offline && calls.length === 1) throw new Error("offline");
      }
      return { ok: true, json: async () => ({ user: { id: user }, phrases: [], videos: [] }) };
    },
  });
  t.after(trainer.close);
  const win = trainer.document.defaultView;
  const read = key => JSON.parse(win.localStorage.getItem(key))?.videos?.[video];
  const local = () => read("unmumble-youtube-progress-v1:viewer%40home");
  const exit = () => win.dispatchEvent(new win.Event("pagehide"));
  const events = trainer.events;
  events.onPlayerStateChange({ state: 1 });
  events.onVideoChange({ video });
  events.onCaptionChange(caption("start", 10, "The [[[test]]].", video));
  events.onPlayerStateChange({ state: 1 });
  exit();
  await nextTurn();
  assert.deepEqual(trainer.widgetCalls.move, [40]);
  assert.deepEqual(calls, [], "a seek request is not a confirmed landing");
  assert.equal(local(), undefined);
  events.onCaptionChange(caption("resumed", 50, "Resumed.", video));
  await nextTurn();
  return { calls, trainer, events, local, read, exit };
}

test("confirmed playback is mirrored, throttled and flushed on pause and exit", async t => {
  const { calls, trainer, events, local, read, exit } = await open(t);
  assert.deepEqual(calls, [[50, "resumed", 10, "the test", false]]);
  events.onCaptionChange(caption("b", 55, "Second.", video));
  await nextTurn();
  assert.equal(local().seconds, 55);
  assert.equal(read("unmumble-youtube-progress-v1:anonymous"), undefined);
  assert.deepEqual(read("listen-to-learn-youtube-progress-v1:viewer%40home"), local());
  trainer.tick(14_999);
  await nextTurn();
  assert.equal(calls.length, 1);
  trainer.tick(1);
  await nextTurn();
  assert.deepEqual(calls[1], [55, "b", 10, "the test", false]);
  events.onCaptionChange(caption("c", 58, "Third.", video));
  events.onPlayerStateChange({ state: 2 });
  await nextTurn();
  events.onPlayerStateChange({ state: 1 });
  events.onCaptionChange(caption("d", 62, "Fourth.", video));
  exit();
  await nextTurn();
  assert.deepEqual(calls.slice(2), [[58, "c", 10, "the test", false], [62, "d", 10, "the test", true]]);
  assert.deepEqual(trainer.scriptErrors, []);
});

test("offline progress stays local until a later flush can send the latest snapshot", async t => {
  const { calls, trainer, events, local, exit } = await open(t, true);
  assert.equal(local().seconds, 50);
  assert.equal(trainer.scriptErrors[0]?.message, "offline");
  events.onCaptionChange(caption("b", 55, "Second.", video));
  exit();
  await nextTurn();
  assert.deepEqual(calls, [[50, "resumed", 10, "the test", false], [55, "b", 10, "the test", true]]);
  assert.equal(local().seconds, 55);
});
