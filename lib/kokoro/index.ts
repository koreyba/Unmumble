import { kokoroFiles, kokoroPath } from "./assets.ts";
import { wav } from "./audio.ts";
import { cacheName, savedFiles, webSize } from "./browser.ts";

export type ModelState = {
  supported: boolean; native: boolean; ready: boolean; loaded: number; total: number;
  downloading: boolean; waitingForWifi: boolean;
};

type Download = {
  wifiOnly?: boolean; signal?: AbortSignal; onProgress?: (state: ModelState) => void;
};
type Speech = {
  text: string; voice: string; speed: number; signal?: AbortSignal;
  onChunk?: (chunk: Float32Array, progress: number) => void;
};

interface NativeSpeech {
  state(): Promise<ModelState & { quotaExceeded?: boolean }>;
  download(options: { wifiOnly: boolean }): Promise<void>;
  cancel(): Promise<void>;
  remove(): Promise<void>;
  open(): Promise<string>;
  run(input: { voice: string; speed: number; ids: number[] }): Promise<{ pcm: string }>;
  release(): Promise<void>;
}

const native = () => (globalThis as { unmumbleKokoro?: NativeSpeech }).unmumbleKokoro;
const knownVoice = (voice: string) => /^[ab][fm]_[a-z]+$/.test(voice)
  && kokoroFiles.some(file => file.name === voice + ".bin");

export function demoUrl(voice: string) {
  if (!knownVoice(voice)) throw new Error("Unknown voice");
  return new URL(kokoroPath + voice + ".mp3", import.meta.env.MOBILE_CHANNEL || location.href).href;
}

let download: AbortController | undefined;
let transfer: Promise<void> | undefined;

const timeout = () => new DOMException("Speech operation timed out", "TimeoutError");

// A killed WebView bridge or a stalled storage request may never settle.
async function bounded<T>(task: Promise<T>, signal?: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  let cancel: () => void;
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => reject(timeout()), 15_000);
      cancel = () => reject(signal?.reason);
      signal?.addEventListener("abort", cancel, { once: true });
      task.then(resolve, reject);
      if (signal?.aborted) cancel();
    });
  } finally {
    clearTimeout(timer!);
    signal?.removeEventListener("abort", cancel!);
  }
}

export async function getModelState(): Promise<ModelState> {
  const api = native();
  if (api) return bounded(api.state());
  const state: ModelState = {
    native: !!import.meta.env?.MOBILE_CHANNEL, supported: false, ready: false, loaded: 0, total: webSize,
    downloading: !!download, waitingForWifi: false,
  };
  // Older shells and iOS must never fall back to WebView inference.
  const memoryGB = (globalThis.navigator as Navigator & { deviceMemory?: number })?.deviceMemory;
  if (state.native || (memoryGB && memoryGB <= 2) || typeof Worker !== "function" || !globalThis.crypto?.subtle
    || typeof WebAssembly !== "object" || typeof BigInt64Array !== "function"
    || !WebAssembly.validate(Uint8Array.of(0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11))) return state;
  try {
    if (typeof globalThis.caches?.open !== "function") return state;
    const { loaded } = await bounded(caches.open(cacheName).then(savedFiles));
    return { ...state, supported: true, loaded, ready: loaded === webSize };
  } catch (error) {
    if (error instanceof DOMException && error.name === "SecurityError") return state;
    throw error;
  }
}

const spawnWorker = () => new Worker(new URL("./speech.worker.ts", import.meta.url), { type: "module" });

// Use a disposable worker so buffers from the 380 MB install can be reclaimed
// before the model is assembled. Cancellation keeps only committed cache entries.
async function installWeb(wasmUrl: string, signal: AbortSignal, progress: (loaded: number) => void) {
  signal.throwIfAborted();
  const installer = spawnWorker();
  let cancel: () => void;
  const task = new Promise<void>((resolve, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    installer.onmessage = ({ data }) => {
      if (data.error) return reject(new DOMException("Speech download failed", data.error));
      try {
        progress(data.loaded);
        if (data.loaded === webSize) resolve();
      } catch (error) { reject(error); }
    };
    installer.onerror = installer.onmessageerror = () => reject(new Error("Speech download failed"));
    installer.postMessage({ wasmUrl });
  });
  try {
    await task;
  } finally {
    signal.removeEventListener("abort", cancel!);
    installer.terminate();
  }
}

async function install(options: Download, signal: AbortSignal) {
  const api = native();
  if (api) {
    try {
      await bounded(api.download({ wifiOnly: options.wifiOnly ?? true }), signal);
      for (;;) {
        signal.throwIfAborted();
        const state = await bounded(api.state(), signal);
        options.onProgress?.(state);
        if (state.ready) return;
        if (state.quotaExceeded) throw new DOMException("Not enough space", "QuotaExceededError");
        if (!state.downloading) throw new Error("Speech download interrupted");
        await new Promise<void>(resolve => {
          const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", finish);
            resolve();
          };
          const timer = setTimeout(finish, state.waitingForWifi ? 10_000 : 600);
          signal.addEventListener("abort", finish, { once: true });
          if (signal.aborted) finish();
        });
      }
    } catch (error) {
      if ((error as { code?: string })?.code === "QuotaExceededError") {
        throw new DOMException("Not enough space", "QuotaExceededError");
      }
      if (signal.aborted || (error instanceof DOMException && error.name === "TimeoutError")) {
        await bounded(api.cancel()).catch(() => {});
      }
      throw error;
    }
  }
  if (!import.meta.env.MOBILE_CHANNEL) {
    const state = await getModelState();
    if (!state.supported) throw new Error("Unsupported platform");
    const { default: url } = await bounded(import("onnxruntime-web/ort-wasm-simd-threaded.wasm?url"), signal);
    const run = () => installWeb(url, signal, loaded => options.onProgress?.({
      ...state, loaded, ready: loaded === state.total, downloading: loaded < state.total,
    }));
    if (navigator.locks) await navigator.locks.request(cacheName, { signal }, run);
    else await run();
  } else throw new Error("Unsupported platform");
}

