import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { practiceTimeBucket, type PracticeTimeBucket } from "@/lib/practice-time-groups";
import { phraseDetail, type Phrase, type PhraseStatus } from "./model";
import type { DropOrigin } from "./use-practice-drag";

export type FlyPill = {
  key: number;
  text: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
};

export type GhostKind = "delete" | "move" | "move-down" | "move-up";

export type DeleteGhost = {
  key: number;
  text: string;
  sub: string;
  top: number;
  left: number;
  width: number;
  height: number;
  fromX: number;
  kind?: GhostKind;
};

export type FlipSnapshotOptions = {
  dropped?: { id: string; origin: DropOrigin };
  restoredIds?: Set<string>;
  duration?: number;
  easing?: string;
  wasGrouped?: boolean;
  skipOnGroupToggle?: boolean;
};

type FlipSnapshot = FlipSnapshotOptions & {
  rects: Map<string, DOMRect>;
  headingRects: Map<string, DOMRect>;
};

export const DEFAULT_FLIP_DURATION = 240;
export const DEFAULT_FLIP_EASING = "cubic-bezier(.22, 1, .36, 1)";

export function prefersReducedMotion(): boolean {
  return typeof window === "undefined"
    || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function rowFlyOrigin(rect: DOMRect): DropOrigin {
  return { x: rect.left + Math.min(rect.width * 0.35, 140), y: rect.top + Math.min(rect.height / 2, 34) };
}

export function animateTranslateY(el: HTMLElement, dy: number, duration = DEFAULT_FLIP_DURATION, easing = DEFAULT_FLIP_EASING) {
  if (Math.abs(dy) <= 1 || Math.abs(dy) >= 1400 || typeof el.animate !== "function") return;
  el.animate(
    [
      { transform: `translateY(${dy}px)` },
      { transform: "translateY(0)" },
    ],
    { duration, easing },
  );
}

/**
 * Coordinates Practice list motion: FLIP reflow for rows & time-group headings,
 * fly-to-tab pills, departing delete ghosts, and temporary land/restore/tab pulses.
 */
export function usePracticeMotion(
  containerRef: RefObject<HTMLElement | null>,
  grouped: boolean,
  layoutDeps: readonly unknown[],
) {
  const [landedPhraseId, setLandedPhraseId] = useState<string | null>(null);
  const [restoredPhraseIds, setRestoredPhraseIds] = useState<ReadonlySet<string>>(() => new Set());
  const [pulseTabId, setPulseTabId] = useState<string | null>(null);
  const [pulseBucketId, setPulseBucketId] = useState<PracticeTimeBucket | null>(null);
  const [flyPill, setFlyPill] = useState<FlyPill | null>(null);
  const [deleteGhosts, setDeleteGhosts] = useState<DeleteGhost[]>([]);

  const flipSnapshotRef = useRef<FlipSnapshot | null>(null);
  const landedTimer = useRef<number | null>(null);
  const restoredTimer = useRef<number | null>(null);
  const bucketPulseTimer = useRef<number | null>(null);
  const tabPulseTimer = useRef<number | null>(null);
  const tabFlashDelayTimer = useRef<number | null>(null);
  const flyPillTimer = useRef<number | null>(null);
  const deleteGhostSeq = useRef(0);
  const deleteGhostTimers = useRef<Set<number>>(new Set());

  function captureFlipSnapshot(options?: FlipSnapshotOptions) {
    if (prefersReducedMotion()) return;
    const container = containerRef.current;
    if (!container) return;
    const rects = new Map<string, DOMRect>();
    for (const el of container.querySelectorAll<HTMLElement>("[data-practice-id]")) {
      const id = el.dataset.practiceId;
      if (id) rects.set(id, el.getBoundingClientRect());
    }
    const headingRects = new Map<string, DOMRect>();
    for (const group of container.querySelectorAll<HTMLElement>("[data-practice-group]")) {
      const key = group.dataset.practiceGroup;
      const heading = group.querySelector<HTMLElement>(".practice-time-group__heading");
      if (key && heading) headingRects.set(key, heading.getBoundingClientRect());
    }
    flipSnapshotRef.current = { rects, headingRects, ...options };
  }

  function launchRowGhost(
    item: { text: string; sub: string; rect: DOMRect },
    swipeX = 0,
    kind: GhostKind = "move",
  ) {
    if (prefersReducedMotion()) return;
    const { rect } = item;
    if (rect.height <= 0 || rect.width <= 0) return;
    const key = ++deleteGhostSeq.current;
    setDeleteGhosts((current) => [
      ...current,
      {
        key,
        text: item.text,
        sub: item.sub,
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        fromX: swipeX,
        kind,
      },
    ]);
    const timer = window.setTimeout(() => {
      deleteGhostTimers.current.delete(timer);
      setDeleteGhosts((current) => current.filter((entry) => entry.key !== key));
    }, 260);
    deleteGhostTimers.current.add(timer);
  }

  function findPracticeRowRect(phraseId: string): DOMRect | null {
    const container = containerRef.current;
    if (!container) return null;
    for (const el of container.querySelectorAll<HTMLElement>("[data-practice-id]")) {
      if (el.dataset.practiceId === phraseId) {
        return el.getBoundingClientRect();
      }
    }
    return null;
  }

  function launchDeleteGhost(phrase: Phrase, swipeX = 0) {
    const rect = findPracticeRowRect(phrase.id);
    if (!rect) return;
    launchRowGhost({ text: phrase.text, sub: phraseDetail(phrase), rect }, swipeX, "delete");
  }

  function launchFlyToTarget(text: string, targetRef: HTMLElement | string, origin?: DropOrigin) {
    if (prefersReducedMotion()) return;
    let target: HTMLElement | null = null;
    if (typeof targetRef === "string") {
      for (const candidate of document.querySelectorAll<HTMLElement>(targetRef)) {
        const rect = candidate.getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          target = candidate;
          break;
        }
      }
    } else {
      target = targetRef;
    }
    if (!target) return;
    const targetRect = target.getBoundingClientRect();
    if (targetRect.width <= 0 && targetRect.height <= 0) return;
    const fromX = origin?.x ?? targetRect.left + targetRect.width / 2;
    const fromY = origin?.y ?? targetRect.bottom + 56;
    if (flyPillTimer.current) window.clearTimeout(flyPillTimer.current);
    setFlyPill({
      key: Date.now(),
      text,
      fromX,
      fromY,
      toX: targetRect.left + targetRect.width / 2,
      toY: targetRect.top + targetRect.height / 2,
    });
    flyPillTimer.current = window.setTimeout(() => setFlyPill(null), 340);
  }

  function flashLanded(phraseId: string, bucket: PracticeTimeBucket) {
    if (landedTimer.current) window.clearTimeout(landedTimer.current);
    if (bucketPulseTimer.current) window.clearTimeout(bucketPulseTimer.current);
    setLandedPhraseId(null);
    setPulseBucketId(null);
    window.requestAnimationFrame(() => {
      setLandedPhraseId(phraseId);
      setPulseBucketId(bucket);
    });
    landedTimer.current = window.setTimeout(() => setLandedPhraseId(null), 700);
    bucketPulseTimer.current = window.setTimeout(() => setPulseBucketId(null), 480);
  }

  function flashRestored(restoring: Phrase[]) {
    if (restoring.length === 0) return;
    if (restoredTimer.current) window.clearTimeout(restoredTimer.current);
    if (bucketPulseTimer.current) window.clearTimeout(bucketPulseTimer.current);
    const ids = new Set(restoring.map((item) => item.id));
    const firstBucket = practiceTimeBucket(restoring[0]);
    setRestoredPhraseIds(new Set());
    setPulseBucketId(null);
    window.requestAnimationFrame(() => {
      setRestoredPhraseIds(ids);
      setPulseBucketId(firstBucket);
    });
    restoredTimer.current = window.setTimeout(() => setRestoredPhraseIds(new Set()), 740);
    bucketPulseTimer.current = window.setTimeout(() => setPulseBucketId(null), 480);
  }

  function flashTab(status: PhraseStatus, delayMs = 0) {
    if (tabPulseTimer.current) window.clearTimeout(tabPulseTimer.current);
    if (tabFlashDelayTimer.current) window.clearTimeout(tabFlashDelayTimer.current);
    const trigger = () => {
      setPulseTabId(null);
      window.requestAnimationFrame(() => setPulseTabId(status));
      tabPulseTimer.current = window.setTimeout(() => setPulseTabId(null), 580);
    };
    if (delayMs > 0) {
      tabFlashDelayTimer.current = window.setTimeout(trigger, delayMs);
    } else {
      trigger();
    }
  }

  useLayoutEffect(() => {
    const snapshot = flipSnapshotRef.current;
    if (!snapshot) return;
    flipSnapshotRef.current = null;
    const container = containerRef.current;
    if (!container) return;

    const skipReflow = Boolean(snapshot.skipOnGroupToggle && snapshot.wasGrouped !== grouped);
    const duration = snapshot.duration ?? DEFAULT_FLIP_DURATION;
    const easing = snapshot.easing ?? DEFAULT_FLIP_EASING;
    let restoredIndex = 0;

    for (const el of container.querySelectorAll<HTMLElement>("[data-practice-id]")) {
      if (typeof el.animate !== "function") continue;
      const id = el.dataset.practiceId;
      if (!id) continue;
      const nextRect = el.getBoundingClientRect();

      if (snapshot.restoredIds?.has(id)) {
        const delay = Math.min(restoredIndex * 35, 140);
        restoredIndex += 1;
        el.animate(
          [
            { transform: "translateX(44px) scale(.97)", opacity: 0 },
            { transform: "translateX(0) scale(1)", opacity: 1 },
          ],
          {
            duration: 280,
            delay,
            easing: DEFAULT_FLIP_EASING,
            fill: delay > 0 ? "backwards" : "none",
          },
        );
        continue;
      }

      if (snapshot.dropped?.id === id) {
        const rawDx = snapshot.dropped.origin.x - (nextRect.left + nextRect.width / 2);
        const dx = Math.max(-140, Math.min(140, rawDx));
        const dy = snapshot.dropped.origin.y - (nextRect.top + nextRect.height / 2);
        if (Math.hypot(dx, dy) > 2 && Math.abs(dy) < 1400) {
          el.animate(
            [
              { transform: `translate(${dx}px, ${dy}px) scale(.985)`, opacity: 0.85 },
              { transform: "translate(0, 0) scale(1)", opacity: 1 },
            ],
            { duration: DEFAULT_FLIP_DURATION, easing: DEFAULT_FLIP_EASING },
          );
        }
        continue;
      }

      if (skipReflow) continue;
      const prevRect = snapshot.rects.get(id);
      if (prevRect) animateTranslateY(el, prevRect.top - nextRect.top, duration, easing);
    }

    if (!skipReflow) {
      for (const group of container.querySelectorAll<HTMLElement>("[data-practice-group]")) {
        const key = group.dataset.practiceGroup;
        const heading = group.querySelector<HTMLElement>(".practice-time-group__heading");
        if (!key || !heading) continue;
        const prevRect = snapshot.headingRects.get(key);
        if (prevRect) animateTranslateY(heading, prevRect.top - heading.getBoundingClientRect().top, duration, easing);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grouped, ...layoutDeps]);

  useEffect(() => {
    const ghostTimers = deleteGhostTimers.current;
    return () => {
      if (landedTimer.current) window.clearTimeout(landedTimer.current);
      if (restoredTimer.current) window.clearTimeout(restoredTimer.current);
      if (bucketPulseTimer.current) window.clearTimeout(bucketPulseTimer.current);
      if (tabPulseTimer.current) window.clearTimeout(tabPulseTimer.current);
      if (tabFlashDelayTimer.current) window.clearTimeout(tabFlashDelayTimer.current);
      if (flyPillTimer.current) window.clearTimeout(flyPillTimer.current);
      for (const timer of ghostTimers) window.clearTimeout(timer);
      ghostTimers.clear();
    };
  }, []);

  return {
    landedPhraseId,
    restoredPhraseIds,
    pulseTabId,
    pulseBucketId,
    flyPill,
    deleteGhosts,
    clearPulseTab: () => setPulseTabId(null),
    captureFlipSnapshot,
    findPracticeRowRect,
    launchDeleteGhost,
    launchRowGhost,
    launchFlyToTarget,
    flashLanded,
    flashRestored,
    flashTab,
  };
}
