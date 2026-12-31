import type { PracticeTimeBucket } from "@/lib/practice-time-groups";
import { practiceTabs, type Phrase, type PhraseStatus } from "./model.ts";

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

export type RowSlot = {
  id: string;
  bucket: PracticeTimeBucket;
  top: number;
  bottom: number;
  mid: number;
};

export type BucketZone = {
  bucket: PracticeTimeBucket;
  top: number;
  bottom: number;
  slots: RowSlot[];
};

const SWAP_HYSTERESIS_PX = 6;

export function swipeAt(start: { phrase: Phrase; width: number }, dx: number, dy: number, swipeOnly?: Swipe["direction"]): Swipe | null {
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

export function sameTarget(a?: PracticeDragTarget, b?: PracticeDragTarget): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "tab" && b.kind === "tab") return a.status === b.status;
  if (a.kind === "bucket" && b.kind === "bucket") return a.bucket === b.bucket;
  if (a.kind === "row" && b.kind === "row") {
    return a.phraseId === b.phraseId && a.bucket === b.bucket && a.position === b.position;
  }
  return false;
}

export function targetForBucketZone(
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

export function resolveRowInsertIndex(
  bucketItems: readonly Phrase[],
  draggedId: string,
  targetPhraseId: string,
  position: DropPosition,
): number {
  const siblings = bucketItems.filter((item) => item.id !== draggedId);
  const targetIndex = siblings.findIndex((item) => item.id === targetPhraseId);
  if (targetIndex === -1) return -1;
  return position === "before" ? targetIndex : targetIndex + 1;
}
