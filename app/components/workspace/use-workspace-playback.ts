import { studyFetch } from "@/lib/learning-language";
import { buildTrainerHref, type Phrase, type Surface } from "./model";
import { usePhraseSpeech } from "./use-phrase-speech";
import { getBrowserTimeZone } from "./practice-memory-client";
import type { AccountSessionUser } from "@/lib/client-session";

export function useWorkspacePlayback(list: string, surface: Surface, tour: boolean, viewer: AccountSessionUser | null) {
  const speech = usePhraseSpeech(list, reportListen);

  async function reportListen(phraseId: string) {
    if (tour || !viewer?.id || viewer.id.startsWith("demo:")) return;
    try {
      await studyFetch("/api/progress/playback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: viewer.id, timeZone: getBrowserTimeZone() ?? "UTC", phraseId }),
        keepalive: true,
      });
    } catch { /* Pronunciation still works offline. */ }
  }

  function openPhrase(phrase: Phrase) {
    speech.stop();
    if (tour) return;
    // /trainer is a static public HTML application outside the Next.js router
    window.location.assign(buildTrainerHref(phrase.id, phrase.text, surface === "practice"));
  }

  return { speech, openPhrase };
}
