import { useCallback, useEffect, useRef, useState } from "react";
import { clientLanguage, languages } from "@/lib/learning-language";
import { createEnglishUtterance, englishVoice, getSynth } from "@/public/english-speech";
import type { Phrase } from "./model";

export type SpeakablePhrase = Pick<Phrase, "id" | "text">;

/** One utterance for the entire list, including virtualized rows. */
export function usePhraseSpeech(list: string, onPlayback?: (phraseId: string) => void) {
  const [synth] = useState(() => languages[clientLanguage()].speech ? getSynth() : null);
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
      const utterance = createEnglishUtterance(synth, phrase.text);
      const finish = (error: boolean) => {
        // Canceled phrases can send late events after the next tap.
        if (active.current !== utterance) return;
        active.current = null;
        setSpeakingId(null);
        setFailed(error);
      };
      let reported = false;
      const report = () => {
        if (reported || active.current !== utterance) return;
        reported = true;
        onPlayback?.(phrase.id);
      };
      utterance.onstart = report;
      utterance.onend = () => {
        // Android's native voice bridge only signals completion or failure.
        report();
        finish(false);
      };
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
