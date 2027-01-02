import { clientLanguage, languages, type LearningLanguage } from "./learning-language.ts";

type Playback = {
  onHeard: () => void;
  onFinish: (failed: boolean) => void;
};

function availableSynth(code: LearningLanguage) {
  try {
    if (typeof window === "undefined" || typeof window.SpeechSynthesisUtterance !== "function") return null;
    // The original Android bridge accepted text only and always used US English.
    const host = window as Window & { Capacitor?: { getPlatform?: () => string } };
    if (code !== "en" && host.Capacitor?.getPlatform?.() === "android"
      && !("lang" in window.SpeechSynthesisUtterance.prototype)) return null;
    const synth = window.speechSynthesis;
    return typeof synth?.speak === "function" && typeof synth.cancel === "function" ? synth : null;
  } catch {
    return null;
  }
}

function preferredVoice(synth: SpeechSynthesis, code: LearningLanguage) {
  try {
    const { preferredVoices } = languages[code].pronunciation;
    const voices = synth.getVoices().filter(voice =>
      voice.lang.split(/[-_]/, 1)[0].toLowerCase() === code && (window.navigator.onLine !== false || voice.localService));
    for (const name of preferredVoices) {
      const match = voices.find(voice => voice.name === name || voice.name.startsWith(name + " "));
      if (match) return match;
    }
    // Let the browser resolve the locale instead of choosing a novelty voice by list order.
    return voices.find(voice => voice.default);
  } catch {
    // Voice enumeration can be restricted even when speaking by language works.
    return undefined;
  }
}

/** Shared by every phrase list and the standalone trainer. One active utterance per surface. */
export function createPhraseSpeaker(code = clientLanguage()) {
  const synth = availableSynth(code);
  if (!synth) return null;
  // Chromium may populate the voice list only after the first request.
  preferredVoice(synth, code);
  let active: SpeechSynthesisUtterance | null = null;

  const stop = () => {
    if (!active) return;
    active = null;
    try { synth.cancel(); } catch { /* Playback controls must remain usable. */ }
  };

  const play = (text: string, { onHeard, onFinish }: Playback) => {
    stop();
    try {
      const utterance = new window.SpeechSynthesisUtterance(text.trim().replace(/\s+/g, " "));
      const voice = preferredVoice(synth, code);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang.replaceAll("_", "-") || languages[code].pronunciation.locale;
      let reported = false;
      const report = () => {
        if (reported || active !== utterance) return;
        reported = true;
        onHeard();
      };
      const finish = (failed: boolean) => {
        // Canceled phrases may send late events after the next tap.
        if (active !== utterance) return;
        active = null;
        onFinish(failed);
      };
      utterance.onstart = report;
      utterance.onend = () => {
        // Android may only signal completion.
        report();
        finish(false);
      };
      utterance.onerror = event => finish(event?.error !== "canceled" && event?.error !== "interrupted");
      active = utterance;
      // Stay in the tap handler, including when voices haven't loaded yet.
      synth.speak(utterance);
    } catch {
      stop();
      onFinish(true);
    }
  };

  return { play, stop, get playing() { return active !== null; } };
}
