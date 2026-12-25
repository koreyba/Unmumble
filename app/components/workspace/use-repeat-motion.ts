import { type RefObject, useLayoutEffect, useRef } from "react";
import type { ReviewBoardItem, ReviewNewItem } from "@/lib/vocabulary/spaced-repetition";
import {
  animateTranslateY,
  DEFAULT_FLIP_EASING,
  type GhostKind,
  prefersReducedMotion,
} from "./use-practice-motion";

export type DepartGhostHandler = (
  item: { text: string; sub: string; rect: DOMRect },
  swipeX?: number,
  kind?: GhostKind,
) => void;

type PendingDepartCheck = {
  phraseId: string;
  text: string;
  sub: string;
  rect: DOMRect;
  fallbackDirection: "move-down" | "move-up";
};

function isRowElementVisible(el: Element | null | undefined): el is HTMLElement {
  if (!(el instanceof HTMLElement) || el.closest("details:not([open])")) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/**
 * Coordinates directional vertical motion on the Review board:
 * FLIP reflow between visible positions, move-down/move-up ghosts when a card
 * leaves view or collapses, and an upward glide-in on Undo.
 */
export function useRepeatMotion(
  listRef: RefObject<HTMLDivElement | null>,
  deps: readonly unknown[],
  onDepartGhost?: DepartGhostHandler,
) {
  const flipRectsRef = useRef<Map<string, DOMRect> | null>(null);
  const pendingDepartRef = useRef<PendingDepartCheck | null>(null);
  const restoredEntranceRef = useRef<string | null>(null);

  function snapshotRects(): Map<string, DOMRect> {
    const rects = new Map<string, DOMRect>();
    const root = listRef.current;
    if (!root || prefersReducedMotion()) return rects;
    for (const el of root.querySelectorAll<HTMLElement>(".repeat-row[data-phrase-id]")) {
      if (!isRowElementVisible(el)) continue;
      const id = el.dataset.phraseId;
      if (id) rects.set(id, el.getBoundingClientRect());
    }
    return rects;
  }

  function prepareFlip() {
    const rects = snapshotRects();
    if (rects.size > 0) flipRectsRef.current = rects;
  }

  function prepareMove(item: ReviewBoardItem | ReviewNewItem, movingUp: boolean) {
    const rects = snapshotRects();
    if (rects.size > 0) flipRectsRef.current = rects;
    const departRect = rects.get(item.phraseId);
    if (!departRect) return;
    pendingDepartRef.current = {
      phraseId: item.phraseId,
      text: item.text,
      sub: item.practice?.lastErrorContext || item.translation,
      rect: new DOMRect(departRect.left, departRect.top, departRect.width, Math.min(departRect.height, 74)),
      fallbackDirection: movingUp ? "move-up" : "move-down",
    };
  }

  function prepareRestore(phraseId: string) {
    prepareFlip();
    restoredEntranceRef.current = phraseId;
  }

  function clearPendingDepart() {
    pendingDepartRef.current = null;
  }

  useLayoutEffect(() => {
    const rects = flipRectsRef.current;
    const depart = pendingDepartRef.current;
    const restoredId = restoredEntranceRef.current;
    flipRectsRef.current = null;
    pendingDepartRef.current = null;
    restoredEntranceRef.current = null;

    const root = listRef.current;
    if (!root || prefersReducedMotion()) return;

    let departEl: HTMLElement | null = null;
    if (rects || restoredId) {
      for (const el of root.querySelectorAll<HTMLElement>(".repeat-row[data-phrase-id]")) {
        const id = el.dataset.phraseId;
        if (!id) continue;
        if (depart && id === depart.phraseId) departEl = el;
        const prev = rects?.get(id);
        const visible = isRowElementVisible(el);
        if (prev && visible) {
          animateTranslateY(el, prev.top - el.getBoundingClientRect().top, 260, DEFAULT_FLIP_EASING);
        } else if (restoredId === id && visible && typeof el.animate === "function") {
          el.animate(
            [
              { transform: "translateY(28px)", opacity: 0 },
              { transform: "translateY(0)", opacity: 1 },
            ],
            { duration: 280, easing: DEFAULT_FLIP_EASING },
          );
        }
      }
    }

    if (!depart) return;
    const destRect = isRowElementVisible(departEl) ? departEl.getBoundingClientRect() : null;
    if (!destRect) {
      onDepartGhost?.({ text: depart.text, sub: depart.sub, rect: depart.rect }, 0, depart.fallbackDirection);
    } else if (destRect.top > window.innerHeight - 24) {
      onDepartGhost?.({ text: depart.text, sub: depart.sub, rect: depart.rect }, 0, "move-down");
    } else if (destRect.bottom < 24) {
      onDepartGhost?.({ text: depart.text, sub: depart.sub, rect: depart.rect }, 0, "move-up");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, onDepartGhost]);

  return { prepareFlip, prepareMove, prepareRestore, clearPendingDepart };
}
