import { onForeground } from "./foreground.ts";
import type { ModelState } from "../kokoro/index.ts";

const listeners = new Set<() => void>();
let state: ModelState | null = null;
let checking: Promise<ModelState | null> | null = null;
let polling: ReturnType<typeof setTimeout>;
let installing = false;
let revision = 0;

let unsubscribe: (() => void) | undefined;

export function observeModel(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    unsubscribe = onForeground(() => { if (!installing) void inspectModel(); });
    if (!installing) void inspectModel();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      unsubscribe?.();
      clearTimeout(polling);
    }
  };
}

// Only download controls subscribe to byte-by-byte progress.
const ready = { supported: true, ready: true, failed: false };
const missing = { supported: true, ready: false, failed: false };
const unsupported = { supported: false, ready: false, failed: false };
const unavailable = { supported: false, ready: false, failed: true };
export function availabilitySnapshot() {
  if (!state) return revision ? unavailable : null;
  if (!state.supported) return unsupported;
  return state.ready ? ready : missing;
}
export function modelSnapshot() { return state; }
export function serverSnapshot() { return null; }

function publish(next: ModelState | null) {
  state = next;
  revision++;
  for (const listener of listeners) listener();
  clearTimeout(polling);
  // A native background job may have been started before this page opened.
  if (!installing && state?.native && state.downloading) {
    polling = setTimeout(() => { if (listeners.size) void inspectModel(); }, state.waitingForWifi ? 10_000 : 1000);
  }
  return state;
}

export function inspectModel() {
  if (checking) return checking;
  const before = revision;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 5000); });
  checking = Promise.race([import("../kokoro/index.ts").then(runtime => runtime.getModelState()), timeout])
    .catch(() => null)
    .then(next => before === revision ? publish(next) : state)
    .finally(() => { clearTimeout(timer); checking = null; });
  return checking;
}

// Sending an ordinary chat message must never await local storage or a native bridge.
export function audioAvailable() {
  return state?.supported === true;
}

export async function installModel(wifiOnly: boolean) {
  if (installing || !state?.supported || state.downloading) return;
  installing = true;
  publish({ ...state, downloading: true });
  try {
    const runtime = await import("../kokoro/index.ts");
    await runtime.downloadModel({ wifiOnly, onProgress: publish });
    return true;
  } finally {
    installing = false;
    await inspectModel();
  }
}

export async function changeModel(action: "cancelDownload" | "removeModel") {
  const runtime = await import("../kokoro/index.ts");
  try { await runtime[action](); } finally { await inspectModel(); }
}
