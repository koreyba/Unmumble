import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import {
  isPracticeTimeBucket,
  practiceTimeBucket,
  type PracticeTimeBucket,
} from "@/lib/practice-time-groups";
import { practiceTabs, type Phrase, type PhraseStatus } from "./model";

type Destination = Exclude<PhraseStatus, "pick">;
export type PracticeDragTarget =
  | { kind: "tab"; status: Destination }
  | { kind: "bucket"; bucket: PracticeTimeBucket };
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
type Gesture = {
  phrase: Phrase;
  bucket: PracticeTimeBucket;
  row: HTMLElement;
  width: number;
  pointerId: number;
  x: number;
  y: number;
  mode: "pending" | "grip" | "swipe" | "drag";
};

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
  return a.kind === "tab" ? a.status === (b as { kind: "tab"; status: Destination }).status
    : a.bucket === (b as { kind: "bucket"; bucket: PracticeTimeBucket }).bucket;
}

function destinationAt(event: PointerEvent, phrase: Phrase, currentBucket: PracticeTimeBucket): PracticeDragTarget | undefined {
  const element = document.elementFromPoint(event.clientX, event.clientY);
  const tab = element?.closest<HTMLElement>("[data-practice-tab]");
  const status = practiceTabs.find(({ id }) => id === tab?.dataset.practiceTab && id !== phrase.status)?.id;
  if (status) return { kind: "tab", status };
  const bucketEl = element?.closest<HTMLElement>("[data-practice-bucket]");
  const bucket = bucketEl?.dataset.practiceBucket;
  if (isPracticeTimeBucket(bucket) && bucket !== currentBucket) {
    return { kind: "bucket", bucket };
  }
  return undefined;
}

export function usePracticeDrag(visible: Phrase[], onMove: (phrase: Phrase, to: PracticeMoveAction) => void) {
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const previewRef = useRef<HTMLSpanElement>(null);
  const [drag, setDrag] = useState<{ phrase: Phrase; bucket: PracticeTimeBucket; target?: PracticeDragTarget } | null>(null);
  const [swipe, setSwipe] = useState<Swipe | null>(null);
  const cancel = useCallback(() => {
    if (gesture.current?.mode === "swipe") resetSwipe(gesture.current.row);
    gesture.current = null;
    setSwipe(null);
    setDrag(null);
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") cancel();
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", cancel);
    };
  }, [cancel]);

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
    // Keep taps on the row's buttons until the gesture is unambiguous.
    (control ?? event.currentTarget).setPointerCapture(event.pointerId);
    gesture.current = {
      phrase,
      bucket: practiceTimeBucket(phrase),
      row,
      width: row.clientWidth,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      mode: element.closest(".phrase-row__grip") ? "grip" : "pending",
    };
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const start = gesture.current;
    if (!start || event.pointerId !== start.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (start.mode === "pending" || start.mode === "grip") {
      if (Math.hypot(dx, dy) < 9) return;
      if (start.mode === "pending" && Math.abs(dx) > 1.5 * Math.abs(dy)) {
        start.mode = "swipe";
      } else if (start.mode === "grip" || event.pointerType === "mouse") {
        start.mode = "drag";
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
      } else {
        const next = swipeAt(start, dx, dy);
        const offset = next ? Math.sign(dx) * Math.min(Math.abs(dx), 148) : 0;
        start.row.style.setProperty("--swipe-x", `${offset}px`);
        if (next?.action !== swipe?.action || next?.ready !== swipe?.ready) setSwipe(next);
        return;
      }
    }
    const target = destinationAt(event, start.phrase, start.bucket);
    if (!drag || !sameTarget(drag.target, target)) {
      setDrag({ phrase: start.phrase, bucket: start.bucket, target });
    }
    // Moving the preview alone should not re-render the phrase list.
    const preview = previewRef.current;
    if (preview) {
      preview.style.setProperty("--pointer-x", `${event.clientX}px`);
      preview.style.top = `${Math.min(event.clientY + 28, window.innerHeight - 52)}px`;
    }
  }

  function onPointerUp(event: PointerEvent<HTMLElement>) {
    const start = gesture.current;
    if (!start || event.pointerId !== start.pointerId) return;
    const end = start.mode === "swipe" ? swipeAt(start, event.clientX - start.x, event.clientY - start.y) : null;
    const target: PracticeMoveAction | undefined = start.mode === "drag"
      ? destinationAt(event, start.phrase, start.bucket)
      : end?.ready
        ? end.action === "remove"
          ? { kind: "remove" }
          : { kind: "tab", status: end.action }
        : undefined;
    cancel();
    if (target && visible.includes(start.phrase)) onMove(start.phrase, target);
  }

  function onClickCapture(event: MouseEvent) {
    if (event.detail && suppressClick.current) {
      event.preventDefault();
      event.stopPropagation();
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
    handlers: { onPointerDown, onPointerMove, onPointerUp, onClickCapture, onPointerCancel: onCancel, onLostPointerCapture: onCancel },
  };
}
