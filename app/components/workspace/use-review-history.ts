import { useEffect, useRef, useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { reviewAccountHeaders } from "@/lib/vocabulary/review-request";
import type { PracticeHistoryEntry, ReviewBoardItem } from "@/lib/vocabulary/spaced-repetition";
import { getBrowserTimeZone } from "./practice-memory-client";
import type { ReviewWrite, SaveReview } from "./review-action-types";

export function useReviewHistory({
  accountId, request, mutatingRef, motion, onBoardChange, onOpen, onDelete,
}: ReviewWrite & { onOpen: () => void; onDelete: (eventId: string) => void }) {
  const t = useTranslate();
  const [historyPhraseId, setHistoryPhraseId] = useState<string | null>(null);
  const [historyEntries, setHistoryEntries] = useState<PracticeHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [deletingEventId, setDeletingEventId] = useState<string | null>(null);
  const historySeqRef = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => historyAbortRef.current?.abort(), []);

  function closeHistory() {
    historySeqRef.current += 1;
    historyAbortRef.current?.abort();
    setHistoryPhraseId(null);
  }

  async function openHistory(item: ReviewBoardItem) {
    onOpen();
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;
    const seq = ++historySeqRef.current;
    setHistoryPhraseId(item.phraseId);
    setHistoryEntries([]);
    setHistoryError("");
    setHistoryLoading(true);
    try {
      const data = await request<{ entries?: PracticeHistoryEntry[] }>(
        `/api/practice-memory/history?phraseId=${encodeURIComponent(item.phraseId)}&limit=20`,
        { signal: controller.signal, headers: accountId ? reviewAccountHeaders(accountId) : undefined },
        t("repeat.historyError"),
      );
      if (!data.entries) throw new Error(t("repeat.historyError"));
      if (seq === historySeqRef.current) setHistoryEntries(data.entries);
    } catch (reason) {
      if (reason instanceof Error && reason.name === "AbortError") return;
      if (seq === historySeqRef.current) {
        setHistoryError(reason instanceof Error ? reason.message : t("repeat.historyError"));
      }
    } finally {
      if (seq === historySeqRef.current) setHistoryLoading(false);
    }
  }

  async function removeHistoryEntry(eventId: string, save: SaveReview) {
    if (!historyPhraseId || mutatingRef.current) return;
    const activePhraseId = historyPhraseId;
    const seq = historySeqRef.current;
    mutatingRef.current = true;
    setDeletingEventId(eventId);
    setHistoryError("");
    try {
      const timeZone = getBrowserTimeZone();
      const body = { phraseId: activePhraseId, eventId, ...(timeZone ? { timeZone } : {}) };
      await save("DELETE", body, t("repeat.historyError"), (_, nextBoard) => {
        motion.prepareFlip();
        onBoardChange(nextBoard);
        onDelete(eventId);
        if (seq === historySeqRef.current) {
          const nextEntries = historyEntries.filter((entry) => entry.eventId !== eventId);
          setHistoryEntries(nextEntries);
          if (nextEntries.length === 0) closeHistory();
        }
      });
    } catch (reason) {
      if (seq === historySeqRef.current) {
        setHistoryError(reason instanceof Error ? reason.message : t("repeat.historyError"));
      }
    } finally {
      mutatingRef.current = false;
      setDeletingEventId(null);
    }
  }

  return {
    historyPhraseId, historyEntries, historyLoading, historyError, deletingEventId,
    closeHistory, openHistory, removeHistoryEntry,
  };
}
