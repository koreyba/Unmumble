import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import {
  isPracticeTimeBucket,
  practiceTimeBucket,
  type PracticeTimeBucket,
} from "@/lib/practice-time-groups";
import { practiceTabs, type Phrase, type PhraseStatus } from "./model";

type Destination = Exclude<PhraseStatus, "pick">;
export type DropPosition = "before" | "after";
export type DropOrigin = { x: number; y: number; swipeX?: number };
export type DragZoneHint = "list" | "tab" | "dock";
export type PracticeDragTarget =
  | { kind: "tab"; status: Destination }
  | { kind: "bucket"; bucket: PracticeTimeBucket }
  | { kind: "row"; phraseId: string; bucket: PracticeTimeBucket; position: DropPosition };
export type PracticeMoveAction =
  | PracticeDragTarget
  | { kind: "remove" };
export type Swipe = {
  phrase: Phrase;
  direction: "left" | "right";
  action: Destination | "remove";
  label: string;
  ready: boolean;
};

type RowSlot = {
  id: string;
  bucket: PracticeTimeBucket;
  top: number;
  bottom: number;
  mid: number;
};

type BucketZone = {
  bucket: PracticeTimeBucket;
  top: number;
  bottom: number;
  slots: RowSlot[];
};

type Gesture = {
  phrase: Phrase;
  bucket: PracticeTimeBucket;
  row: HTMLElement;
  container: HTMLElement;
  width: number;
  rowHeight: number;
  grabOffsetX: number;
  grabOffsetY: number;
  zones: BucketZone[];
  lastTarget?: PracticeDragTarget;
  pointerId: number;
  x: number;
  y: number;
  longPressTimer: number | null;
  mode: "pending" | "grip" | "swipe" | "drag";
};

const SWAP_HYSTERESIS_PX = 6;
const LONG_PRESS_MS = 240;

function swipeAt(start: Gesture, dx: number, dy: number): Swipe | null {
  const { phrase, width } = start;
  const index = practiceTabs.findIndex(tab => tab.id === phrase.status);
  if (index < 0 || Math.abs(dx) <= 1.5 * Math.abs(dy)) return null;
  const direction = dx > 0 ? "right" : "left";
  const target = direction === "right" && phrase.status === "learnt"
    ? { id: "remove" as const, label: "settings.delete" }
    : practiceTabs[index + (dx > 0 ? 1 : -1)];
  if (!target) return null;
  // Deletion requires a more deliberate gesture than moving between queues.
  const threshold = target.id === "remove"
    ? Math.max(96, Math.min(width * .3, 120))
    : Math.max(64, Math.min(width * .2, 84));
  return { phrase, direction, action: target.id, label: target.label, ready: Math.abs(dx) >= threshold };
}

function resetSwipe(row: HTMLElement) {
  row.style.removeProperty("--swipe-x");
}

function sameTarget(a?: PracticeDragTarget, b?: PracticeDragTarget): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "tab" && b.kind === "tab") return a.status === b.status;
  if (a.kind === "bucket" && b.kind === "bucket") return a.bucket === b.bucket;
  if (a.kind === "row" && b.kind === "row") {
    return a.phraseId === b.phraseId && a.bucket === b.bucket && a.position === b.position;
  }
  return false;
}

/**
 * Snapshots the untransformed rest geometry of every visible row grouped by
 * time bucket once when drag starts. Hit-testing exclusively against these
 * static coordinates prevents any oscillation while rows slide out of the way.
 */
function captureBucketZones(container: HTMLElement, visible: Phrase[]): BucketZone[] {
  const byId = new Map(visible.map((item) => [item.id, item]));
  const scrollY = window.scrollY;
  const slotsByBucket = new Map<PracticeTimeBucket, RowSlot[]>();
  for (const el of container.querySelectorAll<HTMLElement>("[data-practice-id]")) {
    const id = el.dataset.practiceId;
    if (!id) continue;
    const phrase = byId.get(id);
    if (!phrase) continue;
    const rect = el.getBoundingClientRect();
    const bucket = practiceTimeBucket(phrase);
    const list = slotsByBucket.get(bucket) ?? [];
    list.push({
      id,
      bucket,
      top: rect.top + scrollY,
      bottom: rect.bottom + scrollY,
      mid: (rect.top + rect.bottom) / 2 + scrollY,
    });
    slotsByBucket.set(bucket, list);
  }

  const zones: BucketZone[] = [];
  for (const [bucket, slots] of slotsByBucket) {
    if (slots.length === 0) continue;
    slots.sort((a, b) => a.top - b.top);
    zones.push({
      bucket,
      top: slots[0].top,
      bottom: slots[slots.length - 1].bottom,
      slots,
    });
  }
  zones.sort((a, b) => a.top - b.top);
  return zones;
}

