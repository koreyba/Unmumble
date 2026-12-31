import { useState } from "react";
import { phraseDetail, type Phrase, type PhraseSort, type PhraseStatus, type Surface } from "./model";
import { practiceReorder } from "./reorder";
import { requestPhraseSave } from "@/lib/pending-save";
import type { DropOrigin } from "./use-practice-drag";
import { rowFlyOrigin, type usePracticeMotion } from "./use-practice-motion";
import { planPracticeTimeReorder, practiceTimeBucket, type PracticeTimeBucket } from "@/lib/practice-time-groups";
import type { WorkspaceData } from "./use-workspace-data";
import { cardMove } from "./card-move";
import { updateStatus } from "./phrase-commands";

type Options = {
  surface: Surface;
  focus: boolean;
  data: WorkspaceData;
  phrases: Phrase[];
  visible: Phrase[];
  motion: ReturnType<typeof usePracticeMotion>;
  phraseSort: PhraseSort;
  expandTimeBuckets: (buckets: PracticeTimeBucket[]) => void;
  loadReviewBoard: () => Promise<void>;
};

export function useCardMoves({
  surface, focus, data, phrases, visible, motion, phraseSort, expandTimeBuckets, loadReviewBoard,
}: Options) {
  const { accountFetch, viewer, allPhrases, setPhrases, setBusyId, setError, setNotice, loadAccount, isCurrentAccount } = data;
  const {
    captureFlipSnapshot, findPracticeRowRect, launchRowGhost, launchFlyToTarget,
    flashLanded, flashTab, clearPulseTab,
  } = motion;
  const [recentlyAdded, setRecentlyAdded] = useState<string | null>(null);

  async function reorderInTimeBucket(
    phrase: Phrase,
    bucket: PracticeTimeBucket,
    insertIndex: number,
    origin?: DropOrigin,
  ) {
    const activeSort = phraseSort === "added_asc" ? "added_asc" : "added_desc";
    const bucketItems = visible.filter((item) => practiceTimeBucket(item) === bucket);
    const updates = planPracticeTimeReorder(bucket, bucketItems, phrase.id, insertIndex, activeSort, new Date());
    if (updates.length === 0) return;

    captureFlipSnapshot(origin ? { dropped: { id: phrase.id, origin } } : undefined);
    expandTimeBuckets([bucket]);
    flashLanded(phrase.id, bucket);
    setBusyId(phrase.id);
    setError("");
    const move = practiceReorder(allPhrases, updates);
    setPhrases(move.apply);
    try {
      const confirm = await move.save(() => { if (viewer) void loadAccount(viewer); }, accountFetch);
      setPhrases(confirm);
    } catch (reason) {
      setPhrases(move.rollback);
      setError(reason instanceof Error ? reason.message : "Could not update the phrase status.");
    } finally {
      setBusyId(null);
    }
  }

  async function changeStatus(id: string, status: PhraseStatus, dragged?: Phrase, origin?: DropOrigin) {
    if (!viewer) {
      const phrase = phrases.find(item => item.id === id);
      if (surface === "library" && phrase && status === "to_learn") requestPhraseSave(phrase.text);
      return;
    }
    const previous = dragged ?? phrases.find((item) => item.id === id);
    if (!previous) return;
    const previousStatus = previous.status;
    const movingRect = surface === "practice" && !dragged ? findPracticeRowRect(id) : null;
    setBusyId(id);
    setError("");
    if (surface === "practice" && status !== "pick") {
      captureFlipSnapshot();
      const movingPhrase = previous;
      if (dragged) {
        launchFlyToTarget(dragged.text, `[data-practice-tab="${status}"]`, origin);
        flashTab(status, 150);
      } else if (movingPhrase.status !== "pick" && movingPhrase.status !== status) {
        if (movingRect) {
          launchRowGhost({ text: movingPhrase.text, sub: phraseDetail(movingPhrase), rect: movingRect }, 0, "move");
        }
        launchFlyToTarget(
          movingPhrase.text,
          `[data-practice-tab="${status}"]`,
          movingRect ? rowFlyOrigin(movingRect) : undefined,
        );
        flashTab(status, 150);
      } else {
        flashTab(status);
      }
    }
    const move = cardMove(previous, status, dragged ? new Date().toISOString() : undefined);
    if (dragged) setPhrases(move.apply);
    try {
      const data = await updateStatus(accountFetch, id, status);
      if (!isCurrentAccount()) return;
      const resolvedStatus = data.status || status;
      setPhrases(move.confirm(data));
      if (
        surface === "practice"
        && (previousStatus === "learning_now" || previousStatus === "learnt" || resolvedStatus === "learning_now" || resolvedStatus === "learnt")
      ) {
        void loadReviewBoard();
      }
      if (surface === "library" && status === "to_learn") {
        setRecentlyAdded(id);
      } else if (status === "to_learn" && !dragged) {
        setNotice(focus ? "Phrase saved" : "Added to To Learn.");
      } else if (status === "pick") {
        setRecentlyAdded(null);
        setNotice("Returned to the catalog.");
      }
    } catch (reason) {
      if (dragged) {
        setPhrases(move.rollback);
        clearPulseTab();
      }
      setError(reason instanceof Error ? reason.message : "Could not update the phrase status.");
    } finally {
      setBusyId(null);
    }
  }

  /** Review saves its own moves. This keeps the other tabs and their counts in step. */
  function applyReviewChange(id: string, changes: Partial<Pick<Phrase, "status" | "translation" | "updated_at">>) {
    setPhrases((current) => current.map((phrase) => phrase.id === id ? { ...phrase, ...changes } : phrase));
    if (changes.status && changes.status !== "pick") flashTab(changes.status);
  }

  async function undoAdded() {
    if (!recentlyAdded) return;
    await changeStatus(recentlyAdded, "pick");
  }

  return { reorderInTimeBucket, changeStatus, applyReviewChange, recentlyAdded, undoAdded };
}
