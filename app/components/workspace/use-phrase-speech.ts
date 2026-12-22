import { useCallback, useEffect, useRef, useState } from "react";
import type { Phrase } from "./model";

function getSynth() {
  if (typeof window === "undefined" || typeof window.SpeechSynthesisUtterance !== "function") return null;
  try {
    const synth = window.speechSynthesis;
    return typeof synth?.speak === "function" && typeof synth.cancel === "function" ? synth : null;
  } catch {
    return null;
  }
}

function englishVoice(synth: SpeechSynthesis) {
  try {
    const voices = synth.getVoices().filter(voice => /^en([-_]|$)/i.test(voice.lang));
    // Match the extension's preferred voice. Avoid picking arbitrary novelty voices on macOS.
    return voices.find(voice => voice.name === "Google US English" && navigator.onLine)
      ?? voices.find(voice => /^(Samantha|Ava|Alex|Allison)\b/i.test(voice.name))
      ?? voices.find(voice => voice.default);
  } catch {
    // Voice enumeration can be restricted even when speaking by language works.
    return undefined;
  }
}

export type SpeakablePhrase = Pick<Phrase, "id" | "text">;

/** One utterance for the entire list, including virtualized rows. */
export function usePhraseSpeech(list: string) {
  const [synth] = useState(getSynth);
  const active = useRef<SpeechSynthesisUtterance | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const stop = useCallback(() => {
    if (!active.current) return;
    active.current = null;
    setSpeakingId(null);
    try {
      synth?.cancel();
    } catch {
      // A broken voice service must not prevent opening the trainer.
    }
  }, [synth]);

  useEffect(() => {
    if (!synth) return;
    // Chromium may populate its voice list only after the first request.
    englishVoice(synth);
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [list, synth, stop]);

  useEffect(() => {
    if (!failed) return;
    const timer = window.setTimeout(() => setFailed(false), 3500);
    return () => window.clearTimeout(timer);
  }, [failed]);

  function toggle(phrase: SpeakablePhrase) {
    if (!synth) return;
    setFailed(false);
    try {
      stop();
      if (speakingId === phrase.id) return;
      const utterance = new SpeechSynthesisUtterance(phrase.text.trim().replace(/\s+/g, " "));
      const voice = englishVoice(synth);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || "en-US";
      const finish = (error: boolean) => {
        // Canceled phrases can send late events after the next tap.
        if (active.current !== utterance) return;
        active.current = null;
        setSpeakingId(null);
        setFailed(error);
      };
      utterance.onend = () => finish(false);
      utterance.onerror = () => finish(true);
      active.current = utterance;
      setSpeakingId(phrase.id);
      // Stay in the tap handler even if the device hasn't loaded its voices yet.
      synth.speak(utterance);
    } catch {
      active.current = null;
      setSpeakingId(null);
      setFailed(true);
    }
  }

  return { toggle: synth ? toggle : undefined, speakingId, failed, stop };
}
