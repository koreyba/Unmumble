// The engine is shared by all passages. Set preserves FIFO order and lets
// unmounted cards leave immediately without retaining a promise chain.
const waiting = new Set<() => void>();
let busy = false;

function waitForEngine(signal: AbortSignal, onQueued: () => void) {
  return new Promise<void>((resolve, reject) => {
    function resume() {
      signal.removeEventListener("abort", cancel);
      resolve();
    }
    function cancel() {
      waiting.delete(resume);
      reject(signal.reason);
    }
    waiting.add(resume);
    signal.addEventListener("abort", cancel, { once: true });
    try { onQueued(); }
    catch (error) {
      waiting.delete(resume);
      signal.removeEventListener("abort", cancel);
      reject(error);
    }
  });
}

export async function enqueueSpeech<T>(signal: AbortSignal, start: () => Promise<T>, onQueued: () => void): Promise<T> {
  signal.throwIfAborted();
  if (busy) await waitForEngine(signal, onQueued);
  busy = true;
  try {
    signal.throwIfAborted();
    const result = await start();
    signal.throwIfAborted();
    return result;
  } finally {
    // An abort request alone doesn't mean the native engine has stopped.
    const next = waiting.values().next().value;
    if (next) {
      waiting.delete(next);
      next();
    } else busy = false;
  }
}
