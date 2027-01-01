import type { ModelState } from "../kokoro/index.ts";

const listeners = new Set<() => void>();
let state: ModelState | null = null;
let checking: Promise<ModelState | null> | null = null;
let polling: ReturnType<typeof setTimeout>;
let installing = false;
let revision = 0;

export function observeModel(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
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
    polling = setTimeout(() => { if (listeners.size) void inspectModel(); }, 1000);
  }
  return state;
}

export function inspectModel() {
  if (checking) return checking;
  const before = revision;
  checking = import("../kokoro/index.ts").then(runtime => runtime.getModelState())
    .catch(() => null)
    .then(next => before === revision ? publish(next) : state)
    .finally(() => { checking = null; });
  return checking;
}

export async function audioAvailable() {
  return (state ?? await inspectModel())?.supported === true;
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
