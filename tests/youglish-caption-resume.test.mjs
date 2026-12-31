import assert from "node:assert/strict";
import test from "node:test";
import { assertDeltas, caption, createTrainer } from "./helpers/trainer-harness.mjs";
import { signedInSession } from "./helpers/trainer-match.mjs";

test("cold Full Video keeps a non-blocking in-player banner until the saved position is confirmed", async t => {
  const trainer = await createTrainer({
    autoPlayerReady: false,
    fetchImpl: signedInSession,
    url: "https://listen-to-learn.test/trainer?fullVideo=1&video=w66ecIT-Xkk&query=display+query&restoreQuery=the+actual+match&resumeTime=400&language=english&accent=uk",
  });
  t.after(trainer.close);

  assert.ok(trainer.restoreBanner, "the video frame must expose a dedicated restore banner");
  assert.equal(trainer.restoreBanner.tagName, "OUTPUT");
  assert.equal(trainer.restoreBanner.getAttribute("role"), null);
  assert.equal(trainer.restoreBanner.getAttribute("aria-live"), "polite");
  assert.equal(trainer.restoreBanner.closest("#widgetFrame")?.id, "widgetFrame");
  assert.equal(trainer.restoreBanner.hidden, false);
  assert.equal(trainer.restoreBanner.textContent, "Restoring to 6:40…");

  trainer.events.onFetchDone({ totalResult: 1 });
  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });
  trainer.events.onCaptionChange(caption(
    "anchor",
    undefined,
    "That is [[[the actual match]]] in this video.",
    "w66ecIT-Xkk",
  ));
  trainer.events.onPlayerReady();
  trainer.events.onPlayerStateChange({ state: 1 });

  assert.equal(trainer.restoreBanner.hidden, false);
  assert.equal(trainer.restoreBanner.textContent, "Restoring to 6:40…");

  trainer.events.onCaptionChange(caption(
    "resumed",
    399.8,
    "The saved position is confirmed.",
    "w66ecIT-Xkk",
  ));

  assert.equal(trainer.restoreBanner.hidden, true);
  assert.equal(trainer.providerStatus.textContent, "Full video ready at 6:40.");
});

test("cold Full Video without saved progress does not pause its first caption", async t => {
  const trainer = await createTrainer({
    fetchImpl: signedInSession,
    url: "https://listen-to-learn.test/trainer?fullVideo=1&video=w66ecIT-Xkk&query=display+query&restoreQuery=the+actual+match&restoreAnchorTime=100&language=english&accent=uk",
  });
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });
  trainer.events.onCaptionChange(caption(
    "first",
    100,
    "That is [[[the actual match]]] in this video.",
    "w66ecIT-Xkk",
  ));

  assert.equal(trainer.widgetCalls.pause, 0);
});

test("cold Full Video keeps playing after a caption confirms the saved position", async t => {
  const trainer = await createTrainer({
    autoPlayerReady: false,
    requireReadyAndPlayingForMove: true,
    fetchImpl: signedInSession,
    url: "https://listen-to-learn.test/trainer?fullVideo=1&video=w66ecIT-Xkk&query=display+query&restoreQuery=the+actual+match&resumeCaption=mutable+last+caption&resumeTime=400&language=english&accent=uk",
  });
  t.after(trainer.close);

  assert.deepEqual(trainer.widgetCalls.fetch, [[
    "the actual match #w66ecIT-Xkk",
    "english",
    "uk",
  ]]);

  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });
  trainer.events.onCaptionChange(caption(
    "anchor",
    100,
    "That is [[[the actual match]]] in this video.",
    "w66ecIT-Xkk",
  ));

  assertDeltas(trainer.widgetCalls.droppedMove, []);
  assertDeltas(trainer.widgetCalls.move, []);
  assert.equal(trainer.widgetCalls.play, 0);

  trainer.events.onPlayerReady();

  assert.equal(trainer.widgetCalls.play, 1);
  assertDeltas(trainer.widgetCalls.move, []);

  trainer.events.onPlayerStateChange({ state: 3 });

  assert.equal(trainer.storedProgress("w66ecIT-Xkk"), null);

  trainer.events.onPlayerStateChange({ state: 1 });

  assertDeltas(trainer.widgetCalls.move, [300]);
  assert.equal(trainer.widgetCalls.pause, 0);

  trainer.events.onPlayerStateChange({ state: 3 });
  trainer.events.onPlayerStateChange({ state: 1 });

  assertDeltas(trainer.widgetCalls.move, [300]);

  trainer.events.onCaptionChange(caption(
    "anchor-after-ignored-move",
    100,
    "The provider ignored the first movement.",
    "w66ecIT-Xkk",
  ));

  assertDeltas(trainer.widgetCalls.move, [300, 300]);
  assert.equal(trainer.widgetCalls.pause, 0);

  trainer.events.onCaptionChange(caption(
    "resumed",
    400,
    "The mutable resumed caption.",
    "w66ecIT-Xkk",
  ));

  assertDeltas(trainer.widgetCalls.move, [300, 300]);
  assert.equal(trainer.widgetCalls.pause, 0);
});

test("cold Full Video stops retrying after three unconfirmed resume moves", async t => {
  const trainer = await createTrainer({
    fetchImpl: signedInSession,
    url: "https://listen-to-learn.test/trainer?fullVideo=1&video=w66ecIT-Xkk&query=display+query&restoreQuery=the+actual+match&resumeTime=400&language=english&accent=uk",
  });
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "w66ecIT-Xkk" });
  trainer.events.onCaptionChange(caption("anchor", 100, "Anchor", "w66ecIT-Xkk"));
  trainer.events.onPlayerStateChange({ state: 1 });

  trainer.events.onCaptionChange(caption("ignored-1", 100, "Ignored 1", "w66ecIT-Xkk"));
  trainer.events.onCaptionChange(caption("ignored-2", 100, "Ignored 2", "w66ecIT-Xkk"));
  trainer.events.onCaptionChange(caption("ignored-3", 100, "Ignored 3", "w66ecIT-Xkk"));
  trainer.events.onCaptionChange(caption("ignored-4", 100, "Ignored 4", "w66ecIT-Xkk"));

  assertDeltas(trainer.widgetCalls.move, [300, 300, 300]);
  assert.equal(trainer.restoreBanner.hidden, true);
  assert.match(trainer.providerStatus.textContent, /could not resume/i);
  assert.equal(trainer.storedProgress("w66ecIT-Xkk"), null);
});
