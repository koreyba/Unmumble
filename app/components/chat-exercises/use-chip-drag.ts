import { useRef, useState, type MouseEvent, type PointerEvent } from "react";

type Drag = { id: number; x: number; y: number; chip: number };
type Lift = { x: number; y: number; chip: number; over: number | null };

// Start from a different order even with just two choices.
export function shuffled<T>(items: T[]) {
  const values = [...items];
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * i);
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

// Hit testing is scoped to the current exercise. The caller owns the meaning of a drop.
export function useChipDrag(
  locate: (root: HTMLDivElement, event: PointerEvent) => number | null,
  place: (chip: number, position: number) => void,
  onLift?: () => void,
) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const [lift, setLift] = useState<Lift | null>(null);

  function cancelDrag() {
    drag.current = null;
    setLift(null);
  }

  function move(event: PointerEvent) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId || !root.current) return;
    if (!moved.current) {
      if (Math.hypot(event.clientX - active.x, event.clientY - active.y) < 5) return;
      moved.current = true;
      onLift?.();
    }
    const bounds = root.current.getBoundingClientRect();
    const half = Math.min(86, bounds.width / 2);
    setLift({
      chip: active.chip,
      over: locate(root.current, event),
      x: Math.min(bounds.width - half, Math.max(half, event.clientX - bounds.left)),
      y: Math.min(bounds.height - 44, Math.max(0, event.clientY - bounds.top - (event.pointerType === "touch" ? 65 : 48))),
    });
  }

  function drop(event: PointerEvent) {
    const active = drag.current;
    if (!active || event.pointerId !== active.id || !root.current) return;
    const position = locate(root.current, event);
    cancelDrag();
    if (moved.current && position !== null) place(active.chip, position);
  }

  function cancelPointer(event: PointerEvent) {
    if (drag.current?.id === event.pointerId) cancelDrag();
  }

  function bind(chip: number, activate: () => void) {
    return {
      "data-lifted": lift?.chip === chip || undefined,
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (!event.isPrimary || event.button !== 0 || drag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        moved.current = false;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, chip };
      },
      onPointerMove: move,
      onPointerUp: drop,
      onLostPointerCapture: cancelPointer,
      onPointerCancel: cancelPointer,
      onClick(event: MouseEvent) {
        // Ignore the synthetic click following pointer capture, but keep keyboard activation.
        if (!moved.current || event.detail === 0) activate();
      },
    };
  }
  return { root, lift, cancelDrag, bind };
}
