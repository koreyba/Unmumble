import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type TouchEvent as ReactTouchEvent,
} from "react";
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
  kind: "mouse" | "touch";
  id: number;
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
  x: number;
  y: number;
  lastX: number;
  lastY: number;
  longPressTimer: number | null;
  mode: "pending" | "grip" | "swipe" | "drag";
};

const SWAP_HYSTERESIS_PX = 6;
const MOUSE_DRAG_THRESHOLD_PX = 9;
const TOUCH_HOLD_TOLERANCE_PX = 12;
const LONG_PRESS_MS = 200;

function swipeAt(start: Gesture, dx: number, dy: number, swipeOnly?: Swipe["direction"]): Swipe | null {
  const { phrase, width } = start;
  const index = practiceTabs.findIndex(tab => tab.id === phrase.status);
  if (index < 0 || Math.abs(dx) <= 1.5 * Math.abs(dy)) return null;
  const direction = dx > 0 ? "right" : "left";
  if (swipeOnly && direction !== swipeOnly) return null;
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
  clientX: number,
  clientY: number,
  start: Gesture,
  canReorder: boolean,
  element: Element | null = document.elementFromPoint(clientX, clientY),
): PracticeDragTarget | undefined {
  const { phrase, bucket: currentBucket, zones, lastTarget } = start;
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
  const pointerDocY = clientY + window.scrollY;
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

function findTouchById(list: TouchList, id: number): Touch | null {
  for (let i = 0; i < list.length; i += 1) {
    const item = list.item(i);
    if (item && item.identifier === id) return item;
  }
  return null;
}

export function usePracticeDrag(
  visible: Phrase[],
  onMove: (phrase: Phrase, to: PracticeMoveAction, origin?: DropOrigin) => void,
  canReorder = true,
  swipeOnly?: Swipe["direction"],
) {
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const previewRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    phrase: Phrase;
    bucket: PracticeTimeBucket;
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

  const enterDragMode = (start: Gesture) => {
    clearLongPress(start);
    start.mode = "drag";
    start.zones = captureBucketZones(start.container, visible);
    suppressClick.current = true;
    if (start.kind === "mouse") {
      try {
        start.container.setPointerCapture(start.id);
      } catch {
        // Pointer capture can throw if the pointer is no longer active.
      }
    } else if (document.activeElement instanceof HTMLElement && start.row.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  };

  const updateDrag = (start: Gesture, clientX: number, clientY: number) => {
    const elUnder = document.elementFromPoint(clientX, clientY);
    const target = destinationAt(clientX, clientY, start, canReorder, elUnder);
    start.lastTarget = target;
    const tabBarRect = document.querySelector<HTMLElement>(".practice-queues, .practice-tabs, .practice-chips")?.getBoundingClientRect();
    const nearTabBar = Boolean(tabBarRect && clientY <= tabBarRect.bottom + 14);
    const zone: DragZoneHint = target?.kind === "tab" || nearTabBar
      ? "tab"
      : target?.kind === "bucket" || Boolean(elUnder?.closest(".practice-bucket-dropbar"))
        ? "dock"
        : "list";
    if (!drag || drag.zone !== zone || !sameTarget(drag.target, target)) {
      setDrag({
        phrase: start.phrase,
        bucket: start.bucket,
        rowHeight: start.rowHeight,
        zone,
        target,
      });
    }
    // Moving the preview alone should not re-render the phrase list.
    positionPreview(start, clientX, clientY);
  };

  const updateSwipe = (start: Gesture, dx: number, dy: number) => {
    const next = swipeAt(start, dx, dy, swipeOnly);
    const offset = next ? Math.sign(dx) * Math.min(Math.abs(dx), 148) : 0;
    start.row.style.setProperty("--swipe-x", `${offset}px`);
    if (next?.action !== swipe?.action || next?.ready !== swipe?.ready) setSwipe(next);
  };

  const finishGesture = (start: Gesture, clientX: number, clientY: number) => {
    const end = start.mode === "swipe" ? swipeAt(start, clientX - start.x, clientY - start.y, swipeOnly) : null;
    const target: PracticeMoveAction | undefined = start.mode === "drag"
      ? destinationAt(clientX, clientY, start, canReorder)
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
        : { x: clientX, y: clientY };
    } else if (start.mode === "swipe") {
      const rect = start.row.getBoundingClientRect();
      const swipeX = Number.parseFloat(start.row.style.getPropertyValue("--swipe-x")) || 0;
      origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, swipeX };
    }
    cancel();
    if (target && visible.includes(start.phrase)) onMove(start.phrase, target, origin);
  };

  const activateTouchLongPress = (start: Gesture) => {
    if (gesture.current !== start || start.mode !== "pending") return;
    enterDragMode(start);
    positionPreview(start, start.lastX, start.lastY);
    setDrag({
      phrase: start.phrase,
      bucket: start.bucket,
      rowHeight: start.rowHeight,
      zone: "list",
      target: undefined,
    });
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(10);
    }
  };

  // Drive touch gestures through native capture-phase Touch Events so iOS Safari
  // and Android Chrome never abort a long-press drag with spurious pointercancel.
  const handleWindowTouchMove = useEffectEvent((event: TouchEvent) => {
    const start = gesture.current;
    if (!start || start.kind !== "touch") return;
    const touch = findTouchById(event.changedTouches, start.id) ?? findTouchById(event.touches, start.id);
    if (!touch) return;
    start.lastX = touch.clientX;
    start.lastY = touch.clientY;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (start.mode === "pending") {
      if (Math.hypot(dx, dy) < TOUCH_HOLD_TOLERANCE_PX) return;
      clearLongPress(start);
      if (Math.abs(dx) > 1.5 * Math.abs(dy)) {
        start.mode = "swipe";
        suppressClick.current = true;
        if (event.cancelable) event.preventDefault();
        updateSwipe(start, dx, dy);
      } else {
        cancel(); // Native vertical scrolling.
      }
      return;
    }

    if (start.mode === "grip") {
      if (event.cancelable) event.preventDefault();
      if (Math.hypot(dx, dy) < MOUSE_DRAG_THRESHOLD_PX) return;
      enterDragMode(start);
      updateDrag(start, touch.clientX, touch.clientY);
      return;
    }

    if (start.mode === "swipe") {
      if (event.cancelable) event.preventDefault();
      updateSwipe(start, dx, dy);
      return;
    }

    if (event.cancelable) event.preventDefault();
    updateDrag(start, touch.clientX, touch.clientY);
  });

  const handleWindowTouchEnd = useEffectEvent((event: TouchEvent) => {
    const start = gesture.current;
    if (!start || start.kind !== "touch") return;
    const touch = findTouchById(event.changedTouches, start.id);
    if (!touch && findTouchById(event.touches, start.id)) return;
    if ((start.mode === "drag" || start.mode === "swipe") && event.cancelable) {
      event.preventDefault();
    }
    finishGesture(start, touch?.clientX ?? start.lastX, touch?.clientY ?? start.lastY);
  });

  const handleWindowTouchCancel = useEffectEvent((event: TouchEvent) => {
    const start = gesture.current;
    if (!start || start.kind !== "touch") return;
    const touch = findTouchById(event.changedTouches, start.id);
    if (touch || !findTouchById(event.touches, start.id)) cancel();
  });

  const handleWindowContextMenu = useEffectEvent((event: Event) => {
    if (gesture.current?.kind === "touch" || gesture.current?.mode === "drag" || suppressClick.current) {
      event.preventDefault();
    }
  });

  const handleWindowSelectStart = useEffectEvent((event: Event) => {
    if (gesture.current?.kind === "touch" || gesture.current?.mode === "drag") {
      event.preventDefault();
    }
  });

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") cancel();
    }
    const onTouchMove = (event: TouchEvent) => handleWindowTouchMove(event);
    const onTouchEnd = (event: TouchEvent) => handleWindowTouchEnd(event);
    const onTouchCancel = (event: TouchEvent) => handleWindowTouchCancel(event);
    const onContextMenu = (event: Event) => handleWindowContextMenu(event);
    const onSelectStart = (event: Event) => handleWindowSelectStart(event);

    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", cancel);
    window.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });
    window.addEventListener("touchend", onTouchEnd, { passive: false, capture: true });
    window.addEventListener("touchcancel", onTouchCancel, { capture: true });
    window.addEventListener("contextmenu", onContextMenu, { capture: true });
    window.addEventListener("selectstart", onSelectStart, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("touchmove", onTouchMove, { capture: true });
      window.removeEventListener("touchend", onTouchEnd, { capture: true });
      window.removeEventListener("touchcancel", onTouchCancel, { capture: true });
      window.removeEventListener("contextmenu", onContextMenu, { capture: true });
      window.removeEventListener("selectstart", onSelectStart, { capture: true });
      clearLongPress(gesture.current);
    };
  }, [cancel, clearLongPress]);

  function onTouchStart(event: ReactTouchEvent<HTMLElement>) {
    if (event.touches.length !== 1) {
      if (gesture.current?.kind === "touch" && gesture.current.mode === "pending") cancel();
      return;
    }
    if (gesture.current) return;
    suppressClick.current = false;
    const touch = event.changedTouches[0];
    if (!touch) return;
    const element = event.target as Element;
    const row = element.closest<HTMLElement>("[data-practice-id]");
    if (!row) return;
    const phrase = visible.find((item) => item.id === row.dataset.practiceId);
    if (!phrase) return;
    if (typeof row.getAnimations === "function") {
      for (const anim of row.getAnimations()) anim.finish();
    }
    const rect = row.getBoundingClientRect();
    const isGrip = !swipeOnly && Boolean(element.closest(".phrase-row__grip"));
    const next: Gesture = {
      kind: "touch",
      id: touch.identifier,
      phrase,
      bucket: practiceTimeBucket(phrase),
      row,
      container: event.currentTarget,
      width: rect.width,
      rowHeight: rect.height,
      grabOffsetX: touch.clientX - rect.left,
      grabOffsetY: touch.clientY - rect.top,
      zones: [],
      x: touch.clientX,
      y: touch.clientY,
      lastX: touch.clientX,
      lastY: touch.clientY,
      longPressTimer: null,
      mode: isGrip ? "grip" : "pending",
    };
    if (!isGrip && !swipeOnly) {
      next.longPressTimer = window.setTimeout(() => activateTouchLongPress(next), LONG_PRESS_MS);
    }
    gesture.current = next;
  }

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch") return;
    if (!event.isPrimary || event.button !== 0 || gesture.current) return;
    suppressClick.current = false;
    const element = event.target as Element;
    const row = element.closest<HTMLElement>("[data-practice-id]");
    if (!row) return;
    const control = element.closest("button, a, input, select");
    if (control && !control.matches(".phrase-row__text, .phrase-row__context > button")) return;
    const phrase = visible.find(item => item.id === row.dataset.practiceId);
    if (!phrase) return;
    if (typeof row.getAnimations === "function") {
      for (const anim of row.getAnimations()) anim.finish();
    }
    // Keep clicks on the row's buttons until the gesture is unambiguous.
    (control ?? event.currentTarget).setPointerCapture(event.pointerId);
    const rect = row.getBoundingClientRect();
    gesture.current = {
      kind: "mouse",
      id: event.pointerId,
      phrase,
      bucket: practiceTimeBucket(phrase),
      row,
      container: event.currentTarget,
      width: rect.width,
      rowHeight: rect.height,
      grabOffsetX: event.clientX - rect.left,
      grabOffsetY: event.clientY - rect.top,
      zones: [],
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      longPressTimer: null,
      mode: !swipeOnly && element.closest(".phrase-row__grip") ? "grip" : "pending",
    };
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch") return;
    const start = gesture.current;
    if (!start || start.kind !== "mouse" || event.pointerId !== start.id) return;
    start.lastX = event.clientX;
    start.lastY = event.clientY;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (start.mode === "pending" || start.mode === "grip") {
      if (Math.hypot(dx, dy) < MOUSE_DRAG_THRESHOLD_PX) return;
      if (start.mode === "pending" && Math.abs(dx) > 1.5 * Math.abs(dy)) {
        start.mode = "swipe";
        suppressClick.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      } else if (swipeOnly) {
        return;
      } else {
        enterDragMode(start);
      }
    }
    if (start.mode === "swipe") {
      // A mouse drag towards the tabs can start horizontally.
      if (!swipeOnly && Math.abs(dy) > 30) {
        resetSwipe(start.row);
        setSwipe(null);
        enterDragMode(start);
      } else {
        updateSwipe(start, dx, dy);
        return;
      }
    }
    updateDrag(start, event.clientX, event.clientY);
  }

  function onPointerUp(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch") return;
    const start = gesture.current;
    if (!start || start.kind !== "mouse" || event.pointerId !== start.id) return;
    finishGesture(start, event.clientX, event.clientY);
  }

  function onClickCapture(event: MouseEvent) {
    if (event.detail && suppressClick.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function onCancel(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch") return;
    if (event.type === "lostpointercapture" && event.target !== event.currentTarget) return;
    if (gesture.current?.kind === "mouse" && event.pointerId === gesture.current.id) cancel();
  }

  return {
    drag,
    swipe,
    previewRef,
    handlers: {
      onTouchStart,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onClickCapture,
      onPointerCancel: onCancel,
      onLostPointerCapture: onCancel,
    },
  };
}
