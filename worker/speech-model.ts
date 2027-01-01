import { speechAssets } from "./speech-catalog.ts";

const streamBlockBytes = 512 * 1024;
const budgets = {
  production: { kokoro: 12_000, tinyasr: 3_000 },
  preview: { kokoro: 4_000, tinyasr: 1_000 },
};
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, ETag, Retry-After, Accept-Ranges",
};

function unavailable(status: number, retry: number) {
  return new Response(null, { status, headers: { ...cors, "Cache-Control": "no-store", "Retry-After": String(retry) } });
}

// A single, conditional write reserves one R2 attempt, including failed GETs.
// Every environment has its own D1. Never select a budget from a client header.
async function reserve(env: Env, family: "kokoro" | "tinyasr") {
  const stage = env.SPEECH_MODEL_STAGE;
  const max = budgets[stage][family];
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const row = await env.DB.prepare(`
    INSERT INTO speech_model_quota (day, reads) VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET reads = reads + 1 WHERE reads < ?
    RETURNING reads
  `).bind(family + ":" + day, max).first<{ reads: number }>();
  if (!row) {
    const midnight = Date.parse(day + "T00:00:00Z") + 86_400_000;
    return unavailable(429, Math.ceil((midnight - now.getTime()) / 1000));
  }
  const percent = 100 * row.reads / max;
  if ([70, 85, 95, 100].includes(percent)) {
    console.warn({ event: "speech_model_quota", day, stage, family, percent, reads: row.reads, max });
  }
}

function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return end >= offset ? { offset, length: end - offset + 1 } : null;
}

// An unbounded Response.clone() lets the faster cache consumer queue a whole
// pack for a slow phone. Apply backpressure to both outputs and keep progress
// measurable. A failed or unsupported cache write must not interrupt playback.
function cacheStream(object: R2ObjectBody, key: Request, headers: Headers, ctx: ExecutionContext, store: Cache) {
  const phone = new FixedLengthStream(object.size);
  const edge = new FixedLengthStream(object.size);
  const client = phone.writable.getWriter();
  const cache = edge.writable.getWriter();
  let active = true;
  ctx.waitUntil(store.put(key, new Response(edge.readable, { headers }))
    .catch(() => undefined)
    .finally(() => {
      active = false;
      return cache.abort().catch(() => undefined);
    }));
  // Coalesce small incoming R2 frames. At 512 KiB the largest legacy pack
  // takes 76 iterations and slow clients can't build up an unbounded queue.
  // Workers adds readAtLeast to the standard DOM reader.
  const reader = object.body.getReader({ mode: "byob" }) as ReadableStreamBYOBReader & {
    readAtLeast(n: number, buffer: Uint8Array): Promise<ReadableStreamReadResult<Uint8Array>>;
  };
  const stream = (async () => {
    // The verified R2 length is exact. Avoid a spare 512 KiB allocation
    // and a final empty read for every model part.
    let remaining = object.size;
    while (remaining > 0) {
      const blockSize = Math.min(streamBlockBytes, remaining);
      const { done, value } = await reader.readAtLeast(blockSize, new Uint8Array(blockSize));
      if (done || !value.byteLength) throw new Error("Truncated speech model");
      remaining -= value.byteLength;
      await Promise.all([client.write(value), active && cache.write(value).catch(() => { active = false; })]);
    }
    await Promise.all([client.close(), active && cache.close().catch(() => undefined)]);
  })();
  ctx.waitUntil(stream.catch(() => Promise.allSettled([reader.cancel(), client.abort(), cache.abort()])));
  return new Response(phone.readable, { headers });
}

export async function speechModel(request: Request, env: Env, ctx: ExecutionContext) {
  const url = new URL(request.url);
  const asset = speechAssets.get(url.pathname);
  if (!asset || !["GET", "HEAD", "OPTIONS"].includes(request.method)) return new Response(null, { status: 404 });
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: {
      ...cors, "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Range, If-Range, If-None-Match",
      "Access-Control-Max-Age": "86400",
    } });
  }
  const { family, file, key } = asset;
  const etag = '"' + file.sha + '"';
  const demo = file.name.endsWith(".mp3");
  const headers = new Headers({
    ...cors, ETag: etag, "Content-Length": String(file.size), "Accept-Ranges": "bytes",
    "Content-Type": demo ? "audio/mpeg" : "application/octet-stream",
    "Cache-Control": "public, max-age=31536000, immutable, no-transform",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers });
  if (request.method === "HEAD") return new Response(null, { headers });
  const ifRange = request.headers.get("If-Range");
  const input = (!ifRange || ifRange === etag) && request.headers.get("Range");
  const range = input ? byteRange(input, file.size) : undefined;
  if (range === null) return new Response(null, { status: 416, headers: {
    ...cors, "Content-Range": "bytes */" + file.size, "Cache-Control": "no-store",
  } });

  // Canonical URL only. Don't forward query strings, cookies or authorization.
  url.search = "?sha=" + file.sha;
  const cacheKey = new Request(url, range ? {
    headers: { Range: "bytes=" + range.offset + "-" + (range.offset + range.length - 1) },
  } : {});
  try {
    const store = await caches.open("speech-models").catch(() => undefined);
    const cached = await store?.match(cacheKey).catch(() => undefined);
    if (cached) {
      if (cached.headers.get("ETag") === etag && cached.status === (range ? 206 : 200)
        && cached.headers.get("Content-Length") === String(range?.length ?? file.size)) return cached;
      await cached.body?.cancel().catch(() => undefined);
    }
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (!(await env.SPEECH_MODEL_RATE_LIMITER.limit({ key: family + ":" + ip })).success) return unavailable(429, 60);
    const denied = await reserve(env, family);
    if (denied) return denied;
    // A media element may probe just two bytes before resuming playback.
    // Fetch the whole preview only if it fits one block and can be cached.
    const complete = !range || range.length === file.size;
    const warmPreview = !complete && store && demo && file.size <= streamBlockBytes;
    const object = await env.SPEECH_MODELS.get(key, complete || warmPreview ? {} : { range });
    // R2 only returns SHA-256 if the upload supplied it. Do not buffer and
    // hash the full object here. Clients verify all downloaded model bytes.
    const digest = object?.checksums?.sha256;
    const checksum = digest && Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    if (!object || object.size !== file.size || (checksum !== undefined && checksum !== file.sha)) {
      await object?.body.cancel();
      return unavailable(503, 60);
    }
    const full = complete && store ? cacheStream(object, new Request(url), headers, ctx, store) : undefined;
    if (!range) return full ?? new Response(object.body, { headers });
    let body: BodyInit = full?.body ?? object.body;
    if (warmPreview) {
      const bytes = await object.arrayBuffer();
      if (bytes.byteLength !== file.size) return unavailable(503, 60);
      body = new Uint8Array(bytes, range.offset, range.length);
      // Playback can resume as soon as the probe returns, before waitUntil settles.
      await store.put(new Request(url), new Response(bytes, { headers })).catch(() => undefined);
    }
    headers.set("Content-Length", String(range.length));
    headers.set("Content-Range", "bytes " + range.offset + "-" + (range.offset + range.length - 1) + "/" + file.size);
    return new Response(body, { status: 206, headers });
  } catch {
    return unavailable(503, 60);
  }
}
