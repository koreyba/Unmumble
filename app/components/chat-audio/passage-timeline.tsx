import { useCallback, useEffect, useEffectEvent, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { speechPreview } from "@/lib/chat-audio/preview";
import { useTranslate } from "../interface-language";
import { IconButton, MutedIcon, PlayButton, SpeakerIcon } from "../ui";

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

function fill(value: number, max: number) {
  return { "--speech-fill": value / max * 100 + "%" } as CSSProperties;
}

/** One set of controls. Leave scheduled speech playing until a pause or seek. */
export function PassageTimeline({ stream, duration, playerRef }: Readonly<{
  stream: ReturnType<typeof speechPreview> | null;
  duration: number;
  playerRef: RefObject<HTMLAudioElement | null>;
}>) {
  const t = useTranslate();
  const range = useRef<HTMLInputElement>(null);
  const [position, setPosition] = useState(() => stream?.position(duration) ?? 0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [failed, setFailed] = useState(false);

  async function play(player: HTMLAudioElement) {
    setFailed(false);
    try {
      await player.play();
    } catch (reason) {
      if (reason instanceof Error && reason.name === "AbortError") return;
      player.pause();
      setPlaying(false);
      setFailed(true);
    }
  }

  function toggle() {
    const player = playerRef.current;
    if (!player) return;
    if (stream) {
      player.currentTime = stream.position(duration);
      stream.stop();
    } else if (player.paused) void play(player);
    else player.pause();
  }

  const seek = useEffectEvent((player: HTMLAudioElement, target: number) => {
    player.currentTime = target;
    if (!stream) return;
    stream.stop();
    // Stay inside the gesture. A rejected play still leaves the requested position.
    if (target < duration) void play(player);
  });

  // Reflect each user input immediately. Native volumechange can arrive after
  // the next keyboard step and is still needed for external volume changes.
  const syncVolume = useCallback((player: HTMLAudioElement) => {
    const level = player.muted ? 0 : player.volume;
    stream?.setVolume(level);
    setVolume(level);
  }, [stream]);

  useEffect(() => {
    const player = playerRef.current!;
    const input = range.current!;
    const update = () => {
      if (!input.matches(":active")) setPosition(stream?.position(duration) ?? player.currentTime);
      setPlaying(!player.paused);
    };
    const onVolume = () => syncVolume(player);
    // Native change commits a drag on release. React onChange previews the target.
    const commit = () => seek(player, input.valueAsNumber);
    input.addEventListener("change", commit);
    player.addEventListener("volumechange", onVolume);
    const events = ["play", "pause", "timeupdate", "seeked", "ended"];
    events.forEach(event => player.addEventListener(event, update));
    const timer = stream ? setInterval(update, 250) : undefined;
    update();
    onVolume();
    return () => {
      clearInterval(timer);
      events.forEach(event => player.removeEventListener(event, update));
      player.removeEventListener("volumechange", onVolume);
      input.removeEventListener("change", commit);
    };
  }, [stream, duration, playerRef, syncVolume]);

  const active = !!stream || playing;
  const time = clock(position) + " / " + clock(duration);
  return <>
    <div className="speech-timeline" role="group" aria-label={t("exercise.audio")} aria-live="off">
      <PlayButton label={t(active ? "trainer.pause" : "speech.play")} playing={active} playingAction="pause" onClick={toggle} />
      <input ref={range} type="range" min={0} max={duration} step="any" value={position} style={fill(position, duration)}
        aria-label={t("trainer.position")} aria-valuetext={time} onChange={event => setPosition(event.target.valueAsNumber)} />
      <span>{time}</span>
      <IconButton pill variant="ghost" label={t(volume ? "speech.mute" : "speech.unmute")} onClick={() => {
        const player = playerRef.current!;
        if (!player.volume) player.volume = 1;
        player.muted = !!volume;
        syncVolume(player);
      }}>
        {volume ? <SpeakerIcon /> : <MutedIcon />}
      </IconButton>
      <input className="speech-volume" type="range" min={0} max={100} value={Math.round(volume * 100)}
        style={fill(volume, 1)} aria-label={t("speech.volume")} aria-valuetext={Math.round(volume * 100) + "%"}
        onChange={event => {
          const player = playerRef.current!;
          player.volume = event.target.valueAsNumber / 100;
          player.muted = false;
          syncVolume(player);
        }} />
    </div>
    {failed && <small role="alert">{t("speech.error")}</small>}
  </>;
}
