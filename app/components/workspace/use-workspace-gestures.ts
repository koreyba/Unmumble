import { useMemo } from "react";
import { TOUR_WORD_ID, type Phrase, type PhraseSort, type PhraseStatus } from "./model";
import { usePracticeDrag } from "./use-practice-drag";
import { practiceTimeBucket } from "@/lib/practice-time-groups";
import { resolveRowInsertIndex, type Swipe } from "./practice-drag-targets";
import type { WorkspaceData } from "./use-workspace-data";
import type { useCardMoves } from "./use-card-moves";
import type { usePracticeMotion } from "./use-practice-motion";

type Options = {
  tour: boolean;
  direction?: Swipe["direction"];
  data: WorkspaceData;
  visible: Phrase[];
  canGroupByTime: boolean;
  phraseSort: PhraseSort;
  motion: ReturnType<typeof usePracticeMotion>;
  moves: ReturnType<typeof useCardMoves>;
  scheduleRemoval: (phrase: Phrase, swipeX?: number) => void;
  selectPracticeTab: (tab: PhraseStatus) => void;
  setRestored: (restored: boolean) => void;
  setReviewBoard: (board: null) => void;
};

export function useWorkspaceGestures({
  tour, direction, data, visible, canGroupByTime, phraseSort, motion, moves,
  scheduleRemoval, selectPracticeTab, setRestored, setReviewBoard,
}: Options) {
  const { busyId, setPhrases } = data;
  const { flashTab, launchFlyToTarget } = motion;
  const { changeStatus, reorderInTimeBucket } = moves;
  const { drag, swipe, handlers, previewRef } = usePracticeDrag(visible, (phrase, action, origin) => {
    if (busyId) return;
    if (tour) {
      if (!direction || phrase.id !== TOUR_WORD_ID || action.kind !== "tab" || origin?.swipeX === undefined) return;
      launchFlyToTarget(phrase.text, `[data-practice-tab="${action.status}"]`, origin);
      flashTab(action.status, 150);
      setPhrases(items => items.map(item => item.id === phrase.id ? { ...item, status: action.status } : item));
      setReviewBoard(null);
      if (direction === "left") {
        setRestored(true);
        selectPracticeTab(action.status);
      }
      return;
    }
    if (action.kind === "remove") {
      scheduleRemoval(phrase, origin?.swipeX ?? 0);
    } else if (action.kind === "tab") {
      void changeStatus(phrase.id, action.status, phrase, origin);
    } else if (action.kind === "row") {
      const bucketItems = visible.filter((item) => practiceTimeBucket(item) === action.bucket);
      const insertIndex = resolveRowInsertIndex(bucketItems, phrase.id, action.phraseId, action.position);
      if (insertIndex === -1) return;
      void reorderInTimeBucket(phrase, action.bucket, insertIndex, origin);
    } else {
      const siblingsCount = visible.filter((item) => item.id !== phrase.id && practiceTimeBucket(item) === action.bucket).length;
      const insertIndex = phraseSort === "added_asc" ? siblingsCount : 0;
      void reorderInTimeBucket(phrase, action.bucket, insertIndex, origin);
    }
  }, canGroupByTime, direction);

  const dragShifts = useMemo(() => {
    const shifts = new Map<string, number>();
    const rowTarget = drag?.target;
    if (!drag || rowTarget?.kind !== "row" || rowTarget.bucket !== drag.bucket) return shifts;
    const bucketItems = visible.filter((item) => practiceTimeBucket(item) === drag.bucket);
    const fromIdx = bucketItems.findIndex((item) => item.id === drag.phrase.id);
    if (fromIdx === -1) return shifts;
    const toIdx = resolveRowInsertIndex(bucketItems, drag.phrase.id, rowTarget.phraseId, rowTarget.position);
    if (toIdx === -1) return shifts;
    if (toIdx < fromIdx) {
      for (let i = toIdx; i < fromIdx; i += 1) shifts.set(bucketItems[i].id, drag.rowHeight);
    } else if (toIdx > fromIdx) {
      for (let i = fromIdx + 1; i <= toIdx; i += 1) shifts.set(bucketItems[i].id, -drag.rowHeight);
    }
    return shifts;
  }, [drag, visible]);

  return { drag, swipe, handlers, previewRef, dragShifts };
}
