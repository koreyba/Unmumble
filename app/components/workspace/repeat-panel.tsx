import { useRef } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Button, ButtonLink, EmptyState, ListSkeleton, Notice, ProgressIcon } from "@/app/components/ui";
import type { ReviewBoard, ReviewBoardItem, ReviewNewItem } from "@/lib/vocabulary/spaced-repetition";
import { getBrowserTimeZone, requestPracticeJson } from "./practice-memory-client";
import { findBoardItem } from "./repeat-format";
import type { BoardPatch, InvalidateReview, PhraseChange } from "./review-action-types";
import { ReviewGroups } from "./review-groups";
import { ReviewOutcome } from "./review-outcome";
import { ReviewToolbar } from "./review-toolbar";
import { RepeatHistorySheet } from "./repeat-history-sheet";
import { RepeatRow } from "./repeat-row";
import type { SpeakablePhrase } from "./use-phrase-speech";
import { type DepartGhostHandler, useRepeatMotion } from "./use-repeat-motion";
import { useReviewCommand } from "./use-review-command";
import { useReviewDetails } from "./use-review-details";
import { useReviewHistory } from "./use-review-history";
import { useReviewList } from "./use-review-list";
import { useReviewRating } from "./use-review-rating";
import { useReviewSetting } from "./use-review-setting";

