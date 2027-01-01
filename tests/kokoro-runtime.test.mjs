import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cacheName, readAsset, storeFiles, wasm, webSize } from "../lib/kokoro/browser.ts";
import { kokoroFiles, kokoroPath } from "../lib/kokoro/assets.ts";
import { cancelDownload, downloadModel, getModelState, releaseModel, removeModel, synthesize } from "../lib/kokoro/index.ts";
import { encodeSpeech, wav } from "../lib/kokoro/audio.ts";

test("Kokoro maps English phonemes to ONNX IDs, preserving sentences and dropping unsupported characters", () => {
  const spoken = [];
  const output = encodeSpeech("Hello. Hi!", sentence => {
    spoken.push(sentence);
    return sentence === "Hello." ? "həlˈO.🏠" : "hˈI!";
  });
  assert.deepEqual(spoken, ["Hello.", "Hi!"]);
  assert.deepEqual(output, [[50, 83, 54, 156, 31, 4], [50, 156, 25, 5]]);
  assert.throws(() => encodeSpeech("…", () => ""));
});

test("English phonemization receives plain spellings and spoken number signs", () => {
  const spoken = [];
  encodeSpeech("The naïve guest chose café #1, open 24/7.", sentence => {
    spoken.push(sentence);
    return "hˈI!";
  });
  assert.deepEqual(spoken, ["The naive guest chose cafe number 1, open 24/7."]);
});

test("long expanded phonemes are split without dropped words or style overflow", () => {
  const output = encodeSpeech("One.", () => "wˈʌn ".repeat(120) + "w".repeat(900));
  assert.ok(output.length > 10);
  assert.ok(output.every(ids => ids.length && ids.length <= 120));
  assert.equal(output.flat().filter(id => id === 65).length, 1020);
});

test("WAV encodes all progressive audio as little-endian 24 kHz mono signed samples", async () => {
  const result = wav([Float32Array.of(0, -1), Float32Array.of(.5, 1.5)]);
  const bytes = Buffer.from(await result.arrayBuffer());
  assert.equal(result.type, "audio/wav");
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
  assert.equal(bytes.readUInt16LE(22), 1);
  assert.equal(bytes.readUInt32LE(24), 24000);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.readUInt32LE(40), 8);
  assert.deepEqual([44, 46, 48, 50].map(i => bytes.readInt16LE(i)), [0, -32768, 16384, 32767]);
});

test("the browser download budget and checksum match the installed ONNX Runtime", () => {
  const bytes = readFileSync(new URL(import.meta.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm")));
  assert.equal(bytes.length, wasm.size);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), wasm.sha);
});

test("a corrupt cache entry is discarded without silently downloading a replacement", async t => {
  const location = globalThis.location;
  globalThis.location = { origin: "https://local.test" };
  t.after(() => {
    if (location) globalThis.location = location;
    else delete globalThis.location;
  });
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("Unrequested transfer"); });
  const file = { name: "model.000", size: 3, sha: createHash("sha256").update("abc").digest("hex") };
  const remove = t.mock.fn();
  const cache = { match: async () => new Response("abc"), delete: remove };
  assert.equal(Buffer.from(await readAsset(cache, file)).toString(), "abc");
  assert.equal(remove.mock.callCount(), 0);
  cache.match = async () => new Response("abd");
  await assert.rejects(readAsset(cache, file), /Missing speech file/);
  assert.equal(remove.mock.callCount(), 1);
  assert.equal(network.mock.callCount(), 0);
});

function replace(t, object, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(object, name);
  Object.defineProperty(object, name, { value, configurable: true });
  t.after(() => descriptor ? Object.defineProperty(object, name, descriptor) : delete object[name]);
}

function browserCache(t) {
  const origin = "https://local.test";
  replace(t, globalThis, "location", { origin });
  const urls = kokoroFiles.map(file => origin + kokoroPath + file.name + "?v=" + file.sha);
  const cache = {
    keys: async () => urls.map(url => ({ url })),
    put: t.mock.fn(async url => { urls.push(url); }),
  };
  replace(t, globalThis, "caches", { open: async name => {
    assert.equal(name, cacheName);
    return cache;
  } });
  return cache;
}