export async function downloadModel(options: Download = {}) {
  options.signal?.throwIfAborted();
  if (transfer) return transfer;
  const controller = download = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener("abort", cancel, { once: true });
  // Bound waiting for a browser lock, worker startup or a stalled file.
  // An Android job explicitly queued for Wi-Fi can wait without a deadline.
  let timer: ReturnType<typeof setTimeout>;
  let previous = -1;
  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(timeout()), 300_000);
  }
  refresh();
  try {
    transfer = install({ ...options, onProgress(state) {
      if (state.waitingForWifi) {
        clearTimeout(timer);
        previous = -1;
      } else if (state.loaded > previous) {
        refresh();
        previous = state.loaded;
      }
      options.onProgress?.(state);
    } }, controller.signal);
    await transfer;
  } finally {
    clearTimeout(timer!);
    options.signal?.removeEventListener("abort", cancel);
    transfer = undefined;
    download = undefined;
  }
}

export async function cancelDownload() {
  if (download) {
    download.abort();
    await transfer?.catch(() => {});
  } else {
    const api = native();
    if (api) await bounded(api.cancel());
  }
}

export async function removeModel() {
  releaseModel();
  await cancelDownload();
  const api = native();
  if (api) await bounded(api.remove());
  else if (!import.meta.env.MOBILE_CHANNEL) await bounded(caches.delete(cacheName));
}

let worker: Worker | undefined;
let bridge: NativeSpeech | undefined;
let idle: ReturnType<typeof setTimeout>;
let rejectSpeech: ((error: unknown) => void) | undefined;

export function releaseModel() {
  clearTimeout(idle);
  rejectSpeech?.(new DOMException("Aborted", "AbortError"));
  worker?.terminate();
  worker = undefined;
  void bridge?.release().catch(() => {});
  bridge = undefined;
}

function decodePcm(pcm: string) {
  const data = atob(pcm);
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

export async function synthesize({ text, voice, speed, signal, onChunk }: Speech) {
  signal?.throwIfAborted();
  if (!knownVoice(voice) || !(speed >= 0.7 && speed <= 1.3) || !text.trim() || text.length > 1600) {
    throw new Error("Invalid speech");
  }
  if (rejectSpeech) throw new Error("Speech already in progress");
  clearTimeout(idle);
  const api = native();
  const samples: Float32Array[] = [];
  let previous = 0;
  let timer: ReturnType<typeof setTimeout>;
  const refresh = () => {
    clearTimeout(timer);
    // Cold FP32 startup can take over a minute on slower devices.
    timer = setTimeout(() => rejectSpeech?.(timeout()), 240_000);
  };
  refresh();
  const task = new Promise<void>((resolve, reject) => {
    rejectSpeech = reject;
    const start = async () => {
      if (!(await getModelState()).ready) throw new Error("Missing speech files");
      if (rejectSpeech !== reject) return;
      bridge = api;
      const directory = await api?.open();
      if (rejectSpeech !== reject) return;
      const engine = worker ??= spawnWorker();
      engine.onerror = engine.onmessageerror = () => reject(new Error("Speech unavailable"));
      function emit(chunk: Float32Array, progress: number) {
        if (!(chunk instanceof Float32Array) || !chunk.length || !(progress > previous && progress <= 1)) {
          throw new Error("Invalid speech output");
        }
        previous = progress;
        refresh();
        samples.push(chunk);
        onChunk?.(chunk, progress);
        if (progress === 1) resolve();
      }
      const handle = async ({ data }: MessageEvent) => {
        if (data.error) throw new Error(data.error);
        if (api) {
          const chunks: number[][] = data.chunks;
          for (const [index, ids] of chunks.entries()) {
            if (worker !== engine || signal?.aborted) return;
            const { pcm } = await api.run({ voice, speed, ids });
            if (worker !== engine || signal?.aborted) return;
            emit(decodePcm(pcm), (index + 1) / chunks.length);
          }
        } else emit(data.audio, data.progress);
      };
      engine.onmessage = event => void handle(event).catch(reject);
      engine.postMessage({ text, voice, speed, directory });
    };
    void start().catch(reject);
  });
  const abort = () => rejectSpeech?.(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    await task;
    idle = setTimeout(releaseModel, 20000);
    return wav(samples);
  } catch (error) {
    releaseModel();
    throw error;
  } finally {
    rejectSpeech = undefined;
    clearTimeout(timer!);
    signal?.removeEventListener("abort", abort);
    if (worker) worker.onmessage = worker.onerror = worker.onmessageerror = null;
  }
}
