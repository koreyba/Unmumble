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

// Reading the model never fetches it. Eviction or a corrupt part requires
// another explicit user action; only the affected files will be requested.
export async function readAsset(cache: Cache, file: SpeechFile) {
  const response = await cache.match(key(file));
  if (response) {
    const bytes = await response.arrayBuffer();
    if (await verified(file, bytes)) return bytes;
    await cache.delete(key(file));
  }
  throw new Error("Missing speech file");
}

async function downloadFile(url: string) {
  for (let i = 0; ; i++) {
    const response = await fetch(url, { signal: AbortSignal.timeout?.(120_000), cache: "no-store", credentials: "omit", redirect: "error" });
    if (response.ok) return response.arrayBuffer();
    const delay = Number(response.headers.get("Retry-After") || 2);
    if (![429, 503].includes(response.status) || i >= 2 || !(delay >= 0 && delay <= 120)) {
      throw new Error("Speech download failed");
    }
    await new Promise(resolve => setTimeout(resolve, delay * 1000));
  }
}

export async function storeFiles(wasmUrl: string, progress: (bytes: number) => void) {
  const cache = await caches.open(cacheName);
  const { missing, loaded } = await savedFiles(cache);
  let done = loaded;
  const estimate = await navigator.storage?.estimate?.();
  if (estimate?.quota && estimate.quota - (estimate.usage || 0) < webSize - done) {
    throw new DOMException("Not enough space", "QuotaExceededError");
  }
  progress(done);
  for (const file of missing) {
    const bytes = await downloadFile(file === wasm ? wasmUrl : kokoroPath + file.name);
    if (!await verified(file, bytes)) throw new Error("Invalid speech file");
    await cache.put(key(file), new Response(bytes));
    done += file.size;
    progress(done);
  }
}
