import test from "node:test";
import assert from "node:assert/strict";
import * as cache from "../lib/chat-audio/cache.ts";

const { expiredKeys, audioKey } = cache;

test("evict least recently played first above 50 MB and never extend the 30 day lifetime on replay", () => {
  const now = 40 * 86400000;
  const row = { size: 25_000_000, created: now };
  assert.deepEqual(expiredKeys([
    { ...row, key: "recent", played: 4 },
    { ...row, key: "early", played: 1 },
    { ...row, key: "expired", played: 6, created: now - 30 * 86400000 },
    { ...row, key: "other", played: 3 },
  ], now), ["expired", "early"]);
});

test("persistent audio keys are bounded to owner, chat, revision, voice and speed, without transcript", () => {
  const args = ["a", "c", "m", { voice: "af_heart", speed: 1, text: "Secret text." }];
  const key = audioKey(...args);
  assert.ok(!key.includes("Secret"));
  for (const [index, value] of [[0,"b"],[1,"d"],[2,"n"],[3,{ ...args[3], speed: 0.9 }],[3,{ ...args[3], voice: "bf_emma" }]]) {
    assert.notEqual(key, audioKey(...args.with(index, value)));
  }
});

// Count individual store operations. Browser journeys exercise real IndexedDB.
function storage(t) {
  const stores = { owner: new Map(), meta: new Map(), audio: new Map() };
  const ops = [];
  function request(result) {
    const req = { result: structuredClone(result) };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  }
  const db = {
    close() {},
    transaction(names, mode) {
      ops.push(mode);
      const tx = { objectStore(name) {
        assert.ok(names.includes(name));
        const store = stores[name];
        return {
          get(key) { ops.push(name + ".get"); return request(store.get(key)); },
          getAll() { ops.push(name + ".getAll"); return request([...store.values()]); },
          getAllKeys() { ops.push(name + ".getAllKeys"); return request([...store.keys()]); },
          put(value, key) { ops.push(name + ".put"); store.set(key, structuredClone(value)); },
          delete(key) { ops.push(name + ".delete"); store.delete(key); },
        };
      } };
      setImmediate(() => tx.oncomplete());
      return tx;
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open() {
    const open = { result: db };
    queueMicrotask(() => open.onsuccess());
    return open;
  } } });
  t.after(() => previous ? Object.defineProperty(globalThis, "indexedDB", previous) : delete globalThis.indexedDB);
  return { ...stores, ops };
}

test("loading legacy cached clips reads one key, only playback updates LRU and a stale error cannot hide a replacement", async t => {
  const { meta, audio, owner, ops } = storage(t);
  let now = 40 * 86_400_000;
  t.mock.method(Date, "now", () => now);
  const key = audioKey("a", "c", "one", { voice: "af_heart", speed: 1 });
  const original = new Blob(["clip"], { type: "audio/webm" });
  const entry = { account: "a", chat: "c", key, size: original.size, created: now, played: now };
  meta.set(key, entry);
  audio.set(key, original);
  await cache.audioSession("a");
  ops.length = 0;
  now += 1000;
  const clip = await cache.readAudio("a", key);
  assert.equal(clip.type, "audio/webm");
  assert.equal(cache.audioStatus(key), "available");
  assert.equal(cache.audioStatus("absent"), "missing");
  assert.deepEqual(ops.splice(0), ["readonly", "owner.get", "meta.get", "audio.get"]);
  assert.equal(meta.get(key).played, entry.played);
  await cache.markAudioPlayed("a", key, clip);
  assert.deepEqual(ops.splice(0), ["readwrite", "owner.get", "meta.get", "meta.put"]);
  assert.deepEqual(meta.get(key), { ...entry, played: now });
  cache.invalidateAudio("a", key, clip);
  assert.equal(cache.audioStatus(key), "unavailable");
  assert.equal(audio.get(key), original);
  assert.deepEqual(ops, []);
  await cache.saveAudio("a", "c", key, new Blob(["fresh"]), new AbortController().signal);
  now += 1000;
  cache.invalidateAudio("a", key, clip);
  await cache.markAudioPlayed("a", key, clip);
  assert.equal(cache.audioStatus(key), "available");
  assert.equal(meta.get(key).played, now - 1000);
  assert.equal(await (await cache.readAudio("a", key)).text(), "fresh");
  owner.set("current", "b");
  ops.length = 0;
  assert.equal(await cache.readAudio("a", key), undefined);
  assert.ok(!ops.includes("audio.get"));
  assert.equal(cache.audioStatus(key), "missing");
  await cache.audioSession(null);
});

test("a clip expiring while the chat is open is never loaded or renewed", async t => {
  const { ops } = storage(t);
  let now = 40 * 86_400_000;
  t.mock.method(Date, "now", () => now);
  await cache.audioSession("a");
  await cache.saveAudio("a", "c", "key", new Blob(["legacy"]), new AbortController().signal);
  const clip = await cache.readAudio("a", "key");
  ops.length = 0;
  now += 30 * 86_400_000;
  await cache.markAudioPlayed("a", "key", clip);
  assert.equal(await cache.readAudio("a", "key"), undefined);
  assert.equal(cache.audioStatus("key"), "missing");
  assert.ok(!ops.includes("audio.get"));
  assert.ok(!ops.includes("meta.put"));
  await cache.audioSession(null);
});

test("signing out invalidates an in-flight preload, even if its read transaction succeeds", async t => {
  const { audio } = storage(t);
  await cache.audioSession("a");
  await cache.saveAudio("a", "c", "key", new Blob(["clip"]), new AbortController().signal);
  const pending = cache.readAudio("a", "key");
  await cache.audioSession(null);
  assert.equal(await pending, undefined);
  assert.equal(cache.audioStatus("key"), "missing");
  assert.equal(audio.size, 0);
});
