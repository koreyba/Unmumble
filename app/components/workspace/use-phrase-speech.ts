import { useCallback, useEffect, useState } from "react";
import { createPhraseSpeaker } from "@/lib/phrase-speech";
import type { Phrase } from "./model";

export type SpeakablePhrase = Pick<Phrase, "id" | "text">;

/** One speaker for the entire list, including virtualized rows. */
export function usePhraseSpeech(list: string, onPlayback?: (phraseId: string) => void) {
  const [speaker] = useState(() => createPhraseSpeaker());
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const stop = useCallback(() => {
    speaker?.stop();
    setSpeakingId(null);
  }, [speaker]);

  useEffect(() => {
    if (!speaker) return;
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [list, speaker, stop]);

  useEffect(() => {
    if (!failed) return;
    const timer = window.setTimeout(() => setFailed(false), 3500);
    return () => window.clearTimeout(timer);
  }, [failed]);

  function toggle(phrase: SpeakablePhrase) {
    if (!speaker) return;
    setFailed(false);
    if (speakingId === phrase.id) return stop();
    setSpeakingId(phrase.id);
    speaker.play(phrase.text, {
      onHeard: () => onPlayback?.(phrase.id),
      onFinish: error => {
        setSpeakingId(null);
        setFailed(error);
      },
    });
  }

  return { toggle: speaker ? toggle : undefined, speakingId, failed, stop };
}
