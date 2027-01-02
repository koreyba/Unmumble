import { clientLanguage } from "../learning-language.ts";
import { SAMPLE_RATE } from "./audio.ts";

import captureSource from "./capture.js?raw";
import workerSource from "./recognize.js?raw";
import { assetPath, speechPlan, type SpeechMode } from "./catalog";

export type { SpeechMode };
export const LOCAL_MAX_SECONDS = 3 * 60;
export type LocalSpeech = { native: string; mode: SpeechMode };
export type ModelProgress = { loaded: number; total: number };

export function supportsLocalSpeech() {
  return typeof Worker === "function" && typeof WebAssembly === "object"
    && typeof AudioContext === "function" && typeof AudioWorkletNode === "function"
    && typeof DecompressionStream === "function" && Boolean(globalThis.crypto?.subtle);
}

type LiveEvents = {
  onDownload: (progress: ModelProgress) => void;
  onPrepared: (speak: () => void) => void;
  onPreparing: () => void;
  onPermission: () => void;
  onReady: (stop: () => void) => void;
  onPartial: (text: string, language: string) => void;
  onProcessing: () => void;
};

function sourceUrl(source: string) {
  return URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
}

// Each recording owns its microphone and worker. A verified cache hit lets
// the browser open the microphone while the worker unpacks the model.
export async function dictateLocally(settings: LocalSpeech, signal: AbortSignal, events: LiveEvents) {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  const workerUrl = sourceUrl(workerSource);
  const captureUrl = sourceUrl(captureSource);
  let worker: Worker | undefined;
  let downloaded = false;
  let decoderReady = false;
  let input: AudioWorkletNode | undefined;
  let stream: MediaStream | undefined;
  let timer: number | undefined;
  let closed = false;
  let finishing = false;
  let abort = () => {};

  try {
    const engine = worker = new Worker(workerUrl, { name: "tinyasr" });
    return await new Promise<string>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      const fail = () => reject(new Error("Local dictation failed"));
      function timeout(ms: number, callback = fail) {
        window.clearTimeout(timer);
        timer = window.setTimeout(callback, ms);
      }
      const decoderIdleMs = 15_000;
      function forwardAudio() {
        if (!input || !decoderReady) return;
        // The worklet port queues audio and the final flush in order until
        // onmessage is set, even if the user stops before the decoder is ready.
        input.port.onmessage = ({ data }) => {
          if (!closed && !signal.aborted) engine.postMessage(data);
        };
      }
      function finish() {
        if (finishing || closed) return;
        finishing = true;
        events.onProcessing();
        timeout(decoderIdleMs);
        input?.port.postMessage("flush");
        stream?.getTracks().forEach(track => track.stop());
      }
      async function record() {
        if (document.hidden) return fail();
        window.clearTimeout(timer);
        events.onPermission();
        if (context.state === "suspended") await context.resume();
        if (closed || signal.aborted) return;
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (closed || signal.aborted || document.hidden) {
          mic.getTracks().forEach(track => track.stop());
          return fail();
        }
        stream = mic;
        mic.getAudioTracks()[0].onended = fail;
        input = new AudioWorkletNode(context, "dictation-pcm", { channelCount: 1, channelCountMode: "explicit" });
        input.onprocessorerror = fail;
        forwardAudio();
        context.createMediaStreamSource(mic).connect(input);
        input.connect(context.destination);
        timeout(LOCAL_MAX_SECONDS * 1000, finish);
        events.onReady(finish);
      }
      engine.onerror = fail;
      engine.onmessageerror = fail;
      engine.onmessage = ({ data }) => {
        if (closed || signal.aborted) return;
        switch (data.type) {
          case "download":
            downloaded = true;
            timeout(60_000, () => reject(new Error("download")));
            events.onDownload({ loaded: data.loaded, total: data.total });
            break;
          case "downloadFailed": reject(new Error("download")); break;
          case "preparing": timeout(60_000); events.onPreparing(); break;
          case "cached": void record().catch(reject); break;
          case "ready":
            decoderReady = true;
            if (downloaded) {
              window.clearTimeout(timer);
              events.onPrepared(() => { if (!closed && !signal.aborted) void record().catch(reject); });
            } else forwardAudio();
            break;
          case "partial":
            // Frames queued before the flush still count as progress, but
            // only the final result should update the draft after Stop.
            if (finishing) timeout(decoderIdleMs);
            else events.onPartial(data.text, data.language);
            break;
          case "result": if (data.text) resolve(data.text); else fail(); break;
          default: fail();
        }
      };
      timeout(60_000);
      void Promise.all([context.resume(), context.audioWorklet.addModule(captureUrl)])
        .then(() => {
          if (closed || signal.aborted) return;
          const root = new URL(assetPath, import.meta.env.MOBILE_CHANNEL || location.href).href;
          engine.postMessage({ ...speechPlan(settings.native, settings.mode, clientLanguage()), root, maxSamples: SAMPLE_RATE * LOCAL_MAX_SECONDS });
        })
        .catch(reject);
    });
  } finally {
    closed = true;
    signal.removeEventListener("abort", abort);
    window.clearTimeout(timer);
    stream?.getTracks().forEach(track => track.stop());
    input?.port.close();
    input?.disconnect();
    worker?.terminate();
    URL.revokeObjectURL(workerUrl);
    URL.revokeObjectURL(captureUrl);
    void context.close();
  }
}
