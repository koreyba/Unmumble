import { createContext, type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { type VoicePreference } from "@/lib/chat-audio/contract";
import { useTranslate } from "../interface-language";
import { Button, PlayIcon, StopIcon } from "../ui";

export function VoiceLabel({ preference: { voice, speed } }: Readonly<{ preference: VoicePreference }>) {
  const t = useTranslate();
  const name = voice[3].toUpperCase() + voice.slice(4);
  return <span className="speech-voice"><b lang="en">{name}</b> · {t("speech." + voice.slice(0, 2))} · {speed}×</span>;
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
    <Button size="sm" variant="ghost" disabled={confirmation?.pending} loading={status === "saving"} onClick={() => void save()}>
      {t(preference ? "speech.save" : "speech.reset")}
    </Button>
    {status === "saved" && (!confirmation || confirmation.latest === actionId) && <small role="status">{t("repeat.savedRefresh")}</small>}
    {status === "error" && <small role="alert">{t("speech.error")}</small>}
  </>;
}

export function playAlone(element?: HTMLAudioElement) {
  document.dispatchEvent(new Event("chat-audio-play"));
  document.querySelectorAll<HTMLAudioElement>("audio[data-chat-audio]").forEach(other => {
    if (other !== element) other.pause();
  });
}

export function Demo({ preference: { voice, speed } }: Readonly<{ preference: VoicePreference }>) {
  const t = useTranslate();
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    void import("@/lib/kokoro").then(runtime => {
      if (active) setUrl(runtime.demoUrl(voice));
    }).catch(() => setFailed(true));
    return () => { active = false; };
  }, [voice]);
  function toggle() {
    const element = audio.current;
    if (!element) return;
    if (!element.paused) return element.pause();
    setFailed(false);
    element.src = url;
    element.playbackRate = speed;
    void element.play().catch(() => setFailed(true));
  }
  return <>
    <audio data-chat-audio ref={audio} preload="none" onPlay={event => {
      playAlone(event.currentTarget);
      setPlaying(true);
    }} onPause={() => setPlaying(false)} />
    <Button size="sm" disabled={!url} icon={playing ? <StopIcon /> : <PlayIcon />} onClick={toggle}>
      {t(playing ? "speech.stop" : "speech.demo")}
    </Button>
    {failed && <small role="alert">{t("speech.error")}</small>}
  </>;
}
