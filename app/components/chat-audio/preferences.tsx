import { createContext, type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { type VoicePreference } from "@/lib/chat-audio/contract";
import { useInterfaceLanguage, useTranslate } from "../interface-language";
import { Button, PlayButton } from "../ui";

type Voice = VoicePreference["voice"];

export function voiceName(voice: Voice) {
  return voice[3].toUpperCase() + voice.slice(4);
}

export function VoiceLabel({ voice, speed }: Readonly<{ voice: Voice; speed?: number }>) {
  const t = useTranslate();
  const lang = useInterfaceLanguage()?.lang || "en";
  return <span className="speech-voice"><b lang="en">{voiceName(voice)}</b> · {t("speech." + voice.slice(0, 2))}
    {speed !== undefined && ` · ${speed.toLocaleString(lang)}×`}</span>;
}

export function SamplePace({ speed, saved }: Readonly<{ speed: number; saved?: boolean }>) {
  const t = useTranslate();
  const lang = useInterfaceLanguage()?.lang || "en";
  if (speed === 1) return null;
  return <small>{t(saved ? "speech.defaultPace" : "speech.samplePace", { speed: speed.toLocaleString(lang) })}</small>;
}

// A conversation can offer the same voice in several messages. Identify the
// exact control that succeeded, including a reset, rather than the voice ID.
const Confirmation = createContext<{
  latest: string;
  confirm: (id: string) => void;
  pending: boolean;
  setPending: (pending: boolean) => void;
} | null>(null);

export function VoiceConfirmations({ children }: Readonly<{ children: ReactNode }>) {
  const [latest, confirm] = useState("");
  const [pending, setPending] = useState(false);
  return <Confirmation.Provider value={{ latest, confirm, pending, setPending }}>{children}</Confirmation.Provider>;
}

export function VoiceAction({ accountId, preference, onSaved }: Readonly<{
  accountId: string;
  preference: VoicePreference | null;
  onSaved?: () => void;
}>) {
  const t = useTranslate();
  const actionId = useId();
  const confirmation = useContext(Confirmation);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  if (accountId.startsWith("demo:")) return null;
  async function save() {
    // Serialize all save and reset actions in the chat. A slower response must
    // never replace the confirmation of a more recent preference.
    if (confirmation?.pending) return;
    confirmation?.setPending(true);
    setStatus("saving");
    try {
      const response = await fetch("/api/settings/voice", {
        method: "PUT", cache: "no-store", credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId, preference }),
      });
      if (!response.ok || (await response.json<{ accountId: string }>()).accountId !== accountId) throw new Error();
      confirmation?.confirm(actionId);
      setStatus("saved");
      onSaved?.();
    } catch {
      setStatus("error");
    } finally {
      confirmation?.setPending(false);
    }
  }
  return <>
    <Button variant="ghost" disabled={confirmation?.pending} loading={status === "saving"} onClick={() => void save()}>
      {t(preference ? "speech.save" : "speech.reset")}
    </Button>
    {status === "saved" && (!confirmation || confirmation.latest === actionId) && <small role="status">{t("repeat.savedRefresh")}</small>}
    {status === "error" && <small role="alert">{t("speech.error")}</small>}
  </>;
}

// A later choice takes priority, even while a sample is importing its URL helper.
let playbackRequest = 0;
export function playAlone(element?: HTMLAudioElement) {
  const request = ++playbackRequest;
  document.dispatchEvent(new Event("chat-audio-play"));
  document.querySelectorAll<HTMLAudioElement>("audio[data-chat-audio]").forEach(other => {
    if (other !== element && !other.paused) other.pause();
  });
  return request;
}

export function Demo({ voice }: Readonly<{ voice: Voice }>) {
  const t = useTranslate();
  const audio = useRef<HTMLAudioElement>(null);
  const attempt = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = audio.current;
    return () => element?.pause();
  }, []);
  function fail() {
    if (attempt.current !== playbackRequest) return;
    audio.current?.removeAttribute("src");
    setPlaying(false);
    setFailed(true);
  }
  async function toggle() {
    const element = audio.current;
    if (!element) return;
    if (!element.paused) {
      playbackRequest++;
      return element.pause();
    }
    // Claim playback on click. Media events from previous clicks can still
    // arrive after the next sample has started.
    const request = attempt.current = playAlone(element);
    const current = () => audio.current === element && request === playbackRequest;
    setFailed(false);
    try {
      if (!element.src || element.error) {
        const runtime = await import("@/lib/kokoro");
        if (!current()) return;
        element.src = runtime.demoUrl(voice);
      }
      if (element.currentTime) element.currentTime = 0;
      await element.play();
    } catch (reason) {
      if (current() && !(reason instanceof Error && reason.name === "AbortError")) fail();
    }
  }
  function sync() {
    setPlaying(audio.current?.paused === false);
  }
  const label = t(playing ? "speech.stop" : "speech.demo");
  return <>
    <audio data-chat-audio ref={audio} preload="none" onError={fail} onPlay={sync} onPause={sync} />
    <PlayButton label={`${label} · ${voiceName(voice)}`} playing={playing} onClick={toggle} />
    {failed && <small role="alert">{t("speech.error")}</small>}
  </>;
}
