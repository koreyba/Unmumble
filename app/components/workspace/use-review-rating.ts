import { useEffect, useRef, useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { reviewAccountHeaders } from "@/lib/vocabulary/review-request";
import type { PracticeRating, ReviewBoard, ReviewBoardItem, ReviewNewItem } from "@/lib/vocabulary/spaced-repetition";
import { getBrowserTimeZone } from "./practice-memory-client";
import { findBoardItem, formatDue } from "./repeat-format";
import type { BoardPatch, PhraseChange, ReviewWrite, SaveReview } from "./review-action-types";
import type { PendingMove } from "./review-list";
import { predictMove, undoRequest } from "./review-move";
import type { RecentOutcome } from "./review-outcome";
import { UNDO_MS } from "./use-swipe-removal";

const RESTORE_FLASH_MS = 720;

type Options = ReviewWrite & {
  board: ReviewBoard | null;
  onBoardPatch: BoardPatch;
  onPhraseChange: PhraseChange;
  setPendingMove: (move: PendingMove | null) => void;
  hideDetails: (id: string) => void;
  rewardEnabled: boolean;
};

export function useReviewRating({
  accountId, board, request, motion, mutatingRef, setPendingMove, onBoardChange, onBoardPatch,
  onPhraseChange, hideDetails, rewardEnabled,
}: Options) {
  const t = useTranslate();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState("");
  const [lastOutcome, setLastOutcome] = useState<RecentOutcome | null>(null);
  const outcomeKeyRef = useRef(0);

  useEffect(() => {
    if (!lastOutcome || undoingId) return;
    const timer = window.setTimeout(() => setLastOutcome(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [lastOutcome, undoingId]);

  useEffect(() => {
    if (!restoredId) return;
    const timer = window.setTimeout(() => setRestoredId(null), RESTORE_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [restoredId]);

  async function rate(item: ReviewBoardItem | ReviewNewItem, rating: PracticeRating, save: SaveReview) {
    if (mutatingRef.current) return;
    mutatingRef.current = true;
    setBusyId(item.phraseId);
    setLocalError("");

    const nowIso = new Date().toISOString();
    const { move, movingUp, leavingReview } = predictMove(board, item, rating, nowIso);
    hideDetails(item.phraseId);
    if (lastOutcome?.phraseId === item.phraseId) setLastOutcome(null);

    if (move) {
      motion.prepareMove(item, movingUp);
      setPendingMove(move);
    }
    if (movingUp && !leavingReview) setRestoredId(item.phraseId);

    try {
      const timeZone = getBrowserTimeZone();
      const body = { phraseId: item.phraseId, rating, ...(timeZone ? { timeZone } : {}) };
      await save("POST", body, t("repeat.saveError"), (data, nextBoard) => {
        motion.prepareFlip();
        onBoardChange(nextBoard);
        const movedToLearned = Boolean(data.result?.movedToLearned);
        if (movedToLearned) {
          onPhraseChange(item.phraseId, {
            status: "learnt",
            updated_at: data.result?.practice?.lastPracticedAt ?? nowIso,
          });
        }
        const nextIsDue = nextBoard.dueToday.some((entry) => entry.phraseId === item.phraseId);
        const rawWhen = data.result?.practice?.nextReviewAt
          ? formatDue(t, data.result.practice.nextReviewAt, nextBoard.evaluatedAt, timeZone ?? "UTC", nextIsDue ? 0 : 1)
          : t("practice.time.today");
        const whenLabel = rawWhen ? rawWhen.charAt(0).toLocaleLowerCase() + rawWhen.slice(1) : rawWhen;
        outcomeKeyRef.current += 1;
        setLastOutcome({
          key: outcomeKeyRef.current,
          phraseId: item.phraseId,
          text: item.text,
          eventId: data.result?.eventId,
          previousEvent: data.result?.debounced ? data.result?.previousEvent : undefined,
          nextEvent: data.result?.debounced ? data.result?.nextEvent : undefined,
          debounced: Boolean(data.result?.debounced),
          progress: rewardEnabled && !data.result?.debounced ? data.progress : undefined,
          whenLabel,
          movedToLearned,
        });
      }, item.practice && board?.autoMoveToLearned && rating !== "again" ? "auto" : undefined);
    } catch (reason) {
      motion.clearPendingDepart();
      motion.prepareFlip();
      setLocalError(reason instanceof Error ? reason.message : t("repeat.saveError"));
    } finally {
      setPendingMove(null);
      mutatingRef.current = false;
      setBusyId(null);
    }
  }

  async function savePhraseStatus(phraseId: string, status: "learning_now" | "learnt") {
    const data = await request<{ translation?: string; updated_at?: string }>(
      "/api/phrases",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(accountId && reviewAccountHeaders(accountId)) },
        body: JSON.stringify({ id: phraseId, status }),
      },
      t("practice.statusError"),
    );
    onPhraseChange(phraseId, {
      status,
      updated_at: data.updated_at ?? new Date().toISOString(),
      ...(data.translation ? { translation: data.translation } : {}),
    });
  }

  async function addToLearned(item: ReviewNewItem) {
    if (!board || mutatingRef.current) return;
    mutatingRef.current = true;
    setBusyId(item.phraseId);
    setLocalError("");
    setLastOutcome(null);
    motion.prepareMove(item, true);
    setPendingMove({ phraseId: item.phraseId, item: null, fromDue: false });
    try {
      await savePhraseStatus(item.phraseId, "learnt");
      onBoardPatch((current) => ({
        ...current,
        unpracticed: current.unpracticed.filter((entry) => entry.phraseId !== item.phraseId),
      }));
      outcomeKeyRef.current += 1;
      setLastOutcome({
        key: outcomeKeyRef.current,
        phraseId: item.phraseId,
        text: item.text,
        debounced: false,
        whenLabel: "",
        movedToLearned: true,
        addedItem: item,
      });
    } catch (reason) {
      motion.clearPendingDepart();
      motion.prepareFlip();
      setLocalError(reason instanceof Error ? reason.message : t("practice.statusError"));
    } finally {
      setPendingMove(null);
      mutatingRef.current = false;
      setBusyId(null);
    }
  }

  async function undoAddToLearned(item: ReviewNewItem) {
    if (!board || mutatingRef.current) return;
    mutatingRef.current = true;
    setUndoingId(item.phraseId);
    setLocalError("");
    try {
      await savePhraseStatus(item.phraseId, "learning_now");
      motion.prepareRestore(item.phraseId);
      onBoardPatch((current) => ({
        ...current,
        unpracticed: [item, ...current.unpracticed.filter((entry) => entry.phraseId !== item.phraseId)],
      }));
      setRestoredId(item.phraseId);
      setLastOutcome(null);
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : t("practice.statusError"));
    } finally {
      mutatingRef.current = false;
      setUndoingId(null);
    }
  }

  async function undoLastOutcome(save: SaveReview) {
    if (lastOutcome?.addedItem) return undoAddToLearned(lastOutcome.addedItem);
    if (!lastOutcome?.eventId || mutatingRef.current) return;
    const { phraseId, movedToLearned } = lastOutcome;
    const undo = undoRequest(lastOutcome);
    if (!undo) return;
    mutatingRef.current = true;
    setUndoingId(phraseId);
    setLocalError("");
    try {
      await save(undo.method, undo.body, t("repeat.historyError"), (_, nextBoard, recovered) => {
        motion.prepareRestore(phraseId);
        onBoardChange(nextBoard);
        if (!recovered && movedToLearned && findBoardItem(nextBoard, phraseId)) {
          onPhraseChange(phraseId, { status: "learning_now", updated_at: nextBoard.evaluatedAt });
        }
        setRestoredId(phraseId);
        setLastOutcome(null);
      }, movedToLearned ? "undo" : undefined);
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : t("repeat.historyError"));
    } finally {
      mutatingRef.current = false;
      setUndoingId(null);
    }
  }

  return {
    rate, addToLearned, undoLastOutcome, lastOutcome, localError, restoredId,
    busy: busyId !== null || undoingId !== null,
    clearError: () => setLocalError(""),
    unconfirmed: (fresh: ReviewBoard) => {
      setLastOutcome(null);
      onBoardChange(fresh);
      setLocalError(t("repeat.unconfirmed"));
    },
    forgetEvent: (id: string) => setLastOutcome(current => current?.eventId === id ? null : current),
  };
}