function targetForBucketZone(
  zone: BucketZone,
  pointerDocY: number,
  draggedId: string,
  currentBucket: PracticeTimeBucket,
  lastTarget?: PracticeDragTarget,
): PracticeDragTarget | undefined {
  const siblings = zone.slots.filter((slot) => slot.id !== draggedId);
  if (siblings.length === 0) {
    return zone.bucket === currentBucket ? undefined : { kind: "bucket", bucket: zone.bucket };
  }

  // Compute current insert index (0..siblings.length) monotonically from rest midpoints.
  let previousIndex: number | null = null;
  if (lastTarget?.kind === "row" && lastTarget.bucket === zone.bucket) {
    const prevSibIdx = siblings.findIndex((slot) => slot.id === lastTarget.phraseId);
    if (prevSibIdx !== -1) {
      previousIndex = lastTarget.position === "before" ? prevSibIdx : prevSibIdx + 1;
    }
  } else if (zone.bucket === currentBucket) {
    const origIdx = zone.slots.findIndex((slot) => slot.id === draggedId);
    if (origIdx !== -1) previousIndex = origIdx;
  }

  let insertIndex = 0;
  for (let i = 0; i < siblings.length; i += 1) {
    let threshold = siblings[i].mid;
    if (previousIndex !== null) {
      // Hysteresis: require crossing slightly past the midpoint before flipping back.
      threshold += i < previousIndex ? -SWAP_HYSTERESIS_PX : SWAP_HYSTERESIS_PX;
    }
    if (pointerDocY >= threshold) {
      insertIndex = i + 1;
    } else {
      break;
    }
  }

  if (zone.bucket === currentBucket) {
    const origIdx = zone.slots.findIndex((slot) => slot.id === draggedId);
    if (origIdx !== -1 && insertIndex === origIdx) return undefined;
  }

  if (insertIndex < siblings.length) {
    return {
      kind: "row",
      phraseId: siblings[insertIndex].id,
      bucket: zone.bucket,
      position: "before",
    };
  }
  return {
    kind: "row",
    phraseId: siblings[siblings.length - 1].id,
    bucket: zone.bucket,
    position: "after",
  };
}

function destinationAt(
  event: PointerEvent,
  start: Gesture,
  canReorder: boolean,
): PracticeDragTarget | undefined {
  const { phrase, bucket: currentBucket, zones, lastTarget } = start;
  const element = document.elementFromPoint(event.clientX, event.clientY);
  const tabBar = element?.closest<HTMLElement>(".practice-queues, .practice-tabs, .practice-chips");
  if (tabBar) {
    const tab = element?.closest<HTMLElement>("[data-practice-tab]");
    const status = practiceTabs.find(({ id }) => id === tab?.dataset.practiceTab && id !== phrase.status)?.id;
    return status ? { kind: "tab", status } : undefined;
  }

  if (!canReorder) return undefined;

  const dockBar = element?.closest<HTMLElement>(".practice-bucket-dropbar");
  if (dockBar) {
    const dockBucket = element?.closest<HTMLElement>("[data-practice-bucket-dock]")?.dataset.practiceBucketDock;
    return isPracticeTimeBucket(dockBucket) && dockBucket !== currentBucket
      ? { kind: "bucket", bucket: dockBucket }
      : undefined;
  }

  // If pointer is explicitly over a bucket heading (e.g. collapsed group or left sticky label),
  // treat it as a bucket-level drop rather than a row insert.
  const headingEl = element?.closest<HTMLElement>(".practice-time-group__heading");
  if (headingEl) {
    const groupBucket = headingEl.closest<HTMLElement>("[data-practice-bucket]")?.dataset.practiceBucket;
    if (isPracticeTimeBucket(groupBucket) && groupBucket !== currentBucket) {
      return { kind: "bucket", bucket: groupBucket };
    }
    return undefined;
  }

  // Pure static-slot hit-test across all expanded bucket zones (zero DOM transform feedback).
  const pointerDocY = event.clientY + window.scrollY;
  const zone = zones.find((candidate) => pointerDocY >= candidate.top - 8 && pointerDocY <= candidate.bottom + 8);
  if (zone) {
    return targetForBucketZone(zone, pointerDocY, phrase.id, currentBucket, lastTarget);
  }

  const bucketEl = element?.closest<HTMLElement>("[data-practice-bucket]");
  const bucket = bucketEl?.dataset.practiceBucket;
  if (isPracticeTimeBucket(bucket) && bucket !== currentBucket) {
    return { kind: "bucket", bucket };
  }
  return undefined;
}

