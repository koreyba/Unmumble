import { useLayoutEffect, useRef, type RefObject } from "react";
import { DEFAULT_FLIP_DURATION, DEFAULT_FLIP_EASING, prefersReducedMotion } from "../ui/motion";

// The bank keeps a disabled placeholder. Only one enabled copy of each piece moves.
const pieces = (root: HTMLElement) => root.querySelectorAll<HTMLButtonElement>("button[data-piece]:enabled");

export function useSentenceMotion(root: RefObject<HTMLDivElement | null>, order: number[] | undefined) {
  const snapshot = useRef<Map<string, DOMRect> | null>(null);

  useLayoutEffect(() => {
    const before = snapshot.current;
    snapshot.current = null;
    if (!before || !root.current || prefersReducedMotion()) return;
    const running: Animation[] = [];
    for (const button of pieces(root.current)) {
      const from = before.get(button.dataset.piece!);
      if (!from || !button.animate) continue;
      const to = button.getBoundingClientRect();
      const dx = from.left - to.left + (from.width - to.width) / 2;
      const dy = from.top - to.top + (from.height - to.height) / 2;
      if (Math.hypot(dx, dy) < 2) continue;
      running.push(button.animate(
        [{transform: `translate(${dx}px, ${dy}px)`}, {transform: "translate(0, 0)"}],
        {duration: DEFAULT_FLIP_DURATION, easing: DEFAULT_FLIP_EASING},
      ));
    }
    return () => {
      for (const animation of running) animation.cancel();
    };
  }, [root, order]);

  return (moved: number) => {
    const container = root.current;
    if (!container || prefersReducedMotion()) return;
    const before = new Map<string, DOMRect>();
    const lift = container.querySelector(".exercise-lift");
    for (const button of pieces(container)) {
      const id = button.dataset.piece!;
      const origin = lift && id === String(moved) ? lift : button;
      before.set(id, origin.getBoundingClientRect());
    }
    snapshot.current = before;
  };
}
