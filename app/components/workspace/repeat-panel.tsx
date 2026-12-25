import { useEffect, useRef, useState } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { useTranslate } from "@/app/components/interface-language";
import {
  Button,
  ChevronRightIcon,
  ChipButton,
  EmptyState,
  InfoPopover,
  ListSkeleton,
  Notice,
} from "@/app/components/ui";
import type {
  PracticeHistoryEntry,
  PracticeRating,
  ReviewBoard,
  ReviewBoardItem,
  ReviewNewItem,
} from "@/lib/vocabulary/spaced-repetition";
import { getBrowserTimeZone, requestPracticeJson } from "./practice-memory-client";
import {
  findBoardItem,
  formatDue,
  matchesSearch,
  predictFirstReviewItem,
  predictNextReviewItem,
  sortUpcomingItems,
} from "./repeat-format";
import { RepeatHistorySheet } from "./repeat-history-sheet";
import { RepeatRow } from "./repeat-row";
import type { SpeakablePhrase } from "./use-phrase-speech";
import { type DepartGhostHandler, useRepeatMotion } from "./use-repeat-motion";
import { UNDO_MS } from "./use-swipe-removal";

const RESTORE_FLASH_MS = 720;
const UNPRACTICED_PAGE_SIZE = 10;

type EventSnapshot = { rating: PracticeRating; errorContext: string };

type RecentOutcome = {
  key: number;
  phraseId: string;
  text: string;
  eventId?: string;
  previousEvent?: EventSnapshot;
  nextEvent?: EventSnapshot;
  debounced: boolean;
  whenLabel: string;
};

type PendingMove = {
  phraseId: string;
  item: ReviewBoardItem;
  fromDue: boolean;
};

