import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import {
  isPracticeTimeBucket,
  practiceTimeBucket,
  type PracticeTimeBucket,
} from "@/lib/practice-time-groups";
import { practiceTabs, type Phrase, type PhraseStatus } from "./model";

type Destination = Exclude<PhraseStatus, "pick">;
export type DropPosition = "before" | "after";
export type DropOrigin = { x: number; y: number };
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

type Gesture = {
  phrase: Phrase;
  bucket: PracticeTimeBucket;
  row: HTMLElement;
  width: number;
  rowHeight: number;
  slots: RowSlot[];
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
  if (a.kind === "tab" && b.kind === "tab") return a.status === b.status;
  if (a.kind === "bucket" && b.kind === "bucket") return a.bucket === b.bucket;
  if (a.kind === "row" && b.kind === "row") {
    return a.phraseId === b.phraseId && a.bucket === b.bucket && a.position === b.position;
  }
  return false;
}

function captureRowSlots(container: HTMLElement, visible: Phrase[]): RowSlot[] {
  const byId = new Map(visible.map((item) => [item.id, item]));
  const scrollY = window.scrollY;
  const slots: RowSlot[] = [];
  for (const el of container.querySelectorAll<HTMLElement>("[data-practice-id]")) {
    const id = el.dataset.practiceId;
    if (!id) continue;
    const phrase = byId.get(id);
    if (!phrase) continue;
    const rect = el.getBoundingClientRect();
    slots.push({
      id,
      bucket: practiceTimeBucket(phrase),
      top: rect.top + scrollY,
      bottom: rect.bottom + scrollY,
      mid: (rect.top + rect.bottom) / 2 + scrollY,
    });
  }
  return slots;
}

function isNoOpRowDrop(
  visible: Phrase[],
  draggedId: string,
  currentBucket: PracticeTimeBucket,
  targetId: string,
  targetBucket: PracticeTimeBucket,
  position: DropPosition,
): boolean {
  if (currentBucket !== targetBucket) return false;
  const bucketItems = visible.filter((item) => practiceTimeBucket(item) === targetBucket);
  const currentIndex = bucketItems.findIndex((item) => item.id === draggedId);
  if (currentIndex === -1) return false;
  const siblings = bucketItems.filter((item) => item.id !== draggedId);
  const siblingTargetIndex = siblings.findIndex((item) => item.id === targetId);
  if (siblingTargetIndex === -1) return true;
  const insertIndex = position === "before" ? siblingTargetIndex : siblingTargetIndex + 1;
  return insertIndex === currentIndex;
}

function destinationAt(
  event: PointerEvent,
  start: Gesture,
  visible: Phrase[],
  canReorder: boolean,
): PracticeDragTarget | undefined {
  const { phrase, bucket: currentBucket, slots } = start;
  const element = document.elementFromPoint(event.clientX, event.clientY);
  const tab = element?.closest<HTMLElement>("[data-practice-tab]");
  const status = practiceTabs.find(({ id }) => id === tab?.dataset.practiceTab && id !== phrase.status)?.id;
  if (status) return { kind: "tab", status };

  if (!canReorder) return undefined;

  const dockEl = element?.closest<HTMLElement>("[data-practice-bucket-dock]");
  const dockBucket = dockEl?.dataset.practiceBucketDock;
  if (isPracticeTimeBucket(dockBucket) && dockBucket !== currentBucket) {
    return { kind: "bucket", bucket: dockBucket };
  }

  // Hit-test against untransformed rest slots first so live row displacement
  // during drag never oscillates at row boundaries.
  const pointerDocY = event.clientY + window.scrollY;
  const overList = Boolean(element?.closest(".phrase-grid, .practice-virtual-list, .practice-time-group__list"));
  if (overList && slots.length > 0) {
    const slot = slots.find((item) => pointerDocY >= item.top && pointerDocY <= item.bottom);
    if (slot) {
      if (slot.id === phrase.id) return undefined;
      const position: DropPosition = pointerDocY < slot.mid ? "before" : "after";
      if (!isNoOpRowDrop(visible, phrase.id, currentBucket, slot.id, slot.bucket, position)) {
        return { kind: "row", phraseId: slot.id, bucket: slot.bucket, position };
      }
      return undefined;
    }
  }

  const rowEl = element?.closest<HTMLElement>("[data-practice-id]");
  const targetId = rowEl?.dataset.practiceId;
  if (rowEl && targetId && targetId !== phrase.id) {
    const targetPhrase = visible.find((item) => item.id === targetId);
    if (targetPhrase) {
      const targetBucket = practiceTimeBucket(targetPhrase);
      const rect = rowEl.getBoundingClientRect();
      const position: DropPosition = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
      if (!isNoOpRowDrop(visible, phrase.id, currentBucket, targetId, targetBucket, position)) {
        return { kind: "row", phraseId: targetId, bucket: targetBucket, position };
      }
      return undefined;
    }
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
  const previewRef = useRef<HTMLSpanElement>(null);
  const [drag, setDrag] = useState<{
    phrase: Phrase;
    bucket: PracticeTimeBucket;
    rowHeight: number;
    target?: PracticeDragTarget;
  } | null>(null);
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
    if (typeof row.getAnimations === "function") {
      for (const anim of row.getAnimations()) anim.finish();
    }
    // Keep taps on the row's buttons until the gesture is unambiguous.
    (control ?? event.currentTarget).setPointerCapture(event.pointerId);
    const rect = row.getBoundingClientRect();
    gesture.current = {
      phrase,
      bucket: practiceTimeBucket(phrase),
      row,
      width: rect.width,
      rowHeight: rect.height,
      slots: [],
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
        start.slots = captureRowSlots(event.currentTarget, visible);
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
        start.slots = captureRowSlots(event.currentTarget, visible);
      } else {
        const next = swipeAt(start, dx, dy);
        const offset = next ? Math.sign(dx) * Math.min(Math.abs(dx), 148) : 0;
        start.row.style.setProperty("--swipe-x", `${offset}px`);
        if (next?.action !== swipe?.action || next?.ready !== swipe?.ready) setSwipe(next);
        return;
      }
    }
    const target = destinationAt(event, start, visible, canReorder);
    if (!drag || !sameTarget(drag.target, target)) {
      setDrag({ phrase: start.phrase, bucket: start.bucket, rowHeight: start.rowHeight, target });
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
      ? destinationAt(event, start, visible, canReorder)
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
        : { x: event.clientX, y: Math.min(event.clientY + 28, window.innerHeight - 52) };
    } else if (start.mode === "swipe") {
      const rect = start.row.getBoundingClientRect();
      origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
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
