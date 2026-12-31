import assert from "node:assert/strict";
import test from "node:test";
import { assertDeltas, caption, createTrainer } from "./helpers/trainer-harness.mjs";
import { signedInSession } from "./helpers/trainer-match.mjs";

test("cold Full Video plays past an untimed anchor and resumes from the next timed caption", async t => {
  const trainer = await createTrainer({
    fetchImpl: signedInSession,
    url: "https://listen-to-learn.test/trainer?fullVideo=1&video=w66ecIT-Xkk&query=display+query&restoreQuery=the+actual+match&resumeTime=470.57427815255215&language=english&accent=uk",
  });
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });
  trainer.events.onCaptionChange(caption(
    "anchor",
    undefined,
    "That is [[[the actual match]]] in this video.",
    "w66ecIT-Xkk",
  ));

  assert.equal(trainer.widgetCalls.play, 1);
  assert.deepEqual(trainer.widgetCalls.move, []);
  assert.equal(trainer.widgetCalls.pause, 0);

  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption(
    "first-timed-caption",
    469.02237007247925,
    "The first callback with provider timing.",
    "w66ecIT-Xkk",
  ));

  assertDeltas(trainer.widgetCalls.move, [1.5519080800729]);
});

test("cold Full Video waits for actual provider time instead of making an intermediate jump", async t => {
  const trainer = await createTrainer({
    autoPlayerReady: false,
    requireReadyAndPlayingForMove: true,
    fetchImpl: signedInSession,
    url: "https://listen-to-learn.test/trainer?fullVideo=1&video=w66ecIT-Xkk&query=display+query&restoreQuery=the+actual+match&restoreAnchorTime=2400&resumeTime=2580&language=english&accent=uk",
  });
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });
  trainer.events.onPlayerReady();

  assert.equal(trainer.widgetCalls.play, 1);
  assertDeltas(trainer.widgetCalls.move, []);

  trainer.events.onPlayerStateChange({ state: 1 });

  assertDeltas(trainer.widgetCalls.move, []);

  trainer.events.onCaptionChange(caption(
    "actual-provider-position",
    1020,
    "YouGlish opened another occurrence at 17:00.",
    "w66ecIT-Xkk",
  ));

  assertDeltas(trainer.widgetCalls.move, [1560]);

  trainer.events.onCaptionChange(caption(
    "saved-position",
    2580,
    "The saved position is confirmed at 43:00.",
    "w66ecIT-Xkk",
  ));

  assertDeltas(trainer.widgetCalls.move, [1560]);
});

test("cold Full Video waits for the expected video before requesting playback", async t => {
  const trainer = await createTrainer({
    fetchImpl: signedInSession,
    url: "https://listen-to-learn.test/trainer?fullVideo=1&video=w66ecIT-Xkk&query=display+query&restoreQuery=the+actual+match&restoreAnchorTime=2400&resumeTime=2580&language=english&accent=uk",
  });
  t.after(trainer.close);

  assert.equal(trainer.widgetCalls.play, 0);

  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });

  assert.equal(trainer.widgetCalls.play, 1);
  assertDeltas(trainer.widgetCalls.move, []);
});

test("cold Full Video restore rejects a provider result for another video", async t => {
  const trainer = await createTrainer({
    fetchImpl: signedInSession,
    url: "https://listen-to-learn.test/trainer?fullVideo=1&video=w66ecIT-Xkk&query=display+query&restoreQuery=the+actual+match&language=english&accent=uk",
  });
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "M7lc1UVf-VE" });

  assert.match(trainer.providerStatus.textContent, /could not restore the saved video/i);
  assert.deepEqual(trainer.widgetCalls.move, []);
});

test("cold Full Video replaces the restoring banner when the provider finds no result", async t => {
  const trainer = await createTrainer({
    fetchImpl: signedInSession,
    url: "https://listen-to-learn.test/trainer?fullVideo=1&video=w66ecIT-Xkk&query=display+query&restoreQuery=the+actual+match&resumeTime=400&language=english&accent=uk",
  });
  t.after(trainer.close);

  assert.equal(trainer.restoreBanner.hidden, false);

  trainer.events.onFetchDone({ totalResult: 0 });

  assert.equal(trainer.restoreBanner.hidden, true);
  assert.equal(trainer.providerStatus.classList.contains("error"), true);
  assert.match(trainer.providerStatus.textContent, /could not restore the saved video/i);
});
