import { IconButton, type IconButtonProps } from "./button";
import { cx } from "./cx";
import { PlayIcon, StopIcon } from "./icons";

type PlayButtonProps = Pick<IconButtonProps, "className" | "label" | "onClick"> & {
  playing?: boolean;
  highlighted?: boolean;
};

/** The round Play control used on phrase rows and voice samples. */
export function PlayButton({ playing, highlighted, className, ...props }: Readonly<PlayButtonProps>) {
  return (
    <IconButton {...props} className={cx("ui-play", className)} pill size="sm" variant={highlighted ? "primary" : "soft"}>
      {playing ? <StopIcon size={14} /> : <PlayIcon size={14} />}
    </IconButton>
  );
}
