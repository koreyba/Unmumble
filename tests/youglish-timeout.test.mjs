import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer, nextTurn } from "./helpers/trainer-harness.mjs";

const video = "w66ecIT-Xkk";
const key = "unmumble-youtube-progress-v1:listener";
const url = "https://listen-to-learn.test/trainer?fullVideo=1&video=" + video +
  "&query=tell+me&restoreQuery=tell+me&restoreAnchorTime=4&resumeTime=50&accent=us";

async function openSavedVideo(t) {
  const writes = [];
  const trainer = await createTrainer({
    url,
    autoPlayerReady: false,
    fetchImpl: async (path, options) => {
      if (path === "/api/videos" && options.method === "POST") writes.push(JSON.parse(options.body).progress.seconds);
      return { ok: true, json: async () => ({ user: { id: "listener" }, phrases: [], videos: [] }) };
    },
  });
  t.after(trainer.close);
  const storage = trainer.document.defaultView.localStorage;
  storage.setItem(key, JSON.stringify({ version: 1, videos: { [video]: { seconds: 50 } } }));
  return { ...trainer, writes, position: () => JSON.parse(storage.getItem(key)).videos[video].seconds };
}

test("a late YouGlish response still restores the saved position without syncing zero", async t => {
  const trainer = await openSavedVideo(t);
  const { events, widgetCalls, writes, position } = trainer;
  events.onError({ code: 3 });
  events.onFetchDone({ totalResult: 1 });
  events.onVideoChange({ video, trackNumber: 0 });
  events.onCaptionChange(caption("first", undefined, "Please [[[tell me]]].", video));
  events.onPlayerReady();
  events.onPlayerStateChange({ state: 2 });
  await nextTurn();
  assert.equal(position(), 50);
  assert.deepEqual(writes, []);
  assert.equal(widgetCalls.fetch.length, 1);
  assert.equal(trainer.restoreBanner.hidden, false);
  events.onPlayerStateChange({ state: 1 });
  events.onCaptionChange(caption("timed", 10, "Next", video));
  assert.deepEqual(widgetCalls.move, [40]);
  events.onCaptionChange(caption("resumed", 50, "Resumed", video));
  await nextTurn();
  assert.equal(trainer.restoreBanner.hidden, true);
  assert.deepEqual(writes, [50]);
});

test("an untimed first caption cannot replace saved progress after a player failure", async t => {
  const { events, document, position, writes } = await openSavedVideo(t);
  events.onError({ code: 1 });
  events.onVideoChange({ video, trackNumber: 0 });
  events.onCaptionChange(caption("untimed", undefined, "Late caption", video));
  const win = document.defaultView;
  win.dispatchEvent(new win.Event("pagehide"));
  await nextTurn();
  assert.equal(position(), 50);
  assert.deepEqual(writes, []);
});

test("timeout is recoverable while other player errors still give immediate feedback", async t => {
  const trainer = await createTrainer({ autoPlayerReady: false });
  t.after(trainer.close);
  trainer.events.onError({ code: "3" });
  assert.equal(trainer.providerStatus.classList.contains("error"), false);
  trainer.events.onError({ code: 1 });
  assert.match(trainer.providerStatus.textContent, /Code: 1/);
  assert.equal(trainer.providerStatus.classList.contains("error"), true);
});
