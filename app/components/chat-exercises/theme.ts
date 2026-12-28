import type { CSSProperties } from "react";
import type { ExerciseTheme } from "@/lib/ai-chat/exercise/templates/model";

// Pick dark or light text for the requested button fill, independent of the page theme.
function foreground(hex: string) {
  function linear(offset: number) {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
  const luminance = 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
  return luminance > 0.179 ? "black" : "white";
}

// Never forward a model-supplied property name, selector or style object.
export function exerciseStyle(theme?: ExerciseTheme): CSSProperties | undefined {
  if (!theme) return;
  const style: CSSProperties & Record<`--exercise-${string}`, string> = {};
  if (theme.accent) {
    style["--exercise-fill"] = theme.accent;
    style["--exercise-label"] = foreground(theme.accent);
  }
  if (theme.radius !== undefined) style["--exercise-radius"] = theme.radius + "px";
  if (theme.fontSize) style["--exercise-size"] = theme.fontSize + "px";
  return style;
}
