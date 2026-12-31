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
import { practiceTimeBucket, type PracticeTimeBucket } from "@/lib/practice-time-groups";
import type { Phrase } from "./model";
import { captureBucketZones, destinationAt } from "./practice-drop-zones";
import {
  sameTarget,
  swipeAt,
  type BucketZone,
  type DragZoneHint,
  type DropOrigin,
  type PracticeDragTarget,
  type PracticeMoveAction,
  type Swipe,
} from "./practice-drag-targets";

export type { DragZoneHint, DropOrigin, DropPosition, PracticeDragTarget, PracticeMoveAction, Swipe } from "./practice-drag-targets";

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

const MOUSE_DRAG_THRESHOLD_PX = 9;
const TOUCH_HOLD_TOLERANCE_PX = 12;
const LONG_PRESS_MS = 200;

function resetSwipe(row: HTMLElement) {
  row.style.removeProperty("--swipe-x");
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
