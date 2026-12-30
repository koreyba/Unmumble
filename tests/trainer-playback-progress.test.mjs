import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer, nextTurn } from "./helpers/trainer-harness.mjs";

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const video = "example0001";
const phrase = "https://listen-to-learn.test/trainer?phrase=figure+out&phraseId=p1";
const saved = phrase + "&fullVideo=1&video=" + video + "&query=figure+out&restoreQuery=figure+out";
const match = caption("yes", 10, "Can you [[[figure out]]] the answer?", video);

async function open(t, { url = phrase, accountId = "listener", firstFailure } = {}) {
  const writes = [];
  const trainer = await createTrainer({
    url,
    fetchImpl: async (path, init) => {
      if (path === "/api/session") return Response.json({ user: accountId ? { id: accountId } : null });
      if (path === "/api/progress/playback") {
        writes.push({ method: init.method, ...JSON.parse(init.body) });
        if (writes.length === 1 && firstFailure === "offline") throw new Error("offline");
        if (writes.length === 1 && firstFailure === "unavailable") return new Response(null, { status: 503 });
        return new Response(null, { status: 204 });
      }
      if (path.startsWith("https://api.tatoeba.org/")) {
        return Response.json({ data: [{ id: 2, text: "Figure out why.", audios: [{ id: 8 }] }] });
      }
      return Response.json({ phrases: [{ id: "p1", text: "figure out", status: "pick" }], examples: [], videos: [] });
    },
  });
  t.after(trainer.close);
  return { ...trainer, writes };
}

test("a matching caption needs real playback, and repeated play only credits the card once", async t => {
  const { events, writes } = await open(t);
  events.onVideoChange({ video });
  events.onCaptionChange(match);
  events.onPlayerStateChange({ state: 3 });
  events.onPlayerStateChange({ state: 2 });
  assert.deepEqual(writes, []);
  events.onPlayerStateChange({ state: 1 });
  events.onPlayerStateChange({ state: 2 });
  events.onPlayerStateChange({ state: 1 });
  events.onCaptionChange(match);
  assert.deepEqual(writes, [{ method: "POST", accountId: "listener", timeZone, phraseId: "p1" }]);
});

test("a rejected clip, stale caption and failed progress request never interfere with playback", async t => {
  const { events, writes, controls, scriptErrors } = await open(t, { firstFailure: "offline" });
  events.onVideoChange({ video: "example0002" });
  events.onPlayerStateChange({ state: 1 });
  events.onCaptionChange(caption("no", 4, "A [[[figure]]] in the distance."));
  events.onVideoChange({ video });
  events.onCaptionChange(match);
  assert.deepEqual(writes, []);
  events.onPlayerStateChange({ state: 1 });
  events.onCaptionChange(caption("next", 16, "Next sentence."));
  await nextTurn();
  assert.equal(writes.length, 1);
  assert.match(controls.captionText.textContent, /Next sentence/);
  assert.deepEqual(scriptErrors, []);
});

for (const firstFailure of ["offline", "unavailable"]) {
  test(`playback progress retries after ${firstFailure} on a new play, never on every caption`, async t => {
    const { events, writes } = await open(t, { firstFailure, url: saved });
    events.onVideoChange({ video });
    events.onPlayerStateChange({ state: 1 });
    await nextTurn();
    events.onCaptionChange(match);
    events.onCaptionChange(caption("next", 16, "Next sentence.", video));
    events.onPlayerStateChange({ state: 1 });
    assert.equal(writes.length, 1);
    events.onPlayerStateChange({ state: 2 });
    events.onPlayerStateChange({ state: 1 });
    await nextTurn();
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1], { method: "POST", accountId: "listener", timeZone, videoId: video });
    events.onPlayerStateChange({ state: 2 });
    events.onPlayerStateChange({ state: 1 });
    assert.equal(writes.length, 2);
  });
}

test("video starts count separately, only on the confirmed video after restoring playback", async t => {
  const { events, writes, widgetCalls } = await open(t, { url: saved + "&resumeTime=50" });
  events.onPlayerStateChange({ state: 1 });
  events.onVideoChange({ video });
  events.onCaptionChange(match);
  events.onPlayerStateChange({ state: 1 });
  assert.deepEqual(widgetCalls.move, [40]);
  assert.deepEqual(writes, []);
  events.onCaptionChange(caption("resumed", 50, "Resumed.", video));
  events.onPlayerStateChange({ state: 1 });
  assert.deepEqual(writes, [{ method: "POST", accountId: "listener", timeZone, videoId: video }]);
});

test("a wrong saved video and guest or demo playback do not earn credit", async t => {
  const wrong = await open(t, { url: saved });
  wrong.events.onVideoChange({ video: "example0002" });
  wrong.events.onPlayerStateChange({ state: 1 });
  assert.deepEqual(wrong.writes, []);
  for (const accountId of [null, "demo:play-shared"]) {
    const { events, writes } = await open(t, { accountId });
    events.onVideoChange({ video });
    events.onPlayerStateChange({ state: 1 });
    events.onCaptionChange(match);
    assert.deepEqual(writes, []);
  }
});

test("Tatoeba credits the card on playing, not on loading or a play request", async t => {
  const { controls, document, writes } = await open(t);
  controls.source("tatoeba").click();
  await nextTurn();
  const audio = document.getElementById("tatoebaAudio");
  const fire = name => audio.dispatchEvent(new document.defaultView.Event(name));
  fire("loadedmetadata");
  fire("play");
  assert.deepEqual(writes, []);
  fire("playing");
  fire("playing");
  assert.deepEqual(writes, [{ method: "POST", accountId: "listener", timeZone, phraseId: "p1" }]);
});

test("playing a free search counts a listening day without sending its words", async t => {
  const { events, writes } = await open(t, { url: "https://listen-to-learn.test/trainer?phrase=outdoors" });
  events.onVideoChange({ video });
  events.onCaptionChange(caption("heard", 2, "I love the [[[outdoors]]].", video));
  assert.deepEqual(writes, []);
  events.onPlayerStateChange({ state: 1 });
  assert.deepEqual(writes, [{ method: "POST", accountId: "listener", timeZone, listened: true }]);
});
