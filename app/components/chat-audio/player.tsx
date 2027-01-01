import { createContext, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { readAudio, saveAudio } from "@/lib/chat-audio/cache";
import { compressedClip } from "@/lib/chat-audio/compress";
import { markedTranscript, type AudioPassage } from "@/lib/chat-audio/contract";
import { speechPreview } from "@/lib/chat-audio/preview";
import { inspectModel } from "@/lib/chat-audio/model";
import { useTranslate } from "../interface-language";
import { Button, Card, PlayIcon, SpeakerIcon } from "../ui";
import { ModelRetry } from "./model";
import { playAlone, VoiceLabel } from "./preferences";

export type PassageProps = {
  accountId: string; chatId: string; clipKey: string;
  audio: AudioPassage;
};

export type FollowUpProps = {
  busy: boolean; room: number; inContext: boolean;
  onAsk: (text: string) => void;
};

// Draft changes matter only to actions that are already visible after listening.
export const FollowUpContext = createContext<FollowUpProps | null>(null);

function FollowUps({ audio }: Readonly<{ audio: AudioPassage }>) {
  const t = useTranslate();
  const context = useContext(FollowUpContext);
  if (!context) return null;
  const { busy, room, inContext, onAsk } = context;
  return <div className="speech-followups">
    {["translate", "check"].map(id => {
      const prompt = t("speech.ask." + id) + (inContext ? "" : "\n" + audio.text);
      return <Button key={id} size="sm" variant="soft" disabled={busy || prompt.length > room}
        onClick={() => onAsk(prompt)}>{t(id === "check" ? "speech.check" : "chat.translate")}</Button>;
    })}
  </div>;
}

type Props = PassageProps & {
  modelReady: boolean; cached: boolean; stateFailed: boolean;
  continueOnce: boolean; onConsumed: () => void;
};

export function ListeningPassageWidget({
  accountId, chatId, clipKey, audio,
  modelReady, cached, stateFailed, continueOnce, onConsumed,
}: Readonly<Props>) {
  const t = useTranslate();
  const title = t("exercise.audio");
  const element = useRef<HTMLAudioElement>(null);
  const current = useRef<AbortController | null>(null);
  const preview = useRef<ReturnType<typeof speechPreview> | null>(null);
  const [listening, setListening] = useState(false);
  const url = useRef("");
  const [ready, setReady] = useState(false);
  const [hasPlayed, setHasPlayed] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState(false);
  const [loop, setLoop] = useState(false);
  useEffect(() => {
    const player = element.current!;
    return () => {
      player.pause();
      preview.current?.stop();
      current.current?.abort();
      URL.revokeObjectURL(url.current);
    };
  }, []);
  const generating = progress !== null;
  useEffect(() => {
    if (!generating) return;
    const timer = setTimeout(() => setSlow(true), 15000);
    return () => clearTimeout(timer);
  }, [generating]);

  function load(blob: Blob) {
    const player = element.current!;
    URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(blob);
    player.src = url.current;
    setHasPlayed(false);
    setReady(true);
    return player;
  }

  async function generate() {
    // Background transfers can finish after the learner leaves this conversation.
    if (!element.current) return;
    current.current?.abort();
    const controller = current.current = new AbortController();
    const { signal } = controller;
    const stream = preview.current = speechPreview(setListening);
    setSlow(false);
    setError(false);
    setProgress(0);
    try {
      const runtime = await import("@/lib/kokoro");
      const wav = await runtime.synthesize({
        text: audio.text, voice: audio.voice, speed: audio.speed, signal,
        onChunk: (pcm, value) => {
          if (signal.aborted) return;
          stream.add(pcm);
          setProgress(value);
        },
      });
      if (signal.aborted) return;
      stream.finish();
      load(wav);
      setProgress(null);
      const clip = await compressedClip(wav, signal);
      if (!signal.aborted) await saveAudio(accountId, chatId, clipKey, clip, signal);
    } catch (reason) {
      stream.stop();
      stream.finish();
      if (!(reason instanceof Error && reason.name === "AbortError")) {
        setError(true);
        void inspectModel();
      }
    } finally {
      if (current.current === controller) setProgress(null);
    }
  }

  async function playCached() {
    const clip = await readAudio(accountId, clipKey);
    if (!element.current) return;
    if (!clip) {
      void inspectModel();
      return;
    }
    setError(false);
    // Only the explicit Listen action starts playback. A browser may still
    // require another tap after the asynchronous IndexedDB read.
    void load(clip).play().catch(() => {});
  }

  const continueCreation = useEffectEvent(() => {
    onConsumed();
    if (modelReady && !cached) void generate();
  });
  useEffect(() => {
    if (!continueOnce) return;
    // Ignore a request whose widget disappeared before this mount was committed.
    let active = true;
    queueMicrotask(() => { if (active) continueCreation(); });
    return () => { active = false; };
  }, [continueOnce]);

  const needsAudio = !ready && !generating;
  const canListen = cached && !error;
  return <Card as="section" flat className="chat-exercise speech-card speech-passage" aria-label={title}>
    <div className="exercise-heading"><strong><SpeakerIcon />{title}</strong></div>
    <div className="speech-row">
      <VoiceLabel voice={audio.voice} speed={modelReady || cached || ready ? audio.speed : undefined} />
    </div>
    {modelReady && <small>{t("speech.askPace")}</small>}
    <audio data-chat-audio aria-label={t("exercise.audio")} controls controlsList="noplaybackrate" hidden={!ready || listening} loop={loop}
      ref={element} onPlay={event => playAlone(event.currentTarget)} onPlaying={() => setHasPlayed(true)}
      onError={() => {
        setReady(false);
        setError(true);
      }} />
    {listening && (
      <Button size="sm" onClick={() => preview.current?.stop()}>{t("speech.stop")}</Button>
    )}
    {ready && !listening && <div className="speech-actions">
      <Button size="sm" aria-pressed={loop} variant={loop ? "soft" : "ghost"} onClick={() => setLoop(!loop)}>
        {t("speech.loop")}
      </Button>
      {hasPlayed && <FollowUps audio={audio} />}
    </div>}
    {!ready && generating && <div className="speech-row">
      <progress aria-label={t("speech.create")} max={1} value={progress} />
      <small role="status">{Math.round(progress * 100)}%</small>
      <Button size="sm" onClick={() => current.current?.abort()}>{t("chat.cancel")}</Button>
      {progress > 0 && !listening && typeof AudioContext === "function" && (
        <Button size="sm" variant="soft" icon={<PlayIcon />} onClick={() => {
          playAlone();
          preview.current?.play();
        }}>{t("speech.early")}</Button>
      )}
      {slow && <small>{t("speech.slow")}</small>}
    </div>}
    {needsAudio && (canListen ? (
      <Button size="sm" icon={<PlayIcon />} variant="primary" onClick={() => void playCached()}>{t("home.listen")}</Button>
    ) : modelReady ? (
      <Button size="sm" variant="primary" onClick={() => void generate()}>{t("speech.create")}</Button>
    ) : stateFailed ? <ModelRetry /> : <small>{t("speech.unsupported")}</small>)}
    {error && !stateFailed && <small role="alert">{t("speech.error")}</small>}
    <details>
      <summary>{t("speech.transcript")}</summary>
      <p lang="en">{markedTranscript(audio.text, audio.words).map(({ text, mark }, i) =>
        mark ? <mark key={i}>{text}</mark> : text)}</p>
    </details>
  </Card>;
}
