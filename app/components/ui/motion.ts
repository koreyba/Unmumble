export const DEFAULT_FLIP_DURATION = 240;
export const DEFAULT_FLIP_EASING = "cubic-bezier(.22, 1, .36, 1)";

export function prefersReducedMotion(): boolean {
  return typeof window === "undefined"
    || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}