export function RepeatPanel({
  mode,
  returnTo,
  board,
  loading,
  error,
  searchQuery = "",
  onRetry,
  onBoardChange,
  onDepartGhost,
  onPrepareOpen,
  onSpeak,
  speakingId = null,
}: Readonly<{
  mode: "guest" | "account";
  returnTo: string;
  board: ReviewBoard | null;
  loading: boolean;
  error: string;
  searchQuery?: string;
  onRetry: () => void;
  onBoardChange: (next: ReviewBoard) => void;
  onDepartGhost?: DepartGhostHandler;
  onPrepareOpen?: () => void;
  onSpeak?: (phrase: SpeakablePhrase) => void;
  speakingId?: string | null;
}>) {
  const t = useTranslate();
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [contextOpenIds, setContextOpenIds] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<"all" | "struggling">("all");
  const [dueOpen, setDueOpen] = useState(true);
  const [upcomingOpen, setUpcomingOpen] = useState(false);
  const [unpracticedOpen, setUnpracticedOpen] = useState(true);
  const [unpracticedLimit, setUnpracticedLimit] = useState(UNPRACTICED_PAGE_SIZE);
  const [openHelpId, setOpenHelpId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState("");
  const [lastOutcome, setLastOutcome] = useState<RecentOutcome | null>(null);
  const [historyPhraseId, setHistoryPhraseId] = useState<string | null>(null);
  const [historyEntries, setHistoryEntries] = useState<PracticeHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [deletingEventId, setDeletingEventId] = useState<string | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const outcomeKeyRef = useRef(0);
  const mutatingRef = useRef(false);
  const historySeqRef = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const rawDueToday = board?.dueToday ?? [];
  const baseDueToday = pendingMove?.fromDue
    ? rawDueToday.filter((item) => item.phraseId !== pendingMove.phraseId)
    : rawDueToday;
  const rawUpcoming = [...(board?.problematic ?? []), ...(board?.upcoming ?? [])];
  const baseUpcoming = pendingMove
    ? rawUpcoming.some((item) => item.phraseId === pendingMove.phraseId)
      ? rawUpcoming.map((item) => (item.phraseId === pendingMove.phraseId ? pendingMove.item : item))
      : [...rawUpcoming, pendingMove.item]
    : rawUpcoming;

  const allDueToday = baseDueToday.filter((item) => matchesSearch(item, normalizedQuery));
  const allUpcoming = sortUpcomingItems(baseUpcoming.filter((item) => matchesSearch(item, normalizedQuery)));
  const strugglingCount = allDueToday.filter((item) => item.problematic).length
    + allUpcoming.filter((item) => item.problematic).length;
  const dueToday = filter === "struggling" ? allDueToday.filter((item) => item.problematic) : allDueToday;
  const upcoming = filter === "struggling" ? allUpcoming.filter((item) => item.problematic) : allUpcoming;
  const evaluatedAt = board?.evaluatedAt ?? new Date().toISOString();
  const displayTimeZone = getBrowserTimeZone() ?? "UTC";
  const allUnpracticed = (board?.unpracticed ?? [])
    .filter((item) => item.phraseId !== pendingMove?.phraseId && matchesSearch(item, normalizedQuery));
  const unpracticed = filter === "struggling" ? [] : allUnpracticed.slice(0, unpracticedLimit);
  const unpracticedLeft = allUnpracticed.length - unpracticed.length;
  const hasScheduled = allDueToday.length > 0 || allUpcoming.length > 0;
  const hasAny = hasScheduled || allUnpracticed.length > 0;
  const historyItem = findBoardItem(board, historyPhraseId);
  const controlsDisabled = busyId !== null || undoingId !== null || deletingEventId !== null;

  const motion = useRepeatMotion(
    listRef,
    [allDueToday.length, allUpcoming.length, board, dueOpen, filter, pendingMove, unpracticedOpen, upcomingOpen],
    onDepartGhost,
  );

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

  useEffect(() => () => historyAbortRef.current?.abort(), []);

  if (mode === "guest") {
    return (
      <EmptyState
        action={<GuestSignInLink abbreviate={false} returnTo={returnTo} />}
        description={t("repeat.guestDescription")}
        title={t("repeat.guestTitle")}
      />
    );
  }

  if (loading && !board) {
    return <ListSkeleton label={t("library.loadingPhrases")} rows={4} />;
  }

  if (error && !board) {
    return (
      <Notice
        action={<Button onClick={onRetry} size="sm" variant="ghost">{t("repeat.retry")}</Button>}
        tone="danger"
      >
        {error}
      </Notice>
    );
  }

  function closeHistory() {
    historySeqRef.current += 1;
    historyAbortRef.current?.abort();
    setHistoryPhraseId(null);
  }

  function toggleId(setter: typeof setRevealedIds, phraseId: string) {
    setter((current) => {
      const next = new Set(current);
      if (next.has(phraseId)) next.delete(phraseId);
      else next.add(phraseId);
      return next;
    });
  }

  function toggleReveal(phraseId: string) {
    toggleId(setRevealedIds, phraseId);
  }

  function toggleContext(phraseId: string) {
    toggleId(setContextOpenIds, phraseId);
  }

  async function rate(item: ReviewBoardItem | ReviewNewItem, rating: PracticeRating) {
    if (mutatingRef.current) return;
    mutatingRef.current = true;
    setBusyId(item.phraseId);
    setLocalError("");

    const wasInDue = Boolean(board?.dueToday.some((entry) => entry.phraseId === item.phraseId));
    const leavingDue = wasInDue && typeof item.nextDays?.[rating] === "number" && item.nextDays[rating] > 0;
    const nowIso = new Date().toISOString();
    const predictedItem = item.practice
      ? predictNextReviewItem(item, rating, nowIso)
      : predictFirstReviewItem(item, nowIso);
    const movingUp = !wasInDue && item.practice !== null
      && Date.parse(predictedItem.practice.nextReviewAt) < Date.parse(item.practice.nextReviewAt);

    setRevealedIds((current) => {
      const next = new Set(current);
      next.delete(item.phraseId);
      return next;
    });
    setContextOpenIds((current) => {
      const next = new Set(current);
      next.delete(item.phraseId);
      return next;
    });
    if (openHelpId === item.phraseId) setOpenHelpId(null);
    if (lastOutcome?.phraseId === item.phraseId) setLastOutcome(null);

    if (!wasInDue || leavingDue) {
      motion.prepareMove(item, movingUp);
      setPendingMove({ phraseId: item.phraseId, item: predictedItem, fromDue: leavingDue });
    }
    if (movingUp) setRestoredId(item.phraseId);

    try {
      const timeZone = getBrowserTimeZone();
      const data = await requestPracticeJson<{
        result?: {
          debounced?: boolean;
          eventId?: string;
          previousEvent?: EventSnapshot;
          nextEvent?: EventSnapshot;
          practice?: { nextReviewAt: string };
        };
        board?: ReviewBoard;
      }>(
        "/api/practice-memory",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phraseId: item.phraseId, rating, ...(timeZone ? { timeZone } : {}) }),
        },
        t("repeat.saveError"),
      );
      if (!data.board) throw new Error(t("repeat.saveError"));
      const nextBoard = data.board;
      motion.prepareFlip();
      setPendingMove(null);
      onBoardChange(nextBoard);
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
        whenLabel,
      });
    } catch (reason) {
      motion.clearPendingDepart();
      motion.prepareFlip();
      setPendingMove(null);
      setLocalError(reason instanceof Error ? reason.message : t("repeat.saveError"));
    } finally {
      mutatingRef.current = false;
      setBusyId(null);
    }
  }

  async function undoLastOutcome() {
    if (!lastOutcome?.eventId || mutatingRef.current) return;
    const { phraseId, eventId, debounced, previousEvent, nextEvent } = lastOutcome;
    if (debounced && (!previousEvent || !nextEvent)) return;
    mutatingRef.current = true;
    setUndoingId(phraseId);
    setLocalError("");
    try {
      const timeZone = getBrowserTimeZone();
      const data = await requestPracticeJson<{ board?: ReviewBoard }>(
        "/api/practice-memory/history",
        {
          method: debounced ? "PATCH" : "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(debounced && previousEvent && nextEvent
            ? {
                phraseId,
                eventId,
                rating: previousEvent.rating,
                errorContext: previousEvent.errorContext,
                expected: nextEvent,
                ...(timeZone ? { timeZone } : {}),
              }
            : { phraseId, eventId, ...(timeZone ? { timeZone } : {}) }),
        },
        t("repeat.historyError"),
      );
      if (!data.board) throw new Error(t("repeat.historyError"));
      motion.prepareRestore(phraseId);
      onBoardChange(data.board);
      setRestoredId(phraseId);
      setLastOutcome(null);
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : t("repeat.historyError"));
    } finally {
      mutatingRef.current = false;
      setUndoingId(null);
    }
  }

  async function openHistory(item: ReviewBoardItem) {
    setOpenHelpId(null);
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;
    const seq = ++historySeqRef.current;
    setHistoryPhraseId(item.phraseId);
    setHistoryEntries([]);
    setHistoryError("");
    setHistoryLoading(true);
    try {
      const data = await requestPracticeJson<{ entries?: PracticeHistoryEntry[] }>(
        `/api/practice-memory/history?phraseId=${encodeURIComponent(item.phraseId)}&limit=20`,
        { signal: controller.signal },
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

  async function removeHistoryEntry(eventId: string) {
    if (!historyPhraseId || mutatingRef.current) return;
    const activePhraseId = historyPhraseId;
    const seq = historySeqRef.current;
    mutatingRef.current = true;
    setDeletingEventId(eventId);
    setHistoryError("");
    try {
      const timeZone = getBrowserTimeZone();
      const data = await requestPracticeJson<{ board?: ReviewBoard }>(
        "/api/practice-memory/history",
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phraseId: activePhraseId, eventId, ...(timeZone ? { timeZone } : {}) }),
        },
        t("repeat.historyError"),
      );
      if (!data.board) throw new Error(t("repeat.historyError"));
      motion.prepareFlip();
      onBoardChange(data.board);
      if (lastOutcome?.eventId === eventId) setLastOutcome(null);
      if (seq === historySeqRef.current) {
        const nextEntries = historyEntries.filter((entry) => entry.eventId !== eventId);
        setHistoryEntries(nextEntries);
        if (nextEntries.length === 0) closeHistory();
      }
    } catch (reason) {
      if (seq === historySeqRef.current) {
        setHistoryError(reason instanceof Error ? reason.message : t("repeat.historyError"));
      }
    } finally {
      mutatingRef.current = false;
      setDeletingEventId(null);
    }
  }

  const renderRow = (item: ReviewBoardItem | ReviewNewItem, showDueDate: boolean) => (
    <RepeatRow
      busy={controlsDisabled}
      contextOpen={contextOpenIds.has(item.phraseId)}
      evaluatedAt={evaluatedAt}
      helpOpen={openHelpId === item.phraseId}
      item={item}
      key={item.phraseId}
      onHelpOpenChange={(open) => setOpenHelpId(open ? item.phraseId : null)}
      onOpenHistory={item.practice ? () => void openHistory(item) : undefined}
      onPrepareOpen={onPrepareOpen}
      onRate={(rating) => void rate(item, rating)}
      onSpeak={onSpeak}
      onToggleContext={() => toggleContext(item.phraseId)}
      onToggleReveal={() => toggleReveal(item.phraseId)}
      restored={restoredId === item.phraseId}
      revealed={revealedIds.has(item.phraseId)}
      showDueDate={showDueDate}
      showStrugglingFlag={item.problematic}
      speaking={speakingId === item.phraseId}
      timeZone={displayTimeZone}
    />
  );

  if (!hasAny) {
    return (
      <div className="practice-time-groups repeat-board">
        <EmptyState
          description={t("repeat.emptyDescription")}
          title={t("repeat.emptyTitle")}
        />
      </div>
    );
  }

  const strugglingEmpty = filter === "struggling" && dueToday.length === 0 && upcoming.length === 0;

  return (
    <div className="practice-time-groups repeat-board" ref={listRef}>
      <div className="repeat-toolbar">
        <div className="repeat-hint-wrap">
          <p className="repeat-hint">{t("repeat.hint")}</p>
          <InfoPopover
            label={t("repeat.howItWorksTitle")}
            onOpenChange={(open) => setOpenHelpId(open ? "overview" : null)}
            open={openHelpId === "overview"}
            title={t("repeat.howItWorksTitle")}
          >
            {t("repeat.howItWorksBody")}
          </InfoPopover>
        </div>
        <div className="repeat-filters" role="group" aria-label={t("practice.review")}>
          <ChipButton active={filter === "all"} onClick={() => setFilter("all")}>
            {t("trainer.all")}
          </ChipButton>
          <ChipButton
            active={filter === "struggling"}
            count={strugglingCount}
            onClick={() => setFilter("struggling")}
            title={t("repeat.strugglingHint")}
          >
            {t("repeat.problematic")}
          </ChipButton>
          <InfoPopover
            align="end"
            label={t("repeat.problematic")}
            onOpenChange={(open) => setOpenHelpId(open ? "struggling" : null)}
            open={openHelpId === "struggling"}
            title={t("repeat.problematic")}
          >
            {t("repeat.strugglingHint")}
          </InfoPopover>
        </div>
      </div>

      {localError && <Notice tone="danger">{localError}</Notice>}

      {lastOutcome && (
        <Notice
          action={lastOutcome.eventId ? (
            <button disabled={controlsDisabled} onClick={() => void undoLastOutcome()} type="button">
              {t("library.undo")}
            </button>
          ) : undefined}
          className="practice-undo"
          tone="success"
        >
          {lastOutcome.debounced
            ? `${lastOutcome.text} · ${t("repeat.updatedSession")} (${lastOutcome.whenLabel})`
            : `${lastOutcome.text} · ${t("repeat.saved", { when: lastOutcome.whenLabel })}`}
          <span aria-hidden="true" key={lastOutcome.key} style={{ animationDuration: `${UNDO_MS}ms` }} />
        </Notice>
      )}

      {strugglingEmpty && (
        <EmptyState
          action={<Button onClick={() => setFilter("all")} size="sm" variant="soft">{t("library.reset")}</Button>}
          description={t("repeat.allCaughtUp")}
          title={t("repeat.problematic")}
        />
      )}

      {(filter === "all" ? hasScheduled : dueToday.length > 0) && (
        <details
          className="practice-time-group repeat-collapsible repeat-due"
          onToggle={(event) => setDueOpen(event.currentTarget.open)}
          open={dueOpen}
        >
          <summary className="practice-time-group__heading repeat-collapsible__summary">
            <span aria-hidden="true" className="practice-time-group__chevron repeat-collapsible__chevron">
              <ChevronRightIcon size={16} />
            </span>
            <span className="practice-time-group__title">{t("repeat.today")}</span>
            <span className="practice-time-group__count">{dueToday.length}</span>
          </summary>
          <div className="practice-time-group__list">
            {dueToday.length === 0 ? (
              <p className="repeat-group__empty">{t("repeat.allCaughtUp")}</p>
            ) : (
              dueToday.map((item) => renderRow(item, false))
            )}
          </div>
        </details>
      )}

      {unpracticed.length > 0 && (
        <details
          className="practice-time-group repeat-collapsible repeat-unpracticed"
          onToggle={(event) => setUnpracticedOpen(event.currentTarget.open)}
          open={unpracticedOpen}
        >
          <summary className="practice-time-group__heading repeat-collapsible__summary">
            <span aria-hidden="true" className="practice-time-group__chevron repeat-collapsible__chevron">
              <ChevronRightIcon size={16} />
            </span>
            <span className="practice-time-group__title">{t("repeat.unpracticed")}</span>
            <span className="practice-time-group__count">{allUnpracticed.length}</span>
          </summary>
          <div className="practice-time-group__list">
            {unpracticed.map((item) => renderRow(item, false))}
            {unpracticedLeft > 0 && (
              <Button
                className="repeat-unpracticed__more"
                onClick={() => setUnpracticedLimit((current) => current + UNPRACTICED_PAGE_SIZE)}
                size="sm"
                variant="ghost"
              >
                {t("chat.more", { count: unpracticedLeft })}
              </Button>
            )}
          </div>
        </details>
      )}

      {upcoming.length > 0 && (
        filter === "struggling" ? (
          <section aria-labelledby="repeat-upcoming-heading" className="practice-time-group repeat-group repeat-upcoming">
            <h2 className="practice-time-group__heading repeat-group__heading" id="repeat-upcoming-heading">
              <span className="practice-time-group__title">{t("repeat.upcoming")}</span>
              <span className="practice-time-group__count">{upcoming.length}</span>
            </h2>
            <div className="practice-time-group__list">
              {upcoming.map((item) => renderRow(item, true))}
            </div>
          </section>
        ) : (
          <details
            className="practice-time-group repeat-collapsible repeat-upcoming"
            onToggle={(event) => setUpcomingOpen(event.currentTarget.open)}
            open={upcomingOpen}
          >
            <summary className="practice-time-group__heading repeat-collapsible__summary">
              <span aria-hidden="true" className="practice-time-group__chevron repeat-collapsible__chevron">
                <ChevronRightIcon size={16} />
              </span>
              <span className="practice-time-group__title">{t("repeat.upcoming")}</span>
              <span className="practice-time-group__count">{upcoming.length}</span>
            </summary>
            <div className="practice-time-group__list">
              {upcoming.map((item) => renderRow(item, true))}
            </div>
          </details>
        )
      )}

      <RepeatHistorySheet
        controlsDisabled={controlsDisabled}
        entries={historyEntries}
        error={historyError}
        evaluatedAt={evaluatedAt}
        isDue={Boolean(historyItem && board?.dueToday.some((entry) => entry.phraseId === historyItem.phraseId))}
        item={historyItem}
        loading={historyLoading}
        onClose={closeHistory}
        onDelete={(eventId) => void removeHistoryEntry(eventId)}
        open={historyPhraseId !== null}
        timeZone={displayTimeZone}
      />
    </div>
  );
}
