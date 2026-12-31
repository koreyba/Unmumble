import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer, observeVideo } from "./helpers/trainer-harness.mjs";

test("local caption traces capture commands and state without retaining provider text or IDs", async t => {
  const trainer = await createTrainer({ trace: true });
  t.after(trainer.close);

  observeVideo(trainer, "sensitive-video-id", [
    caption("sensitive-caption-a", undefined, "private first caption words"),
    caption("sensitive-caption-b", 603, "private second caption words"),
  ]);
  trainer.controls.previous.click();

  const trace = trainer.trace();
  const serialized = JSON.stringify(trace);
  const eventTypes = trace.events.map(event => event.type);

  assert.equal(trace.version, "listen-to-learn.youglish-caption-trace/v1");
  assert.ok(eventTypes.includes("widget.video"));
  assert.ok(eventTypes.includes("widget.caption-applied"));
  assert.ok(eventTypes.includes("ui.caption-navigation"));
  assert.ok(eventTypes.includes("widget.command"));
  assert.doesNotMatch(serialized, /sensitive-video-id/);
  assert.doesNotMatch(serialized, /sensitive-caption/);
  assert.doesNotMatch(serialized, /private .* caption words/);
});

test("sanitized caption traces can be enabled on the branch preview", async t => {
  const trainer = await createTrainer({
    url: "https://feature-youglish-video-restore-anchor-unmumble-preview.koreybadenis.workers.dev/trainer?phrase=test&phraseId=phrase-1&captionTrace=1",
  });
  t.after(trainer.close);

  observeVideo(trainer, "sensitive-video-id", [
    caption("sensitive-caption", 603, "private caption words"),
  ]);

  const trace = trainer.trace();
  assert.equal(trace.version, "listen-to-learn.youglish-caption-trace/v1");
  assert.doesNotMatch(JSON.stringify(trace), /sensitive|private caption words/);
});

test("caption traces remain disabled on production even with the opt-in parameter", async t => {
  const trainer = await createTrainer({
    url: "https://unmumble.online/trainer?phrase=test&phraseId=phrase-1&captionTrace=1",
  });
  t.after(trainer.close);

  observeVideo(trainer, "video-id", [caption("caption-id", 603, "caption words")]);

  assert.deepEqual(trainer.trace(), {});
});

test("local caption traces record CaptionConsumed even when Repeat is off", async t => {
  const trainer = await createTrainer({ trace: true });
  t.after(trainer.close);

  observeVideo(trainer, "sensitive-video-id", [
    caption("sensitive-caption-a", undefined, "private first caption words"),
  ]);
  trainer.events.onCaptionConsumed({ id: "sensitive-caption-a" });

  const trace = trainer.trace();
  const consumed = trace.events.find(event => event.type === "widget.caption-consumed");
  assert.equal(consumed.caption, "caption-1");
  assert.doesNotMatch(JSON.stringify(consumed), /sensitive-caption|private first/);
});

test("local caption traces record playback speed for media-time measurements", async t => {
  const trainer = await createTrainer({ trace: true });
  t.after(trainer.close);

  trainer.events.onSpeedChange({ speed: 0.75 });

  const speedEvent = trainer.trace().events.find(event => event.type === "widget.speed");
  assert.equal(speedEvent.speed, 0.75);
  assert.equal(speedEvent.state.speed, 0.75);
});

test("local trace exposes the learned edge without provider caption content", async t => {
  const trainer = await createTrainer({ trace: true });
  t.after(trainer.close);

  trainer.events.onVideoChange({ trackNumber: 0, video: "private-video" });
  trainer.events.onPlayerStateChange({ state: 1 });
  trainer.events.onCaptionChange(caption("private-a", undefined, "secret first"));
  trainer.advanceTime(4_000);
  trainer.events.onCaptionChange(caption("private-b", 603, "secret second"));

  const trace = trainer.trace();
  const applied = trace.events.filter(event => event.type === "widget.caption-applied").at(-1);

  assert.equal(applied.state.history[0].nextOffsetSeconds, 4);
  assert.doesNotMatch(JSON.stringify(applied), /private-|secret/);
});
