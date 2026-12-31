import assert from "node:assert/strict";
import test from "node:test";
import { fromBase64Url, toBase64Url } from "../lib/base64-url.ts";

test("base64url preserves bytes, including values outside text and all tail sizes", () => {
  for (const size of [0, 1, 2, 3, 127, 256, 257]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => 255 - i);
    const encoded = Buffer.from(bytes).toString("base64url");
    assert.equal(toBase64Url(bytes), encoded);
    assert.deepEqual(fromBase64Url(encoded), bytes);
  }
});