test("WASM and model downloads use the site's sign-in only on the same origin and reject redirects", async t => {
  const cache = browserCache(t);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const request = new Request(new URL(url, location.origin), options);
    requests.push([url, request.credentials, request.redirect]);
    return new Response(null, { status: 401 });
  });
  const install = () => storeFiles("/runtime.wasm", () => {});
  await assert.rejects(install(), /Speech download failed/);
  cache.keys = async () => [{ url: location.origin + kokoroPath + wasm.name + "?v=" + wasm.sha }];
  await assert.rejects(install(), /Speech download failed/);
  assert.deepEqual(requests, [
    ["/runtime.wasm", "same-origin", "error"],
    [kokoroPath + kokoroFiles[0].name, "same-origin", "error"],
  ]);
  assert.equal(cache.put.mock.callCount(), 0);
});

test("missing files resume once, honor bounded server retries and never transfer intact parts", async t => {
  const cache = browserCache(t);
  const bytes = readFileSync(new URL(import.meta.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm")));
  const replies = [429, 503, 200];
  const network = t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "/runtime.wasm");
    const status = replies.shift();
    return new Response(status === 200 ? bytes : null, { status, headers: { "Retry-After": "0" } });
  });
  const progress = [];
  await storeFiles("/runtime.wasm", bytes => progress.push(bytes));
  await storeFiles("/runtime.wasm", () => {});
  assert.deepEqual(progress, [webSize - wasm.size, webSize]);
  assert.equal(network.mock.callCount(), 3);
  assert.equal(cache.put.mock.callCount(), 1);
});

test("bad responses, oversized data, failed connections and quotas never commit a part", async t => {
  const cache = browserCache(t);
  let reply;
  const network = t.mock.method(globalThis, "fetch", async () => reply());
  const install = () => storeFiles("/runtime.wasm", () => {});
  for (const status of [429, 503, 500, 404, 206, 200]) {
    const before = network.mock.callCount();
    reply = () => new Response("wrong", { status, headers: { "Retry-After": "0" } });
    await assert.rejects(install());
    assert.equal(network.mock.callCount() - before, [429, 503].includes(status) ? 3 : 1);
  }
  for (const reason of [new TypeError("offline"), new DOMException("timeout", "TimeoutError")]) {
    reply = () => { throw reason; };
    await assert.rejects(install(), err => err === reason);
  }
  let cancelled = false;
  reply = () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(wasm.size + 1)); },
    cancel() { cancelled = true; },
    pull(controller) { if (!controller.desiredSize) return; controller.close(); },
  }, { highWaterMark: 0 }));
  await assert.rejects(install());
  assert.equal(cancelled, true);
  replace(t, navigator, "storage", { estimate: async () => ({ quota: 10, usage: 8 }) });
  await assert.rejects(install(), { name: "QuotaExceededError" });
  assert.equal(cache.put.mock.callCount(), 0);
});

function bridge(t) {
  const api = {
    state: async () => ({ native: true, ready: true, supported: true }),
    open: async () => "https://local.test/",
    run: async () => ({ pcm: "AACAPw==" }),
    release: t.mock.fn(async () => {}),
    cancel: t.mock.fn(async () => {}),
    remove: t.mock.fn(async () => {}),
    download: t.mock.fn(async () => {}),
  };
  replace(t, globalThis, "unmumbleKokoro", api);
  replace(t, globalThis, "Worker", class {
    postMessage() { this.onmessage({ data: { chunks: [[1], [2]] } }); }
    terminate() {}
  });
  t.after(releaseModel);
  return api;
}

const utterance = { text: "Hello. Hi!", voice: "af_heart", speed: 1 };

