/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { speechAssets } from "../../worker/speech-catalog";
import worker from "../../worker/index";

vi.mock("vinext/server/app-router-entry", () => ({ default: { fetch: () => new Response("app") } }));
const voice = "/kokoro/v1/assets/af_heart.bin";
const demo = "/kokoro/v1/assets/af_heart.mp3";
const pack = "/tinyasr/v10/assets/tinyasr.wasm";
const limit = vi.fn();
const today = () => new Date().toISOString().slice(0, 10);
const bindings = { ...env, SPEECH_MODEL_STAGE: "preview" as const, SPEECH_MODEL_RATE_LIMITER: { limit } };

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM speech_model_quota").run();
  limit.mockReset().mockResolvedValue({ success: true });
});

async function fixture(path: string) {
  const { key, file } = speechAssets.get(path)!;
  await env.SPEECH_MODELS.put(key, new Uint8Array(file.size).fill(17));
  return { key, file };
}

async function send(host: string, path: string, init?: RequestInit, config = bindings) {
  const context = createExecutionContext();
  const response = await worker.fetch(new Request("https://" + host + ".example.test" + path, init), config, context);
  const bytes = new Uint8Array(await response.arrayBuffer());
  await waitOnExecutionContext(context);
  return { response, bytes };
}

function reads(family = "kokoro") {
  return env.DB.prepare("SELECT reads FROM speech_model_quota WHERE day = ?").bind(family + ":" + today()).first("reads");
}

it("streams a full object once and shares the cached bytes across query strings and credentials", async () => {
  const { file, key } = await fixture(voice);
  const { response, bytes } = await send("cached", voice + "?arbitrary=1", { headers: { Cookie: "test=1" } });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("immutable");
  expect(response.headers.get("etag")).toBe('"' + file.sha + '"');
  expect(response.headers.get("content-length")).toBe(String(file.size));
  expect(bytes.byteLength).toBe(file.size);
  await env.SPEECH_MODELS.delete(key);
  const cached = await send("cached", voice + "?different=2");
  expect(cached.response.status).toBe(200);
  expect(cached.bytes.byteLength).toBe(file.size);
  expect(await reads()).toBe(1);
});

it("resumes a single range and keeps invalid ranges, HEAD, CORS and 304 out of storage", async () => {
  const { file } = await fixture(pack);
  const host = "ranges";
  expect((await send(host, pack, { method: "OPTIONS" })).response.status).toBe(204);
  const head = await send(host, pack, { method: "HEAD" });
  expect(head.bytes.length).toBe(0);
  expect((await send(host, pack, { headers: { "If-None-Match": head.response.headers.get("etag")! } })).response.status).toBe(304);
  for (const range of ["bytes=8-5", "bytes=-0", "bytes=0-5,10-12", "bytes=" + file.size + "-"]) {
    expect((await send(host, pack, { headers: { range } })).response.status).toBe(416);
  }
  expect(await reads("tinyasr")).toBeNull();
  const partial = await send(host, pack, { headers: { range: "bytes=15-17" } });
  expect(partial.response.status).toBe(206);
  expect(partial.response.headers.get("content-range")).toBe("bytes 15-17/" + file.size);
  expect(partial.bytes).toEqual(new Uint8Array([17, 17, 17]));
  expect(await reads("tinyasr")).toBe(1);
  const full = await send(host, pack);
  expect(full.bytes.length).toBe(file.size);
  const cached = await send(host, pack, { headers: { range: "bytes=-2" } });
  expect(cached.response.status).toBe(206);
  expect(cached.bytes.length).toBe(2);
  expect(await reads("tinyasr")).toBe(2);
});

it("reserves the final slot atomically, retaining separate daily capacity for dictation", async () => {
  await fixture(voice);
  await fixture(pack);
  await env.DB.prepare("INSERT INTO speech_model_quota VALUES (?, 3999)").bind("kokoro:" + today()).run();
  const calls = await Promise.all(["a", "b"].map(host => send(host, voice, { headers: { range: "bytes=0-2" } })));
  expect(calls.map(call => call.response.status).sort()).toEqual([206, 429]);
  expect(await reads()).toBe(4000);
  expect((await send("separate", pack)).response.status).toBe(200);
  expect(await reads("tinyasr")).toBe(1);
});

