import { MAX_SAMPLES, MAX_SECONDS, MIN_SAMPLES, SAMPLE_RATE } from "./audio";

export async function supportsDictation(local = false) {
  if (!navigator.mediaDevices?.getUserMedia) return false;
  if (!local && (typeof MediaRecorder !== "function" || typeof OfflineAudioContext !== "function")) return false;
  const host = globalThis as {
    Capacitor?: { isNativePlatform(): boolean };
    unmumbleSupportsDictation?: () => Promise<boolean>;
  };
  if (host.Capacitor?.isNativePlatform()) return host.unmumbleSupportsDictation?.() ?? false;
  return true;
}

// The browser picks a supported recording format (e.g. Opus or AAC). Decode
// locally at the target rate so the server always sees the same bounded PCM.
export async function encodeRecording(clip: Blob) {
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const buffer = await decoder.decodeAudioData(await clip.arrayBuffer());
  const length = Math.min(buffer.length, MAX_SAMPLES);
  if (length < MIN_SAMPLES) throw new Error("Short recording");
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const bytes = new Uint8Array(length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < length; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i] / channels.length;
    view.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true);
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCodePoint(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

export async function recordClip(signal: AbortSignal, onReady: (finish: () => void) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let timer: number | undefined;
  let onAbort: (() => void) | undefined;
  try {
    // Permission prompts can outlive the chat that requested access.
    if (signal.aborted) throw signal.reason;
    const recorder = new MediaRecorder(stream);
    return await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      let finishing = false;
      function finish() {
        if (recorder.state === "inactive") return;
        finishing = true;
        recorder.stop();
      }
      onAbort = () => {
        if (recorder.state !== "inactive") recorder.stop();
        reject(signal.reason);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onerror = () => reject(new Error("Recording failed"));
      recorder.onstop = () => {
        if (!finishing || !chunks.length) return reject(new Error("Recording interrupted"));
        resolve(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorder.start();
      timer = window.setTimeout(finish, MAX_SECONDS * 1000);
      onReady(finish);
    });
  } finally {
    window.clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
    for (const track of stream.getTracks()) track.stop();
  }
}
