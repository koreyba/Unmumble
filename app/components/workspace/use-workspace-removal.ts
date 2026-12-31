import { phraseDetail, type Phrase, type RemovalSnapshot, type Surface } from "./model";
import { useSwipeRemoval } from "./use-swipe-removal";
import { practiceTimeBucket, type PracticeTimeBucket } from "@/lib/practice-time-groups";
import type { WorkspaceData } from "./use-workspace-data";
import type { usePracticeMotion } from "./use-practice-motion";
import { deletePhrase } from "./phrase-commands";

export function useWorkspaceRemoval(surface: Surface, focus: boolean, data: WorkspaceData, loadReviewBoard: () => Promise<void>, boardEvaluatedAt?: string) {
  const { viewer, allPhrases, setPhrases, setBusyId, setError, setNotice, loadAccount, isCurrentAccount } = data;
  const swipe = useSwipeRemoval(allPhrases, boardEvaluatedAt, async batch => {
    await Promise.all(batch.map(phrase => removePhrase(phrase)));
  });

  // Swiped cards were already animated and hidden at the start of the Undo window.
  async function removePhrase(phrase: RemovalSnapshot, motion?: ReturnType<typeof usePracticeMotion>) {
    const swiped = !motion;
    const removingRect = surface === "practice" && motion ? motion.findPracticeRowRect(phrase.id) : null;
    if (!swiped) {
      setBusyId(phrase.id);
      setError("");
    }
    try {
      await deletePhrase(data.accountFetch, phrase, swiped, () => { if (viewer) void loadAccount(viewer); });
      if (!isCurrentAccount()) return;
      if (surface === "practice" && motion) {
        if (removingRect) {
          motion.launchRowGhost({ text: phrase.text, sub: phraseDetail(phrase), rect: removingRect }, 0, "delete");
        }
        motion.captureFlipSnapshot({ duration: 220, easing: "cubic-bezier(.22, 1, .36, 1)" });
      }
      if (focus && !swiped) setNotice("Phrase removed");
      setPhrases((currentPhrases) => phrase.sourceType !== "custom"
        ? currentPhrases.map((currentPhrase) => currentPhrase.id === phrase.id
          ? { ...currentPhrase, status: "pick", updated_at: new Date().toISOString() }
          : currentPhrase)
        : currentPhrases.filter((currentPhrase) => currentPhrase.id !== phrase.id));
      if (surface === "practice") void loadReviewBoard();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove the phrase.");
    } finally {
      if (!swiped) setBusyId(null);
    }
  }

  return { ...swipe, removePhrase };
}

export function removalActions({
  pending, queueRemoval, undoRemoval, removePhrase,
}: ReturnType<typeof useWorkspaceRemoval>, motion: ReturnType<typeof usePracticeMotion>, {
  setError, setNotice,
}: WorkspaceData, grouped: boolean, expandTimeBuckets: (buckets: PracticeTimeBucket[]) => void) {
  const { captureFlipSnapshot, flashRestored, findPracticeRowRect, launchRowGhost } = motion;

  function handleUndoRemoval(phrase?: Phrase) {
    const restoring = phrase ? pending.filter((item) => item === phrase) : pending;
    if (restoring.length === 0) return;
    captureFlipSnapshot({ restoredIds: new Set(restoring.map((item) => item.id)) });
    expandTimeBuckets(restoring.map((item) => practiceTimeBucket(item)));
    flashRestored(restoring);
    undoRemoval(phrase);
  }

  function scheduleRemoval(phrase: Phrase, swipeX = 0) {
    setError("");
    setNotice("");
    const rect = findPracticeRowRect(phrase.id);
    if (rect) {
      launchRowGhost({ text: phrase.text, sub: phraseDetail(phrase), rect }, swipeX, "delete");
    }
    captureFlipSnapshot({
      duration: 200,
      easing: "cubic-bezier(.4, 0, .2, 1)",
      wasGrouped: grouped,
      skipOnGroupToggle: true,
    });
    queueRemoval(phrase);
  }

  return { handleUndoRemoval, scheduleRemoval, removeNow: (phrase: Phrase) => removePhrase(phrase, motion) };
}
