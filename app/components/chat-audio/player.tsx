import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { saveAudio, type AudioStatus } from "@/lib/chat-audio/cache";
import { compressedClip } from "@/lib/chat-audio/compress";
import { markedTranscript, type AudioPassage } from "@/lib/chat-audio/contract";
import { speechPreview } from "@/lib/chat-audio/preview";
import { enqueueSpeech } from "@/lib/chat-audio/queue";
import { inspectModel } from "@/lib/chat-audio/model";
import { useTranslate } from "../interface-language";
import { Button, Card, PlayIcon, SpeakerIcon, StopIcon } from "../ui";
import { ModelRetry } from "./model";
import { playAlone, VoiceLabel } from "./preferences";
import { PreviewTimeline } from "./preview-timeline";
import { usePassageTrack } from "./use-passage-track";

export type PassageProps = {
  accountId: string; chatId: string; clipKey: string;
  audio: AudioPassage;
};

type Props = PassageProps & {
  modelReady: boolean; cacheStatus: AudioStatus; stateFailed: boolean;
  continueOnce: boolean; onConsumed: () => void;
};

export function ListeningPassageWidget({
  accountId, chatId, clipKey, audio,
  modelReady, cacheStatus, stateFailed, continueOnce, onConsumed,
}: Readonly<Props>) {
  const t = useTranslate();
  const title = t("exercise.audio");
  const current = useRef<AbortController | null>(null);
  const preview = useRef<ReturnType<typeof speechPreview> | null>(null);
  const [listening, setListening] = useState<ReturnType<typeof speechPreview> | null>(null);
  const [progress, setProgress] = useState<number | "queued" | null>(null);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState(false);
  const generating = progress !== null;
  const waiting = progress === "queued";
  const cached = cacheStatus === "available";
  const { element, load, seek, duration, pending, failed } = usePassageTrack(accountId, clipKey, cached, generating);
  const ready = duration > 0;
  const focusPlayer = useRef(false);
  useLayoutEffect(() => {
    if (focusPlayer.current && !listening && ready) element.current?.focus({ preventScroll: true });
    focusPlayer.current = false;
  }, [element, listening, ready]);
  function transfer(position: number, play: boolean, keyboard: boolean) {
    if (!listening || !ready) return;
    focusPlayer.current = keyboard;
    listening.stop();
    seek(position, play);
  }
  function cancel() {
    preview.current?.stop();
    current.current?.abort();
  }
  useEffect(() => cancel, []);
  useEffect(() => {
    if (!generating || waiting) return;
    const timer = setTimeout(() => setSlow(true), 15000);
    return () => clearTimeout(timer);
  }, [generating, waiting]);

  async function generate() {
    // Background transfers can finish after the learner leaves this conversation.
    if (!element.current) return;
    cancel();
    const controller = current.current = new AbortController();
    const { signal } = controller;
    const stream = preview.current = speechPreview(playing => setListening(playing ? stream : null));
    setSlow(false);
    setError(false);
    try {
      const wav = await enqueueSpeech(signal, async () => {
        setProgress(0);
        const runtime = await import("@/lib/kokoro");
        signal.throwIfAborted();
        return runtime.synthesize({
          text: audio.text, voice: audio.voice, speed: audio.speed, signal,
          onChunk: (pcm, value) => {
            if (signal.aborted) return;
            stream.add(pcm);
            setProgress(value);
          },
        });
      }, () => setProgress("queued"));
      if (signal.aborted) return;
      stream.finish();
      if (!load(wav)) return;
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

  const needsAudio = !ready && !generating && !pending;
  const showError = error || failed || (needsAudio && cacheStatus === "unavailable");
  useEffect(() => {
    if (needsAudio && listening) preview.current?.stop();
  }, [needsAudio, listening]);
  return <Card as="section" flat className="chat-exercise speech-card speech-passage" aria-label={title}>
    <div className="exercise-heading"><strong><SpeakerIcon />{title}</strong></div>
    <div className="speech-row">
      <VoiceLabel voice={audio.voice} speed={modelReady || cached || ready ? audio.speed : undefined} />
    </div>
    {modelReady && <small>{t("speech.askPace")}</small>}
    <audio data-chat-audio aria-label={title} controls controlsList="noplaybackrate" preload="metadata"
      hidden={!!listening || (!pending && !ready)} style={pending ? { visibility: "hidden" } : undefined}
      ref={element} onPlay={event => playAlone(event.currentTarget)} />
    {ready && listening && <PreviewTimeline stream={listening} duration={duration} onTransfer={transfer} />}
    {generating && !waiting && <>
      <div className="speech-progress" role="status">
        <span>{t("speech.creating")}</span>
        <span>{Math.round(progress * 100)}%</span>
      </div>
      <progress className="ui-progress" aria-label={t("speech.creating")} max={1} value={progress} />
    </>}
    {!ready && (generating || listening) && <div className="speech-actions">
      {waiting && <small role="status">{t("chat.waiting")}</small>}
      {!waiting && typeof AudioContext === "function" && (
        <Button variant="primary" icon={listening ? <StopIcon /> : <PlayIcon />} disabled={progress === 0} onClick={() => {
          if (listening) return preview.current?.stop();
          playAlone();
          preview.current?.play();
        }}>{t(listening ? "speech.stop" : "speech.early")}</Button>
      )}
      {generating && <Button onClick={cancel}>{t("chat.cancel")}</Button>}
    </div>}
    {generating && !waiting && slow && <small>{t("speech.slow")}</small>}
    {needsAudio && (modelReady ? (
      <Button variant="primary" onClick={() => void generate()}>{t("speech.create")}</Button>
    ) : stateFailed ? <ModelRetry /> : <small>{t("speech.unsupported")}</small>)}
    {showError && !stateFailed && <small role="alert">{t("speech.error")}</small>}
    <details>
      <summary>{t("speech.transcript")}</summary>
      <p lang="en">{markedTranscript(audio.text, audio.words).map(({ text, mark }, i) =>
        mark ? <mark key={i}>{text}</mark> : text)}</p>
    </details>
  </Card>;
}
