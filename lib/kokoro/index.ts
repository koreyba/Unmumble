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
  state(): Promise<ModelState>;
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

export async function getModelState(): Promise<ModelState> {
  const api = native();
  if (api) return api.state();
  const state: ModelState = {
    native: !!import.meta.env.MOBILE_CHANNEL, supported: false, ready: false, loaded: 0, total: webSize,
    downloading: !!download, waitingForWifi: false,
  };
  // Older shells and iOS must never fall back to WebView inference.
  const memoryGB = (globalThis.navigator as Navigator & { deviceMemory?: number })?.deviceMemory;
  if (state.native || (memoryGB && memoryGB <= 2) || typeof Worker !== "function" || !globalThis.crypto?.subtle
    || typeof WebAssembly !== "object" || typeof BigInt64Array !== "function"
    || !WebAssembly.validate(Uint8Array.of(0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11))) return state;
  try {
    const { loaded } = await savedFiles(await caches.open(cacheName));
    return { ...state, supported: true, loaded, ready: loaded === webSize };
  } catch {
    return state;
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
      progress(data.loaded);
      if (data.loaded === webSize) resolve();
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
      await api.download({ wifiOnly: options.wifiOnly ?? true });
    } catch (error) {
      if ((error as { code?: string })?.code === "QuotaExceededError") {
        throw new DOMException("Not enough space", "QuotaExceededError");
      }
      throw error;
    }
    for (;;) {
      if (signal.aborted) {
        await api.cancel();
        throw signal.reason;
      }
      const state = await api.state();
      options.onProgress?.(state);
      if (state.ready) return;
      if (!state.downloading) throw new Error("Speech download interrupted");
      await new Promise(resolve => setTimeout(resolve, 600));
    }
  }
  if (!import.meta.env.MOBILE_CHANNEL) {
    const state = await getModelState();
    if (!state.supported) throw new Error("Unsupported platform");
    const { default: url } = await import("onnxruntime-web/ort-wasm-simd-threaded.wasm?url");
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
  try {
    transfer = install(options, controller.signal);
    await transfer;
  } finally {
    options.signal?.removeEventListener("abort", cancel);
    transfer = undefined;
    download = undefined;
  }
}

export async function cancelDownload() {
  download?.abort();
  await native()?.cancel();
  await transfer?.catch(() => {});
}

export async function removeModel() {
  releaseModel();
  await cancelDownload();
  const api = native();
  if (api) await api.remove();
  else if (!import.meta.env.MOBILE_CHANNEL) await caches.delete(cacheName);
}

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout>;
let rejectSpeech: ((error: unknown) => void) | undefined;

export function releaseModel() {
  clearTimeout(idle);
  rejectSpeech?.(new DOMException("Aborted", "AbortError"));
  worker?.terminate();
  worker = undefined;
  void native()?.release().catch(() => {});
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
  const task = new Promise<void>((resolve, reject) => {
    rejectSpeech = reject;
    const start = async () => {
      if (!(await getModelState()).ready) throw new Error("Missing speech files");
      const directory = await api?.open();
      if (rejectSpeech !== reject) return;
      const engine = worker ??= spawnWorker();
      engine.onerror = engine.onmessageerror = () => reject(new Error("Speech unavailable"));
      function emit(chunk: Float32Array, progress: number) {
        samples.push(chunk);
        onChunk?.(chunk, progress);
        if (progress === 1) resolve();
      }
      const handle = async ({ data }: MessageEvent) => {
        if (data.error) throw new Error(data.error);
        if (api) {
          const chunks: number[][] = data.chunks;
          for (const [index, ids] of chunks.entries()) {
            if (worker !== engine) return;
            const { pcm } = await api.run({ voice, speed, ids });
            if (worker !== engine) return;
            emit(decodePcm(pcm), (index + 1) / chunks.length);
          }
        } else emit(data.audio, data.progress);
      };
      engine.onmessage = event => void handle(event).catch(reject);
      engine.postMessage({ text, voice, speed, directory });
    };
    void start().catch(reject);
  });
  signal?.addEventListener("abort", releaseModel, { once: true });
  try {
    await task;
    idle = setTimeout(releaseModel, 20000);
    return wav(samples);
  } catch (error) {
    releaseModel();
    throw error;
  } finally {
    rejectSpeech = undefined;
    signal?.removeEventListener("abort", releaseModel);
    if (worker) worker.onmessage = worker.onerror = worker.onmessageerror = null;
  }
}