export function RepeatPanel({
  accountId,
  writing,
  invalidateReview,
  board,
  loading,
  error,
  searchQuery = "",
  onRetry,
  onBoardChange,
  onBoardPatch,
  onDepartGhost,
  onPhraseChange,
  onPrepareOpen,
  onReveal,
  request = requestPracticeJson,
  onSpeak,
  preview = false,
  showProgress = false,
  speakingId = null,
}: Readonly<{
  accountId?: string;
  writing?: boolean;
  invalidateReview?: InvalidateReview;
  board: ReviewBoard | null;
  loading: boolean;
  error: string;
  searchQuery?: string;
  onRetry: () => void;
  onBoardChange: (next: ReviewBoard) => void;
  /** For changes made without a new board from the server: applies to the newest board, not the one on screen at the click. */
  onBoardPatch: BoardPatch;
  onDepartGhost?: DepartGhostHandler;
  onPhraseChange: PhraseChange;
  onPrepareOpen?: () => void;
  onReveal?: () => void;
  request?: typeof requestPracticeJson;
  onSpeak?: (phrase: SpeakablePhrase) => void;
  preview?: boolean;
  showProgress?: boolean;
  speakingId?: string | null;
}>) {
  const t = useTranslate();
  const listRef = useRef<HTMLDivElement | null>(null);
  const mutatingRef = useRef(false);
  const list = useReviewList(board, searchQuery);
  const { allDueToday, allUpcoming, dueOpen, filter, pendingMove, unpracticedOpen, upcomingOpen } = list;
  const {
    revealedIds, contextOpenIds, openHelpId, setOpenHelpId, toggleReveal, toggleContext, hideDetails,
  } = useReviewDetails(onReveal);
  const evaluatedAt = board?.evaluatedAt ?? new Date().toISOString();
  const displayTimeZone = getBrowserTimeZone() ?? "UTC";
  const motion = useRepeatMotion(
    listRef,
    [allDueToday.length, allUpcoming.length, board, dueOpen, filter, pendingMove, unpracticedOpen, upcomingOpen],
    onDepartGhost,
  );

  const transport = { accountId, request, mutatingRef };
  const write = { ...transport, motion, onBoardChange };
  const rating = useReviewRating({
    ...write, board, onBoardPatch, onPhraseChange, hideDetails,
    setPendingMove: list.setPendingMove, rewardEnabled: showProgress && !preview,
  });
  const { lastOutcome, localError, restoredId, rate, addToLearned, undoLastOutcome } = rating;
  const {
    historyPhraseId, historyEntries, historyError, historyLoading, deletingEventId,
    closeHistory, openHistory, removeHistoryEntry,
  } = useReviewHistory({
    ...write, onOpen: () => setOpenHelpId(null), onDelete: rating.forgetEvent,
  });
  const { recovery, save } = useReviewCommand(accountId, request, onPhraseChange, (fresh) => {
    closeHistory();
    motion.clearPendingDepart();
    rating.unconfirmed(fresh);
  }, invalidateReview);
  const historyItem = findBoardItem(board, historyPhraseId);
  const controlsDisabled = Boolean(writing) || rating.busy || deletingEventId !== null;
  const { savingAutoMove, ...setting } = useReviewSetting({
    ...transport, enabled: Boolean(board), onBoardPatch, onStart: rating.clearError,
    onError: () => setOpenHelpId("settings"),
  });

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

  if (recovery) {
    return (
      <Notice
        action={<Button disabled={!recovery.retry} onClick={recovery.retry} size="sm" variant="ghost">{t("repeat.retry")}</Button>}
        tone="warning"
      >
        {recovery.saved ? t("repeat.savedRefresh") : t("repeat.unconfirmed")} {t("repeat.loadError")}
      </Notice>
    );
  }

  const renderRow = (item: ReviewBoardItem | ReviewNewItem, showDueDate: boolean) => (
    <RepeatRow
      busy={controlsDisabled || savingAutoMove}
      contextOpen={contextOpenIds.has(item.phraseId)}
      evaluatedAt={evaluatedAt}
      helpOpen={openHelpId === item.phraseId}
      item={item}
      key={item.phraseId}
      onAddToLearned={item.practice ? undefined : () => void addToLearned(item)}
      onHelpOpenChange={(open) => setOpenHelpId(open ? item.phraseId : null)}
      onOpenHistory={item.practice ? () => void openHistory(item) : undefined}
      onPrepareOpen={onPrepareOpen}
      preview={preview}
      onRate={(rating) => void rate(item, rating, save)}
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

  const outcomeNotice = lastOutcome && (
    <ReviewOutcome lastOutcome={lastOutcome} controlsDisabled={controlsDisabled} undoLastOutcome={() => undoLastOutcome(save)} />
  );

  const progressLink = showProgress && board && !controlsDisabled && !list.normalizedQuery && board.dueToday.length === 0 && (
    <ButtonLink href="/progress" native size="sm"><ProgressIcon size={16} /> {t("progress.title")}</ButtonLink>
  );

  if (!list.hasAny) {
    return (
      <div className="practice-time-groups repeat-board" ref={listRef}>
        {localError && <Notice tone="danger">{localError}</Notice>}
        {outcomeNotice}
        <EmptyState
          action={progressLink}
          description={t("repeat.emptyDescription")}
          title={t("repeat.emptyTitle")}
        />
      </div>
    );
  }

  return (
    <div className="practice-time-groups repeat-board" ref={listRef}>
      <ReviewToolbar
        {...setting}
        preview={preview}
        openHelpId={openHelpId}
        setOpenHelpId={setOpenHelpId}
        filter={filter}
        setFilter={list.setFilter}
        strugglingCount={list.strugglingCount}
        autoMove={Boolean(board?.autoMoveToLearned)}
        controlsDisabled={controlsDisabled}
      />

      {localError && <Notice tone="danger">{localError}</Notice>}

      {outcomeNotice}

      <ReviewGroups list={list} preview={preview} progressLink={progressLink} renderRow={renderRow} />

      <RepeatHistorySheet
        controlsDisabled={controlsDisabled}
        entries={historyEntries}
        error={historyError}
        evaluatedAt={evaluatedAt}
        isDue={Boolean(historyItem && board?.dueToday.some((entry) => entry.phraseId === historyItem.phraseId))}
        item={historyItem}
        loading={historyLoading}
        onClose={closeHistory}
        onDelete={(eventId) => void removeHistoryEntry(eventId, save)}
        open={historyPhraseId !== null}
        timeZone={displayTimeZone}
      />
    </div>
  );
}
