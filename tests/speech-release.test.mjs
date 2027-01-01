import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { kokoroFiles, kokoroDemos } from "../lib/kokoro/assets.ts";
import { speechAssets } from "../worker/speech-catalog.ts";
import { verifyFile } from "../scripts/speech-models.mjs";

test("the release includes intact TinyASR, FP32 chunks and only English resources", () => {
  const model = kokoroFiles.filter(file => file.name.startsWith("model."));
  assert.deepEqual(model.map(file => file.name), Array.from({ length: 39 }, (_, i) => "model." + String(i).padStart(3, "0")));
  assert.equal(model.reduce((total, file) => total + file.size, 0), 325532232);
  assert.ok(model.every(file => file.size <= 8 * 1024 * 1024));
  const voices = kokoroFiles.filter(file => /^[ab][fm]_\w+\.bin$/.test(file.name));
  assert.equal(voices.length, 28);
  assert.deepEqual(kokoroDemos.map(file => file.name), voices.map(file => file.name.replace(".bin", ".mp3")));
  assert.equal(kokoroFiles.length, 39 + 28 + 10);
  assert.equal(speechAssets.size, 41 + kokoroFiles.length + kokoroDemos.length);
  for (const [path, { file, key }] of speechAssets) {
    assert.ok(path.startsWith("/tinyasr/v10/assets/") || path.startsWith("/kokoro/v1/assets/"));
    assert.ok(path.endsWith("/" + file.name));
    assert.match(file.sha, /^[a-f0-9]{64}$/);
    assert.ok(key.endsWith(file.sha));
  }
});

test("publication fails on the wrong length or digest, including local cached files", async () => {
  const path = new URL(import.meta.url);
  const bytes = await readFile(path);
  const file = { name: "fixture", sha: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
  await verifyFile(path, file);
  await assert.rejects(verifyFile(path, { ...file, size: 2 }), /length/);
  await assert.rejects(verifyFile(path, { ...file, sha: "0".repeat(64) }), /digest/);
});


test("offline release fixtures match every voice preview", async () => {
  for (const file of kokoroDemos) await verifyFile(new URL("../scripts/kokoro-demos/" + file.name, import.meta.url), file);
});

test("build fixtures survive a missing GitHub release and reject corrupt mirror bytes", async t => {
  const { fetchTinyAsr } = await import("../scripts/speech-models.mjs");
  const fixture = Buffer.from("pinned");
  const file = { name: "fr-de", sha: createHash("sha256").update(fixture).digest("hex"), size: fixture.length };
  let fail = false;
  const calls = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers, undefined);
    if (url.startsWith("https://raw.githubusercontent.com/")) return new Response(null, { status: 404 });
    assert.equal(url, "https://unmumble.online/tinyasr/v10/assets/fr-de");
    return new Response(fail ? "broken" : fixture);
  });
  assert.deepEqual(await fetchTinyAsr(file), fixture);
  fail = true;
  await assert.rejects(fetchTinyAsr(file), /TinyASR/);
  assert.equal(calls.mock.calls.length, 4);
});
