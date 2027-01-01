import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readAsset, wasm } from "../lib/kokoro/browser.ts";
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
