import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { kokoroPath } from "../lib/kokoro/assets.ts";
import { createKokoroFixture } from "../scripts/kokoro-fixture.mjs";

function stage(t) {
  const directory = mkdtempSync(join(tmpdir(), "kokoro-fixture-"));
  t.after(() => rmSync(directory, { recursive: true }));
  writeFileSync(join(directory, "model.000"), "abc");
  writeFileSync(join(directory, "older.js"), "previous build");
  const files = [{ name: "model.000", size: 3 }];
  return { directory, files };
}

for (const mode of ["web", "serve"]) {
  test("Kokoro fixture streams only the current " + mode + " resources", async t => {
    const { directory, files } = stage(t);
    const output = [
      { fileName: "speech.js", code: "export {}" },
      { fileName: "assets/worker.js", source: "worker" },
      { fileName: "assets/ort.wasm", source: Uint8Array.of(0, 97, 115, 109) },
      { fileName: "page.css", source: "body{}" },
    ];
    mkdirSync(join(directory, "assets"));
    for (const file of output) writeFileSync(join(directory, file.fileName), file.source ?? file.code);
    const web = mode === "web" ? { directory, output } : undefined;
    const { server, requests } = createKokoroFixture({ directory, files, web });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const get = path => fetch("http://127.0.0.1:" + server.address().port + path);

    const chunk = await get(kokoroPath + "model.000");
    assert.equal(chunk.headers.get("content-length"), "3");
    assert.equal(await chunk.text(), "abc");
    const published = [kokoroPath + "model.000"];
    assert.equal((await get("/")).status, web ? 200 : 404);
    for (const file of output) {
      const response = await get("/" + file.fileName);
      if (!web || file.fileName === "page.css") {
        assert.equal(response.status, 404);
        continue;
      }
      published.push("/" + file.fileName);
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(file.source ?? file.code));
    }
    assert.equal((await get("/older.js")).status, 404);
    assert.equal((await get(kokoroPath + "missing.bin")).status, 404);
    assert.deepEqual(requests, published);
  });
}

test("Kokoro fixture checks declared lengths before opening the server", t => {
  const options = stage(t);
  options.files[0].size++;
  assert.throws(() => createKokoroFixture(options), /model\.000/);
});