export function usePracticeDrag(
  visible: Phrase[],
  onMove: (phrase: Phrase, to: PracticeMoveAction, origin?: DropOrigin) => void,
  canReorder = true,
) {
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const previewRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    phrase: Phrase;
    bucket: PracticeTimeBucket;
    width: number;
    rowHeight: number;
    zone: DragZoneHint;
    target?: PracticeDragTarget;
  } | null>(null);
  const [swipe, setSwipe] = useState<Swipe | null>(null);
  const clearLongPress = useCallback((item: Gesture | null) => {
    if (item?.longPressTimer !== null && item?.longPressTimer !== undefined) {
      window.clearTimeout(item.longPressTimer);
      item.longPressTimer = null;
    }
  }, []);

  const positionPreview = useCallback((start: Gesture, clientX: number, clientY: number) => {
    const preview = previewRef.current;
    if (!preview) return;
    const cardWidth = preview.offsetWidth || Math.min(start.width * 0.78, 300);
    const cardHeight = preview.offsetHeight || Math.min(start.rowHeight, 64);
    const cardX = Math.max(12, Math.min(window.innerWidth - cardWidth - 12, clientX - Math.min(start.grabOffsetX, cardWidth * 0.65)));
    const cardY = Math.max(8, Math.min(window.innerHeight - cardHeight - 8, clientY - cardHeight / 2));
    preview.style.setProperty("--drag-x", `${cardX}px`);
    preview.style.setProperty("--drag-y", `${cardY}px`);
    preview.style.setProperty("--pointer-x", `${clientX}px`);
    preview.style.setProperty("--pointer-y", `${clientY}px`);
  }, []);

  const cancel = useCallback(() => {
    clearLongPress(gesture.current);
    if (gesture.current?.mode === "swipe") resetSwipe(gesture.current.row);
    gesture.current = null;
    setSwipe(null);
    setDrag(null);
  }, [clearLongPress]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") cancel();
    }
    function onTouchMove(event: TouchEvent) {
      const active = gesture.current;
      if (!active) return;
      if ((active.mode === "drag" || active.mode === "grip") && event.cancelable) {
        event.preventDefault();
      }
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", cancel);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("touchmove", onTouchMove);
      clearLongPress(gesture.current);
    };
  }, [cancel, clearLongPress]);

  function activateDrag(start: Gesture, clientX: number, clientY: number, vibrate: boolean) {
    clearLongPress(start);
    start.mode = "drag";
    start.zones = captureBucketZones(start.container, visible);
    suppressClick.current = true;
    try {
      start.container.setPointerCapture(start.pointerId);
    } catch {
      // Pointer capture can throw if the pointer is no longer active.
    }
    positionPreview(start, clientX, clientY);
    setDrag({
      phrase: start.phrase,
      bucket: start.bucket,
      width: start.width,
      rowHeight: start.rowHeight,
      zone: "list",
      target: undefined,
    });
    if (vibrate && typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(10);
    }
  }

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return;
    suppressClick.current = false;
    const element = event.target as Element;
    const row = element.closest<HTMLElement>("[data-practice-id]");
    if (!row) return;
    const control = element.closest("button, a, input, select");
    if (event.pointerType === "mouse" && control && !control.matches(".phrase-row__text")) return;
    const phrase = visible.find(item => item.id === row.dataset.practiceId);
    if (!phrase) return;
    if (typeof row.getAnimations === "function") {
      for (const anim of row.getAnimations()) anim.finish();
    }
    // Keep taps on the row's buttons until the gesture is unambiguous.
    (control ?? event.currentTarget).setPointerCapture(event.pointerId);
    const rect = row.getBoundingClientRect();
    const isGrip = Boolean(element.closest(".phrase-row__grip"));
    const next: Gesture = {
      phrase,
      bucket: practiceTimeBucket(phrase),
      row,
      container: event.currentTarget,
      width: rect.width,
      rowHeight: rect.height,
      grabOffsetX: event.clientX - rect.left,
      grabOffsetY: event.clientY - rect.top,
      zones: [],
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      longPressTimer: null,
      mode: isGrip ? "grip" : "pending",
    };
    const canLongPress = event.pointerType !== "mouse" && !isGrip && (!control || control.matches(".phrase-row__text"));
    if (canLongPress) {
      next.longPressTimer = window.setTimeout(() => {
        if (gesture.current === next && next.mode === "pending") {
          activateDrag(next, next.x, next.y, true);
        }
      }, LONG_PRESS_MS);
    }
    gesture.current = next;
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const start = gesture.current;
    if (!start || event.pointerId !== start.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (start.mode === "pending" || start.mode === "grip") {
      if (Math.hypot(dx, dy) < 9) return;
      clearLongPress(start);
      if (start.mode === "pending" && Math.abs(dx) > 1.5 * Math.abs(dy)) {
        start.mode = "swipe";
      } else if (start.mode === "grip" || event.pointerType === "mouse") {
        start.mode = "drag";
        start.zones = captureBucketZones(event.currentTarget, visible);
      } else {
        return cancel(); // Native vertical scrolling.
      }
      suppressClick.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (start.mode === "swipe") {
      // A mouse drag towards the tabs can start horizontally.
      if (event.pointerType === "mouse" && Math.abs(dy) > 30) {
        resetSwipe(start.row);
        setSwipe(null);
        start.mode = "drag";
        start.zones = captureBucketZones(event.currentTarget, visible);
      } else {
        const next = swipeAt(start, dx, dy);
        const offset = next ? Math.sign(dx) * Math.min(Math.abs(dx), 148) : 0;
        start.row.style.setProperty("--swipe-x", `${offset}px`);
        if (next?.action !== swipe?.action || next?.ready !== swipe?.ready) setSwipe(next);
        return;
      }
    }
    const target = destinationAt(event, start, canReorder);
    start.lastTarget = target;
    const elUnder = document.elementFromPoint(event.clientX, event.clientY);
    const tabBarRect = document.querySelector<HTMLElement>(".practice-queues, .practice-tabs, .practice-chips")?.getBoundingClientRect();
    const nearTabBar = Boolean(tabBarRect && event.clientY <= tabBarRect.bottom + 14);
    const zone: DragZoneHint = target?.kind === "tab" || nearTabBar
      ? "tab"
      : target?.kind === "bucket" || Boolean(elUnder?.closest(".practice-bucket-dropbar"))
        ? "dock"
        : "list";
    if (!drag || drag.zone !== zone || !sameTarget(drag.target, target)) {
      setDrag({
        phrase: start.phrase,
        bucket: start.bucket,
        width: start.width,
        rowHeight: start.rowHeight,
        zone,
        target,
      });
    }
    // Moving the preview alone should not re-render the phrase list.
    positionPreview(start, event.clientX, event.clientY);
  }

  function onPointerUp(event: PointerEvent<HTMLElement>) {
    const start = gesture.current;
    if (!start || event.pointerId !== start.pointerId) return;
    const end = start.mode === "swipe" ? swipeAt(start, event.clientX - start.x, event.clientY - start.y) : null;
    const target: PracticeMoveAction | undefined = start.mode === "drag"
      ? destinationAt(event, start, canReorder)
      : end?.ready
        ? end.action === "remove"
          ? { kind: "remove" }
          : { kind: "tab", status: end.action }
        : undefined;
    let origin: DropOrigin | undefined;
    if (start.mode === "drag") {
      const preview = previewRef.current;
      const rect = preview?.getBoundingClientRect();
      origin = rect && rect.width > 0
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : { x: event.clientX, y: event.clientY };
    } else if (start.mode === "swipe") {
      const rect = start.row.getBoundingClientRect();
      const swipeX = Number.parseFloat(start.row.style.getPropertyValue("--swipe-x")) || 0;
      origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, swipeX };
    }
    cancel();
    if (target && visible.includes(start.phrase)) onMove(start.phrase, target, origin);
  }

  function onClickCapture(event: MouseEvent) {
    if (event.detail && suppressClick.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function onContextMenu(event: MouseEvent) {
    if (gesture.current?.mode === "drag" || suppressClick.current) {
      event.preventDefault();
    }
  }

  function onCancel(event: PointerEvent<HTMLElement>) {
    if (event.type === "lostpointercapture" && event.target !== event.currentTarget) return;
    if (event.pointerId === gesture.current?.pointerId) cancel();
  }

  return {
    drag,
    swipe,
    previewRef,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onClickCapture, onContextMenu, onPointerCancel: onCancel, onLostPointerCapture: onCancel },
  };
}
