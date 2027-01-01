import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { enqueueSpeech } from "../lib/chat-audio/queue.ts";

const noop = () => {};
const listeners = signal => getEventListeners(signal, "abort").length;

test("speech requests run one at a time in arrival order, including after a failure", async () => {
  const { signal } = new AbortController();
  const gate = Promise.withResolvers();
  const events = [];
  let active = 0;
  const run = name => enqueueSpeech(signal, async () => {
    assert.equal(active++, 0);
    events.push(name);
    try {
      if (name === "first") await gate.promise;
      if (name === "second") throw new Error("model unavailable");
      return name;
    } finally { active--; }
  }, () => events.push("queued " + name));
  const jobs = [run("first"), run("second"), run("third")];
  assert.deepEqual(events, ["first", "queued second", "queued third"]);
  gate.resolve();
  const [first, second, third] = await Promise.allSettled(jobs);
  assert.equal(first.value, "first");
  assert.match(second.reason.message, /model unavailable/);
  assert.equal(third.value, "third");
  assert.deepEqual(events.slice(3), ["second", "third"]);
  assert.equal(listeners(signal), 0);
});

test("cancelled waiters reject before the active engine finishes and never start", async () => {
  const gate = Promise.withResolvers();
  const first = enqueueSpeech(new AbortController().signal, () => gate.promise, noop);
  const controller = new AbortController();
  const skipped = enqueueSpeech(controller.signal, assert.fail, noop);
  assert.equal(listeners(controller.signal), 1);
  controller.abort();
  await assert.rejects(skipped, { name: "AbortError" });
  assert.equal(listeners(controller.signal), 0);
  await assert.rejects(enqueueSpeech(controller.signal, assert.fail, assert.fail), { name: "AbortError" });
  gate.resolve();
  await first;
  assert.equal(await enqueueSpeech(new AbortController().signal, async () => 1, assert.fail), 1);
});

test("aborting active speech waits for engine cleanup, even when the next request fails immediately", async () => {
  const controller = new AbortController();
  const gate = Promise.withResolvers();
  const { signal } = new AbortController();
  let started = false;
  const first = enqueueSpeech(controller.signal, () => gate.promise, noop);
  const second = enqueueSpeech(signal, () => { started = true; throw new Error("startup"); }, noop);
  controller.abort();
  await Promise.resolve();
  assert.equal(started, false);
  gate.resolve();
  await assert.rejects(first, { name: "AbortError" });
  await assert.rejects(second, /startup/);
  assert.equal(started, true);
  assert.equal(listeners(signal), 0);
  assert.equal(await enqueueSpeech(signal, async () => 2, assert.fail), 2);
});

test("failed queue updates and cancellation during handoff do not block later requests", async () => {
  const { signal } = new AbortController();
  const gate = Promise.withResolvers();
  const first = enqueueSpeech(signal, () => gate.promise, noop);
  await assert.rejects(enqueueSpeech(signal, assert.fail, () => { throw new Error("queued"); }), /queued/);
  assert.equal(listeners(signal), 0);
  const controller = new AbortController();
  const next = enqueueSpeech(controller.signal, assert.fail, noop);
  const last = enqueueSpeech(signal, async () => "ready", noop);
  gate.resolve();
  queueMicrotask(() => controller.abort());
  await first;
  await assert.rejects(next, { name: "AbortError" });
  assert.equal(await last, "ready");
  assert.equal(listeners(controller.signal), 0);
  assert.equal(listeners(signal), 0);
});
