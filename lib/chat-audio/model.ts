import { onForeground } from "./foreground.ts";
import type { ModelState } from "../kokoro/index.ts";

const listeners = new Set<() => void>();
let state: ModelState | null = null;
let checking: Promise<ModelState | null> | null = null;
let polling: ReturnType<typeof setTimeout>;
let installing = false;
let checked = false;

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
  if (!state) return checked ? unavailable : null;
  if (!state.supported) return unsupported;
  return state.ready ? ready : missing;
}
export function modelSnapshot() { return state; }
export function serverSnapshot() { return null; }

function publish(next: ModelState | null) {
  checking = null;
  checked = true;
  state = next;
  for (const listener of listeners) listener();
  clearTimeout(polling);
  // A native background job may have been started before this page opened.
  if (!installing && state?.native && state.downloading) {
    polling = setTimeout(() => { if (listeners.size) void inspectModel(); }, state.waitingForWifi ? 10_000 : 1000);
  }
  return state;
}

export function inspectModel(refresh = false) {
  if (checking && !refresh) return checking;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 5000); });
  // Progress or a newer read after a mutation supersedes this inspection.
  const current: Promise<ModelState | null> = Promise.race([import("../kokoro/index.ts").then(runtime => runtime.getModelState()), timeout])
    .catch(() => null)
    .then(next => checking === current ? publish(next) : state)
    .finally(() => clearTimeout(timer));
  checking = current;
  return current;
}

// Sending an ordinary chat message must never await local storage or a native bridge.
export function audioAvailable() {
  return state?.supported === true;
}

export async function installModel(wifiOnly: boolean, onReady?: () => void) {
  if (installing || !state?.supported || state.downloading) return;
  installing = true;
  publish({ ...state, downloading: true });
  try {
    const runtime = await import("../kokoro/index.ts");
    // Keep the manual create button hidden until the initiating widget can
    // consume its one request. A later inspection must never restart it.
    let completed: ModelState | undefined;
    await runtime.downloadModel({ wifiOnly, onProgress(next) {
      if (next.ready) completed = next;
      else publish(next);
    } });
    if (completed) publish(completed);
  } finally {
    installing = false;
    if (!state?.ready) await inspectModel(true);
  }
  if (state?.ready) onReady?.();
}

export async function changeModel(action: "cancelDownload" | "removeModel") {
  const runtime = await import("../kokoro/index.ts");
  try { await runtime[action](); } finally { await inspectModel(true); }
}
