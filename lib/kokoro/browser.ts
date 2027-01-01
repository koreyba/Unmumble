import type { SpeechFile } from "../dictation/catalog.ts";
import { kokoroFiles, kokoroPath } from "./assets.ts";

export const cacheName = "unmumble-kokoro-v1";
export const wasm: SpeechFile = {
  name: "ort.wasm", size: 14848852, sha: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d",
};
const files = [wasm, ...kokoroFiles];
export const webSize = files.reduce((total, file) => total + file.size, 0);
const key = (file: SpeechFile) => new URL(kokoroPath + file.name + "?v=" + file.sha, location.origin).href;

export async function savedFiles(cache: Cache) {
  const saved = new Set((await cache.keys()).map(request => request.url));
  const missing = files.filter(file => !saved.has(key(file)));
  const loaded = webSize - missing.reduce((total, file) => total + file.size, 0);
  return { missing, loaded };
}

async function verified(file: SpeechFile, bytes: ArrayBuffer) {
  if (bytes.byteLength !== file.size) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") === file.sha;
}

// Do not buffer an unbounded error page or a server's accidental full model
// response for a request that expects just a single chunk.
async function readFile(response: Response, file: SpeechFile) {
  const size = response.headers.get("content-length");
  if (response.status !== 200 || !response.body ||
      (size && !response.headers.has("content-encoding") && Number(size) !== file.size)) {
    await response.body?.cancel();
    throw new Error("Unexpected speech file size");
  }
  const bytes = new Uint8Array(file.size);
  const reader = response.body.getReader();
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.length > bytes.length) {
      await reader.cancel();
      throw new Error("Unexpected speech file size");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  if (offset !== file.size || !await verified(file, bytes.buffer)) throw new Error("Invalid speech file");
  return bytes.buffer;
}

// Reading the model never fetches it. Eviction or a corrupt part requires
// another explicit user action; only the affected files will be requested.
export async function readAsset(cache: Cache, file: SpeechFile) {
  const response = await cache.match(key(file));
  if (response) {
    // CacheStorage already knows the size. Its direct ArrayBuffer path avoids
    // an extra in-worker copy of every model chunk during startup.
    const bytes = await response.arrayBuffer().catch(() => undefined);
    if (bytes && await verified(file, bytes)) return bytes;
    await cache.delete(key(file));
  }
  throw new Error("Missing speech file");
}

async function downloadFile(url: string, file: SpeechFile) {
  for (let i = 0; ; i++) {
    const request = new AbortController();
    const timer = setTimeout(() => request.abort(new DOMException("Download timed out", "TimeoutError")), 120_000);
    try {
      const response = await fetch(url, { signal: request.signal, cache: "no-store", credentials: "same-origin", redirect: "error" });
      if (response.ok) return await readFile(response, file);
      await response.body?.cancel();
      const delay = Number(response.headers.get("Retry-After") || 2);
      if (![429, 503].includes(response.status) || i >= 2 || !(delay >= 0 && delay <= 120)) {
        throw new Error("Speech download failed");
      }
      await new Promise(resolve => setTimeout(resolve, delay * 1000));
    } finally { clearTimeout(timer); }
  }
}

export async function storeFiles(wasmUrl: string, progress: (bytes: number) => void) {
  const cache = await caches.open(cacheName);
  const { missing, loaded } = await savedFiles(cache);
  let done = loaded;
  const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
  if (estimate?.quota && estimate.quota - (estimate.usage || 0) < webSize - done) {
    throw new DOMException("Not enough space", "QuotaExceededError");
  }
  progress(done);
  for (const file of missing) {
    const bytes = await downloadFile(file === wasm ? wasmUrl : kokoroPath + file.name, file);
    await cache.put(key(file), new Response(bytes));
    done += file.size;
    progress(done);
  }
}
