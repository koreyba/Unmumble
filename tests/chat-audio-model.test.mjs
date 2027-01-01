import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { changeModel, inspectModel, installModel, modelSnapshot } from "../lib/chat-audio/model.ts";

const idle = {
  supported: true, native: true, ready: false, loaded: 0, total: 100,
  downloading: false, waitingForWifi: false,
};
const ready = { ...idle, ready: true, loaded: idle.total };

function bridge(t, state) {
  globalThis.unmumbleKokoro = { state: async () => state };
  t.after(() => { delete globalThis.unmumbleKokoro; });
  return globalThis.unmumbleKokoro;
}

for (const action of ["cancelDownload", "removeModel"]) {
  test(action + " refreshes the model even with an older inspection in progress", async t => {
    const previous = action === "removeModel" ? ready : { ...idle, downloading: true, waitingForWifi: true };
    const api = bridge(t, previous);
    await inspectModel();
    const old = Promise.withResolvers();
    api.state = () => old.promise;
    const before = inspectModel();
    await setImmediate();
    const current = Promise.withResolvers();
    api.cancel = api.remove = async () => { api.state = () => current.promise; };
    const change = changeModel(action);
    await setImmediate();
    old.resolve(previous);
    await before;
    const pending = inspectModel();
    current.resolve(idle);
    await change;
    assert.deepEqual(modelSnapshot(), idle);
    assert.deepEqual(await pending, idle);
  });
}

test("a failed installation clears its progress despite a delayed foreground check", async t => {
  const api = bridge(t, idle);
  await inspectModel();
  const old = Promise.withResolvers();
  api.state = () => old.promise;
  const before = inspectModel();
  await setImmediate();
  api.download = async () => {
    api.state = async () => idle;
    throw new Error("quota");
  };
  const rejected = assert.rejects(installModel(true), /quota/);
  await setImmediate();
  old.resolve(idle);
  await Promise.all([before, rejected]);
  assert.deepEqual(modelSnapshot(), idle);
});

test("a successful install hands off creation once, without waiting on a redundant state read", async t => {
  const api = bridge(t, idle);
  await inspectModel();
  const late = Promise.withResolvers();
  let reads = 0;
  api.download = async () => {
    api.state = async () => ++reads === 1 ? ready : late.promise;
  };
  const start = t.mock.fn();
  const install = installModel(true, start);
  await setImmediate();
  try {
    assert.deepEqual(modelSnapshot(), ready);
    assert.equal(start.mock.callCount(), 1);
    assert.equal(reads, 1);
  } finally {
    late.resolve(ready);
    await install;
  }
  assert.equal(start.mock.callCount(), 1);
});
