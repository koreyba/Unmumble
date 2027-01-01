import { IconButton, type IconButtonProps } from "./button";
import { cx } from "./cx";
import { PauseIcon, PlayIcon, StopIcon } from "./icons";

type PlayButtonProps = Pick<IconButtonProps, "className" | "label" | "onClick"> & {
  playing?: boolean;
  playingAction?: "stop" | "pause";
  highlighted?: boolean;
};

/** The round Play control shared by phrase rows, voice samples and recordings. */
export function PlayButton({ playing, playingAction, highlighted, className, ...props }: Readonly<PlayButtonProps>) {
  const PlayingIcon = playingAction === "pause" ? PauseIcon : StopIcon;
  return (
    <IconButton {...props} className={cx("ui-play", className)} pill size="sm" variant={highlighted ? "primary" : "soft"}>
      {playing ? <PlayingIcon size={14} /> : <PlayIcon size={14} />}
    </IconButton>
  );
}
