import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer, liveTraceScenario, observeVideo } from "./helpers/trainer-harness.mjs";

test("a failed controlled Next does not leave caption navigation permanently busy", async t => {
  const trainer = await createTrainer({ playError: new Error("play rejected") });
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));

  trainer.controls.next.click();

  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("controlled Next survives provider state noise and restores the user's pause at its target", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);
  const liveRace = await liveTraceScenario("next-during-provider-state-race");

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);

  trainer.controls.playPause.click();
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));

  // A delayed callback from the Replay command must not overwrite the user's
  // explicit paused intent.
  trainer.events.onPlayerStateChange({ state: 1 });

  const playCountBeforeNext = trainer.widgetCalls.play;
  const pauseCountBeforeNext = trainer.widgetCalls.pause;
  trainer.controls.next.click();

  assert.equal(trainer.widgetCalls.play, playCountBeforeNext + 1);
  assert.equal(trainer.widgetCalls.pause, pauseCountBeforeNext);
  assert.doesNotMatch(trainer.controls.status.textContent, /Navigating/i);

  trainer.controls.next.click();
  assert.equal(trainer.widgetCalls.play, playCountBeforeNext + 1, "duplicate Next must be coalesced");

  const providerEvents = liveRace.events
    .slice(liveRace.events.findIndex(event => event.type === "ui.navigate") + 1)
    .filter(event => event.type === "playerState" || event.type === "caption");
  assert.deepEqual(
    providerEvents.filter(event => event.type === "playerState").slice(0, 3).map(event => event.state),
    [2, 3, 1],
  );
  for (const event of providerEvents) {
    if (event.type === "playerState") {
      trainer.events.onPlayerStateChange({ state: event.state });
      if (event.state === 2) {
        trainer.controls.next.click();
        assert.equal(
          trainer.widgetCalls.play,
          playCountBeforeNext + 1,
          "provider pause noise must not release the target intent",
        );
      }
    } else if (event.caption === "caption-2") {
      trainer.events.onCaptionChange(caption("a2", event.currentTime, "second"));
      break;
    }
  }

  assert.equal(trainer.widgetCalls.pause, pauseCountBeforeNext + 1);
  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);
});

test("controlled Next while playing waits for its target without playback command churn", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.events.onPlayerStateChange({ state: 1 });

  const playCountBeforeNext = trainer.widgetCalls.play;
  const pauseCountBeforeNext = trainer.widgetCalls.pause;
  trainer.controls.next.click();

  assert.equal(trainer.widgetCalls.play, playCountBeforeNext);
  assert.equal(trainer.widgetCalls.pause, pauseCountBeforeNext);

  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.events.onPlayerStateChange({ state: 3 });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("a2", 603, "second"));

  assert.equal(trainer.widgetCalls.pause, pauseCountBeforeNext);
  assert.equal(trainer.controls.previous.disabled, false);
  assert.equal(trainer.controls.next.disabled, true);
});

test("Replay stays available and cancels a controlled Next", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));
  trainer.controls.next.click();

  const replayCountBeforeCancel = trainer.widgetCalls.replay;
  assert.equal(trainer.controls.replay.disabled, false);

  trainer.controls.replay.click();

  assert.equal(trainer.widgetCalls.replay, replayCountBeforeCancel + 1);
  trainer.events.onCaptionChange(caption("a2", 603, "second"));
  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, false);
});

test("controlled Next times out instead of retaining a stale target forever", async t => {
  const trainer = await createTrainer({ controlledTimeoutMs: 5 });
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a1", undefined, "first"));

  trainer.controls.next.click();
  const playCountBeforeTimeout = trainer.widgetCalls.play;
  const pauseCountBeforeTimeout = trainer.widgetCalls.pause;
  await new Promise(resolve => setTimeout(resolve, 15));

  assert.equal(trainer.widgetCalls.pause, pauseCountBeforeTimeout + 1);
  trainer.controls.next.click();

  assert.equal(trainer.widgetCalls.play, playCountBeforeTimeout + 1);
});

test("switching video cancels controlled Next without pausing the new video", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);

  observeVideo(trainer, "video-a", [
    caption("a1", undefined, "first"),
    caption("a2", 603, "second"),
  ]);
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.controls.next.click();

  observeVideo(trainer, "video-b", [caption("b1", 120, "other first")]);

  assert.equal(trainer.widgetCalls.pause, 0);
  assert.equal(trainer.controls.previous.disabled, true);
  assert.equal(trainer.controls.next.disabled, true);
});
