import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { practiceTabs, type Phrase, type PhraseStatus } from "./model";

type Destination = Exclude<PhraseStatus, "pick">;
type Gesture = {
  phrase: Phrase;
  pointerId: number;
  x: number;
  y: number;
  dragging: boolean;
};

function destinationAt(event: PointerEvent, phrase: Phrase) {
  const element = document.elementFromPoint(event.clientX, event.clientY);
  const tab = element?.closest<HTMLElement>("[data-practice-tab]");
  return practiceTabs.find(({ id }) => id === tab?.dataset.practiceTab && id !== phrase.status)?.id;
}

export function usePracticeDrag(visible: Phrase[], onMove: (phrase: Phrase, to: Destination) => void) {
  const gesture = useRef<Gesture | null>(null);
  const previewRef = useRef<HTMLSpanElement>(null);
  const [drag, setDrag] = useState<{ phrase: Phrase; target?: Destination } | null>(null);
  const cancel = useCallback(() => {
    gesture.current = null;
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
    const element = event.target as Element;
    const edit = element.closest("button.phrase-row__text");
    if (!edit && element.closest("button, a, input, select")) return;
    // Leave ordinary touch swipes on the text available for scrolling.
    if (event.pointerType !== "mouse" && !element.closest(".phrase-row__grip")) return;
    const id = element.closest<HTMLElement>("[data-practice-id]")?.dataset.practiceId;
    const phrase = id && visible.find((item) => item.id === id);
    if (!phrase) return;
    // Keep an ordinary click on the edit button until the pointer starts dragging.
    (edit ?? event.currentTarget).setPointerCapture(event.pointerId);
    gesture.current = { phrase, pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const start = gesture.current;
    if (!start || event.pointerId !== start.pointerId) return;
    if (!start.dragging) {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
      start.dragging = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const target = destinationAt(event, start.phrase);
    if (!drag || drag.target !== target) setDrag({ phrase: start.phrase, target });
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
    cancel();
    const target = start.dragging && destinationAt(event, start.phrase);
    if (target && visible.includes(start.phrase)) onMove(start.phrase, target);
  }

  function onCancel(event: PointerEvent<HTMLElement>) {
    if (event.type === "lostpointercapture" && event.target !== event.currentTarget) return;
    if (event.pointerId === gesture.current?.pointerId) cancel();
  }

  return {
    drag,
    previewRef,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onCancel, onLostPointerCapture: onCancel },
  };
}
