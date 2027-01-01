import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { speechPreview } from "@/lib/chat-audio/preview";
import { useTranslate } from "../interface-language";
import { IconButton, PauseIcon } from "../ui";

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

/** Keep the queued Web Audio uninterrupted until the learner pauses or seeks. */
export function PreviewTimeline({ stream, duration, onTransfer }: Readonly<{
  stream: ReturnType<typeof speechPreview>;
  duration: number;
  onTransfer: (position: number, play: boolean, keyboard: boolean) => void;
}>) {
  const t = useTranslate();
  const range = useRef<HTMLInputElement>(null);
  const [position, setPosition] = useState(() => stream.position(duration));
  const seek = useEffectEvent((input: HTMLInputElement) => onTransfer(input.valueAsNumber, true, input.matches(":focus-visible")));
  useEffect(() => {
    const input = range.current!;
    const update = setInterval(() => {
      if (!input.matches(":active")) setPosition(stream.position(duration));
    }, 250);
    // Native change commits a drag on release. React onChange fires while dragging.
    const commit = () => seek(input);
    input.addEventListener("change", commit);
    return () => {
      clearInterval(update);
      input.removeEventListener("change", commit);
    };
  }, [stream, duration]);
  const time = clock(position) + " / " + clock(duration);
  return <div className="speech-timeline" aria-live="off">
    <IconButton pill variant="ghost" label={t("trainer.pause")}
      onClick={event => onTransfer(stream.position(duration), false, event.detail === 0)}>
      <PauseIcon />
    </IconButton>
    <span>{time}</span>
    <input ref={range} type="range" min={0} max={duration} step="0.1" value={position}
      aria-label={t("trainer.position")} aria-valuetext={time} onChange={event => setPosition(event.target.valueAsNumber)} />
  </div>;
}
