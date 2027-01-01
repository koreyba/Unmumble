import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { audioCached, audioKey, observeAudio, readAudio, saveAudio } from "@/lib/chat-audio/cache";
import { compressedClip } from "@/lib/chat-audio/compress";
import type { AudioPassage } from "@/lib/chat-audio/contract";
import { speechPreview } from "@/lib/chat-audio/preview";
import { inspectModel } from "@/lib/chat-audio/model";
import { useTranslate } from "../interface-language";
import { Button, PlayIcon } from "../ui";
import { ModelControls, useSpeechModel } from "./model";
import { Demo, playAlone, VoiceLabel } from "./preferences";

type Clip = { accountId: string; chatId: string; messageId: string; audio: AudioPassage; children: ReactNode };

export function Player({ accountId, chatId, messageId, audio, children }: Readonly<Clip>) {
  const t = useTranslate();
  const model = useSpeechModel();
  const key = audioKey(accountId, chatId, messageId, audio);
  const cached = useSyncExternalStore(observeAudio, () => audioCached(key), () => false);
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
  const [rate, setRate] = useState(1);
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
    player.playbackRate = rate;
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
      if (!signal.aborted) await saveAudio(accountId, chatId, key, clip, signal);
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
    const clip = await readAudio(accountId, key);
    if (!element.current) return;
    if (!clip) return setError(true);
    setError(false);
    // Only the explicit Listen action starts playback. A browser may still
    // require another tap after the asynchronous IndexedDB read.
    void load(clip).play().catch(() => {});
  }

  const needsAudio = !ready && !generating;
  const canListen = cached && !error;
  return <>
    <div className="speech-row speech-passage-voice">
      <VoiceLabel preference={audio} />
      {needsAudio && !canListen && model?.supported && !model.ready && <Demo preference={audio} />}
    </div>
    <audio data-chat-audio aria-label={t("exercise.audio")} controls hidden={!ready || listening} loop={loop}
      ref={element} onPlay={event => playAlone(event.currentTarget)} onPlaying={() => setHasPlayed(true)}
      onError={() => {
        setReady(false);
        setError(true);
      }} />
    {listening && (
      <Button size="sm" onClick={() => preview.current?.stop()}>{t("speech.stop")}</Button>
    )}
    {ready && !listening && <div className="speech-row">
      <label>{t("speech.speed")} <select value={rate} onChange={event => {
        const value = Number(event.currentTarget.value);
        if (element.current) element.current.playbackRate = value;
        setRate(value);
      }}>
        {[0.75, 0.9, 1, 1.1, 1.25, 1.5].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
      </select></label>
      <Button size="sm" aria-pressed={loop} variant={loop ? "soft" : "ghost"} onClick={() => setLoop(!loop)}>
        {t("speech.loop")}
      </Button>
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
    ) : model?.ready ? (
      <Button size="sm" variant="primary" onClick={() => void generate()}>{t("speech.create")}</Button>
    ) : model?.supported ? (
      <ModelControls forPassage onReady={() => void generate()} />
    ) : model && <small>{t("speech.unsupported")}</small>)}
    {ready && hasPlayed && <div className="speech-actions">{children}</div>}
    {error && <small role="alert">{t("speech.error")}</small>}
  </>;
}
