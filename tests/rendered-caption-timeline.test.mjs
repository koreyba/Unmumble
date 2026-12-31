import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("caption timeline keeps opaque IDs ordered by timing and computes relative seeks", async () => {
  const source = await readFile(
    new URL("../public/caption-navigation.js", import.meta.url),
    "utf8",
  );
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox);
  const navigation = sandbox.window.UnmumbleCaptionNavigation;
  assert.ok(navigation);

  const first = navigation.upsert([], {
    videoId: "video-1",
    id: "opaque-b",
    raw: "second",
    text: "second",
    startTime: 12,
  }, 0, 10);
  const second = navigation.upsert(first.history, {
    videoId: "video-1",
    id: "opaque-a",
    raw: "first",
    text: "first",
    startTime: 10,
  }, first.nextSequence, 20);
  const duplicate = navigation.upsert(second.history, {
    videoId: "video-1",
    id: "opaque-b",
    raw: "second updated",
    text: "second updated",
    startTime: 12,
  }, second.nextSequence, 30);

  assert.deepEqual(duplicate.history.map(item => item.id), ["opaque-a", "opaque-b"]);
  assert.equal(duplicate.history.length, 2);
  assert.equal(duplicate.history[duplicate.index].text, "second updated");
  assert.equal(navigation.adjacent(duplicate.history, duplicate.index, -1, "video-1").id, "opaque-a");
  assert.equal(navigation.adjacent(duplicate.history, duplicate.index, 1, "video-1"), null);
  assert.equal(navigation.relativeSeekDelta(12, 13.5), 1.5);
  const moved = navigation.upsert(duplicate.history, {
    videoId: "video-1",
    id: "opaque-a",
    raw: "first moved",
    text: "first moved",
    startTime: 14,
  }, duplicate.nextSequence, 40);
  assert.deepEqual(moved.history.map(item => item.id), ["opaque-b", "opaque-a"]);
  assert.equal(moved.index, 1);
  assert.equal(navigation.adjacent(moved.history, moved.index, -1, "video-1").id, "opaque-b");
  assert.equal(navigation.adjacent(moved.history, moved.index, -1, "video-2"), null);
  assert.equal(navigation.finiteTime("not-a-time"), null);
  assert.equal(navigation.repeatSeekDelta(10, 12, 13), -3);
  assert.equal(navigation.repeatSeekDelta(10, 12, null), -2);
  assert.equal(navigation.repeatSeekDelta(10, null, 10.2), -0.5);
});

test("the first caption without timing is a replay target, not a zero-time seek", async () => {
  const source = await readFile(
    new URL("../public/caption-navigation.js", import.meta.url),
    "utf8",
  );
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox);
  const navigation = sandbox.window.UnmumbleCaptionNavigation;

  const first = navigation.upsert([], {
    videoId: "video-1",
    id: "opaque-first",
    raw: "first",
    text: "first",
    startTime: null,
    navigationMode: "replay",
  }, 0, 10);
  const second = navigation.upsert(first.history, {
    videoId: "video-1",
    id: "opaque-second",
    raw: "second",
    text: "second",
    startTime: 12,
    navigationMode: "seek",
  }, first.nextSequence, 20);

  const previous = navigation.adjacent(second.history, second.index, -1, "video-1");
  assert.equal(previous.id, "opaque-first");
  assert.equal(previous.startTime, null);
  assert.equal(navigation.isReplayTarget(previous), true);
  assert.equal(navigation.canNavigateTo(previous), true);
  assert.equal(navigation.canNavigateTo({ startTime: null }), false);
  assert.equal(navigation.finiteTime(null), null);
});

test("phrase navigation uses cached neighbors without waiting for a new caption event", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );
  const source = await readFile(
    new URL("../public/caption-navigation.js", import.meta.url),
    "utf8",
  );
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox);
  const navigation = sandbox.window.UnmumbleCaptionNavigation;
  const first = navigation.upsert([], {
    videoId: "video-1",
    id: "opaque-a",
    raw: "first",
    text: "first",
    startTime: 10,
  }, 0, 10);
  const second = navigation.upsert(first.history, {
    videoId: "video-1",
    id: "opaque-b",
    raw: "second",
    text: "second",
    startTime: 12,
  }, first.nextSequence, 20);
  const neighbors = navigation.neighbors(second.history, second.index, "video-1");

  assert.equal(neighbors.previous.id, "opaque-a");
  assert.equal(neighbors.next, null);
  assert.match(
    trainer,
    /captionNavigation\.neighbors\([\s\S]*?captionHistory,[\s\S]*?captionHistoryIndex,[\s\S]*?currentYouglishVideoId,[\s\S]*?activeCaptionSegmentId[\s\S]*?\)/,
  );
  assert.match(trainer, /captionTargetAvailable\(previousTarget, current\)/);
  assert.match(trainer, /captionTargetAvailable\(nextTarget, current\)/);
  const knownSeek = trainer.match(/function seekToKnownCaption\([\s\S]*?\n    function navigateCaption/)?.[0];
  assert.ok(knownSeek);
  assert.doesNotMatch(knownSeek, /waitForCaption/);
  assert.match(knownSeek, /renderCaption\(targetEntry\.raw\)/);
  assert.match(knownSeek, /captionNavigation\.isReplayTarget\(target\)/);
  assert.match(knownSeek, /widget\.replay\(\)/);
  assert.match(trainer, /resolvedTime === null \? "replay" : "seek"/);
});

test("saved YouGlish playback waits for onVideoChange before switching caption history", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );
  const savedPlayback = trainer.match(
    /function playSavedExample\([\s\S]*?\n    function fetchPhrase/,
  )?.[0];

  assert.ok(savedPlayback);
  assert.doesNotMatch(savedPlayback, /currentYouglishVideoId = example\.external_id/);
  assert.match(savedPlayback, /#\$\{example\.external_id\}/);
});