it("fails closed on unavailable storage, quota or rate limits", async () => {
  const { key } = await fixture(voice);
  limit.mockResolvedValueOnce({ success: false });
  const denied = await send("fail", voice);
  expect(denied.response.status).toBe(429);
  expect(denied.response.headers.get("retry-after")).toBe("60");
  expect(await reads()).toBeNull();
  const config = { ...bindings, DB: {} as D1Database };
  expect((await send("fail", voice, {}, config)).response.status).toBe(503);
  await env.SPEECH_MODELS.put(key, "corrupt");
  const bad = await send("fail", voice);
  expect(bad.response.status).toBe(503);
  expect(bad.response.headers.get("cache-control")).toBe("no-store");
  await env.SPEECH_MODELS.delete(key);
  expect((await send("fail", voice)).response.status).toBe(503);
  expect(await reads()).toBe(2);
});

it("keeps complete bytes=0- demo requests cacheable, even for an actual audio element", async () => {
  const { file, key } = await fixture(demo);
  const init = { headers: { range: "bytes=0-" } };
  const full = await send("mp3", demo, init);
  expect(full.response.status).toBe(206);
  expect(full.response.headers.get("content-type")).toBe("audio/mpeg");
  expect(full.response.headers.get("content-range")).toBe("bytes 0-" + (file.size - 1) + "/" + file.size);
  await env.SPEECH_MODELS.delete(key);
  expect((await send("mp3", demo, init)).bytes.length).toBe(file.size);
  expect((await send("mp3", demo)).response.status).toBe(200);
  expect(await reads()).toBe(1);
});

it("warms the full MP3 on a two-byte probe and serves playback and seeks from the same cache entry", async () => {
  const { file, key } = speechAssets.get(demo)!;
  const clip = Uint8Array.from({ length: file.size }, (_, i) => i % 251);
  await env.SPEECH_MODELS.put(key, clip);
  const etag = '"' + file.sha + '"';
  // The next range can arrive immediately, without waiting for background jobs.
  const contexts = [];
  for (const [range, start, end] of [
    ["bytes=0-1", 0, 1],
    ["bytes=2-", 2, file.size - 1],
    ["bytes=-3", file.size - 3, file.size - 1],
  ] as const) {
    const context = createExecutionContext();
    contexts.push(context);
    const request = new Request("https://probe.example.test" + demo, { headers: { range, "If-Range": etag } });
    const response = await worker.fetch(request, bindings, context);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(response.status).toBe(206);
    expect(response.headers.get("etag")).toBe(etag);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-length")).toBe(String(end - start + 1));
    expect(response.headers.get("content-range")).toBe("bytes " + start + "-" + end + "/" + file.size);
    expect(bytes).toEqual(clip.subarray(start, end + 1));
  }
  const full = await send("probe", demo);
  for (const context of contexts) await waitOnExecutionContext(context);
  expect(full.response.status).toBe(200);
  expect(full.response.headers.has("content-range")).toBe(false);
  expect(full.bytes).toEqual(clip);
  expect(await reads()).toBe(1);
  expect(limit).toHaveBeenCalledTimes(1);
});

it("keeps the requested MP3 slice even when the cache write fails", async () => {
  const { file, key } = speechAssets.get(demo)!;
  const clip = new Uint8Array(file.size);
  clip.set([8, 9, 10], 8);
  await env.SPEECH_MODELS.put(key, clip);
  const put = vi.fn().mockRejectedValue(new Error("Cache write error"));
  const open = vi.spyOn(caches, "open").mockResolvedValueOnce({ match: async () => undefined, put } as unknown as Cache);
  try {
    const { response, bytes } = await send("mp3-error", demo, { headers: { range: "bytes=8-10" } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 8-10/" + file.size);
    expect(bytes).toEqual(new Uint8Array([8, 9, 10]));
    expect(await reads()).toBe(1);
    expect(put).toHaveBeenCalledTimes(1);
  } finally { open.mockRestore(); }
});

it.each(["/kokoro/v1/assets/model.000", "/tinyasr/v10/assets/en-ru-uk"])(
  "reads only the requested bytes when resuming an uncached model part %s", async path => {
    const { key, file } = speechAssets.get(path)!;
    const get = vi.fn(async () => ({ size: file.size, body: new Response(new Uint8Array([1, 2])).body }));
    const config = { ...bindings, SPEECH_MODELS: { get } as unknown as R2Bucket };
    const { response, bytes } = await send("resume", path, { headers: { range: "bytes=-2" } }, config);
    expect(response.status).toBe(206);
    expect(bytes).toEqual(new Uint8Array([1, 2]));
    expect(get).toHaveBeenCalledExactlyOnceWith(key, { range: { offset: file.size - 2, length: 2 } });
  },
);

it("reports each daily warning once as the counter crosses it", async () => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    await fixture(voice);
    for (const percent of [70, 85, 95, 100]) {
      const current = 4000 * percent / 100;
      await env.DB.prepare("INSERT OR REPLACE INTO speech_model_quota VALUES (?, ?)").bind("kokoro:" + today(), current - 1).run();
      const request = () => send("metrics", voice, { headers: { range: "bytes=0-1" } });
      await request();
      await request();
      expect(log).toHaveBeenLastCalledWith({
        event: "speech_model_quota", day: today(), stage: "preview", family: "kokoro", percent, reads: current, max: 4000,
      });
    }
    expect(log).toHaveBeenCalledTimes(4);
  } finally {
    log.mockRestore();
  }
});

