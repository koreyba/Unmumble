import assert from "node:assert/strict";
import test from "node:test";
import * as chat from "../lib/ai-chat/contracts.ts";
import { hasJsonContentType, hasSameOrigin, readBoundedJsonObject } from "../lib/http/request.ts";

const request = (body, headers) => new Request("https://example.test/", {
  method: "POST", body, headers, duplex: "half",
});
const tooLarge = { ok: false, error: { code: "request_too_large", status: 413 } };

test("the chat contract exposes the same HTTP functions as other endpoints", () => {
  assert.equal(chat.readBoundedJsonObject, readBoundedJsonObject);
  assert.equal(chat.hasSameOrigin, hasSameOrigin);
});

test("accepts application/json with optional parameters but no other media types", () => {
  for (const [type, accepted] of [
    ["application/json", true],
    ["Application/JSON; charset=utf-8", true],
    ["application/json-patch+json", false],
    ["application/json ; charset=utf-8", false],
    ["text/plain", false],
  ]) {
    assert.equal(hasJsonContentType(request("{}", { "Content-Type": type })), accepted, type);
  }
});

test("the chat reader keeps its byte limit and rejects an oversized declaration before consuming the body", async () => {
  const body = "{}".padEnd(chat.AI_CHAT_LIMITS.bodyBytes, " ");
  assert.deepEqual(await readBoundedJsonObject(request(body)), { ok: true, value: {} });
  assert.deepEqual(await readBoundedJsonObject(request(body + " ")), tooLarge);
  const declared = request("{}", { "Content-Length": "4097" });
  assert.deepEqual(await readBoundedJsonObject(declared, 4096), tooLarge);
  assert.equal(declared.bodyUsed, false);
});

test("a split Unicode sequence is decoded once and invalid UTF-8 is rejected", async () => {
  const bytes = new TextEncoder().encode(JSON.stringify({ value: "🙂" }));
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  assert.deepEqual(await readBoundedJsonObject(request(stream), bytes.length), {
    ok: true, value: { value: "🙂" },
  });
  bytes[bytes.length - 3] = 0xff;
  assert.deepEqual(await readBoundedJsonObject(request(bytes)), {
    ok: false, error: { code: "invalid_json", status: 400 },
  });
});

test("exceeding the byte limit cancels the stream even if cleanup itself fails", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(4));
      controller.enqueue(new Uint8Array(1));
    },
    cancel() {
      cancelled = true;
      throw new Error("transport closed");
    },
  });
  assert.deepEqual(await readBoundedJsonObject(request(stream, { "Content-Length": "2" }), 4), tooLarge);
  assert.equal(cancelled, true);
});