test("a stalled native chunk and rejection all release the session for retry", async t => {
  const api = bridge(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = api.run;
  api.run = () => new Promise(() => {});
  const result = synthesize(utterance);
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(synthesize(utterance), /already in progress/);
  t.mock.timers.tick(250000);
  await assert.rejects(result, { name: "TimeoutError" });
  assert.equal(api.release.mock.callCount(), 1);
  api.run = async () => { throw Error("ORT out of memory"); };
  await assert.rejects(synthesize(utterance), /out of memory/);
  api.run = run;
  assert.equal((await synthesize(utterance)).size, 48);
  t.mock.timers.tick(21000);
  assert.equal(api.release.mock.callCount(), 3);
});

test("worker start failures and manual cancellation can be retried without emitting late audio", async t => {
  const api = bridge(t);
  const Worker = globalThis.Worker;
  replace(t, globalThis, "Worker", class { constructor() { throw Error("unavailable"); } });
  await assert.rejects(synthesize(utterance), /unavailable/);
  Object.defineProperty(globalThis, "Worker", { value: Worker, configurable: true });
  const deferred = Promise.withResolvers();
  api.run = () => deferred.promise;
  const onChunk = t.mock.fn();
  const task = synthesize({ ...utterance, onChunk });
  await new Promise(resolve => setImmediate(resolve));
  const rejected = assert.rejects(task, { name: "AbortError" });
  await removeModel();
  deferred.resolve({ pcm: "AACAPw==" });
  await rejected;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(onChunk.mock.callCount(), 0);
  assert.equal(api.remove.mock.callCount(), 1);
});

test("a stuck bridge cannot strand the installer, while waiting for Wi-Fi remains cancellable", async t => {
  const api = bridge(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  api.state = () => new Promise(() => {});
  const state = getModelState();
  t.mock.timers.tick(20000);
  await assert.rejects(state, { name: "TimeoutError" });
  api.state = t.mock.fn(async () => ({ downloading: true, ready: false, waitingForWifi: true, loaded: 0 }));
  const transfer = downloadModel();
  const duplicate = downloadModel();
  const stopped = [transfer, duplicate].map(promise => assert.rejects(promise, { name: "AbortError" }));
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(9999);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.state.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.state.mock.callCount(), 2);
  t.mock.timers.tick(600000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.download.mock.callCount(), 1);
  assert.equal(api.cancel.mock.callCount(), 0);
  const cancelled = cancelDownload();
  t.mock.timers.tick(1000);
  await Promise.all([...stopped, cancelled]);
  assert.equal(api.cancel.mock.callCount(), 1);
});


test("temporary cache and bridge failures bubble up for Retry, unlike unavailable storage", async t => {
  replace(t, globalThis, "Worker", class {});
  const cache = browserCache(t);
  const storage = globalThis.caches;
  const open = storage.open;
  storage.open = async () => { throw new Error("temporary"); };
  await assert.rejects(getModelState(), /temporary/);
  storage.open = async () => { throw new DOMException("forbidden", "SecurityError"); };
  assert.equal((await getModelState()).supported, false);
  storage.open = open;
  const keys = cache.keys;
  cache.keys = async () => { throw Error("not readable"); };
  await assert.rejects(getModelState(), /not readable/);
  cache.keys = keys;
  assert.equal((await getModelState()).loaded, webSize - wasm.size);
});

test("interrupted native calls stop before sending the next segment", async t => {
  const api = bridge(t);
  const controller = new AbortController();
  const run = api.run = t.mock.fn(api.run);
  await assert.rejects(synthesize({
    ...utterance, signal: controller.signal, onChunk: () => controller.abort(),
  }), { name: "AbortError" });
  assert.equal(run.mock.callCount(), 1);
  assert.equal(api.release.mock.callCount(), 1);
});

test("a silent worker times out but a slow synthesis renews its deadline on each part", async t => {
  const api = bridge(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  api.state = async () => { throw Error("temporary"); };
  await assert.rejects(getModelState(), /temporary/);
  api.state = async () => ({ supported: true, ready: true });
  const worker = globalThis.Worker.prototype;
  const postMessage = worker.postMessage;
  worker.postMessage = () => {};
  const stuck = synthesize(utterance);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(240000);
  await assert.rejects(stuck, { name: "TimeoutError" });
  worker.postMessage = postMessage;
  api.run = () => new Promise(resolve => setTimeout(() => resolve({ pcm: "AACAPw==" }), 180000));
  const result = synthesize(utterance);
  for (let index = 0; index < 2; index++) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(180000);
  }
  assert.equal((await result).size, 48);
});