it("streams a known-size object without allocating another block beyond its end", async () => {
  const { file } = speechAssets.get(voice)!;
  const body = new Response(new Uint8Array(file.size).fill(17)).body!;
  const reader = body.getReader({ mode: "byob" }) as ReadableStreamBYOBReader & {
    readAtLeast(n: number, block: Uint8Array): Promise<ReadableStreamReadResult<Uint8Array>>;
  };
  const read = reader.readAtLeast.bind(reader);
  let allocated = 0;
  vi.spyOn(reader, "readAtLeast").mockImplementation((size, block) => {
    allocated += block.byteLength;
    return read(size, block);
  });
  const source = { size: file.size, body: { getReader: () => reader } };
  const bucket = { get: async () => source } as unknown as R2Bucket;
  const { response, bytes } = await send("allocation", voice, {}, { ...bindings, SPEECH_MODELS: bucket });
  expect(response.status).toBe(200);
  expect(bytes.byteLength).toBe(file.size);
  expect(allocated).toBe(file.size);
});

it("repairs a stale cached variant instead of serving it as an immutable release", async () => {
  const { file } = await fixture(voice);
  const key = new Request("https://stale.example.test" + voice + "?sha=" + file.sha);
  const cache = await caches.open("speech-models");
  await cache.put(key, new Response(new Uint8Array(file.size), {
    headers: { "Cache-Control": "public, max-age=3600", ETag: '"obsolete"' },
  }));
  const fresh = await send("stale", voice);
  expect(fresh.response.headers.get("etag")).toBe('"' + file.sha + '"');
  expect(fresh.bytes[0]).toBe(17);
  expect((await send("stale", voice)).bytes[0]).toBe(17);
  expect(await reads()).toBe(1);
});

it("rejects a matching-size object with a conflicting R2 checksum and recovers immediately", async () => {
  const { file } = await fixture(voice);
  const object = {
    size: file.size,
    body: new Response(new Uint8Array(file.size)).body,
    checksums: { sha256: new Uint8Array(32).buffer },
  };
  const bucket = { get: async () => object } as unknown as R2Bucket;
  const unavailable = await send("digest", voice, {}, { ...bindings, SPEECH_MODELS: bucket });
  expect(unavailable.response.status).toBe(503);
  expect(unavailable.response.headers.get("retry-after")).toBe("60");
  expect((await send("digest", voice)).bytes[0]).toBe(17);
  expect(await reads()).toBe(2);
});

it("streams a single R2 read when edge cache lookup or storage fails", async () => {
  const { file } = await fixture(voice);
  const open = vi.spyOn(caches, "open");
  try {
    open.mockRejectedValueOnce(new Error("Cache unavailable"));
    const direct = await send("no-cache", voice);
    expect(direct.bytes.length).toBe(file.size);
    expect(direct.bytes[0]).toBe(17);
    open.mockResolvedValueOnce({
      match: async () => { throw new Error("Cache read error"); },
      put: async () => { throw new Error("Cache write error"); },
    } as unknown as Cache);
    const failed = await send("cache-error", voice);
    expect(failed.bytes.length).toBe(file.size);
    expect(failed.bytes[0]).toBe(17);
    expect(await reads()).toBe(2);
  } finally {
    open.mockRestore();
  }
});
