import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { type Translate, useTranslate } from "@/app/components/interface-language";
import {
  BottomSheet,
  Button,
  ChevronRightIcon,
  ChipButton,
  cx,
  EmptyState,
  InfoPopover,
  ListSkeleton,
  Notice,
  PlayIcon,
} from "@/app/components/ui";
import type {
  PracticeHistoryEntry,
  PracticeRating,
  ReviewBoard,
  ReviewBoardItem,
} from "@/lib/vocabulary/spaced-repetition";
import { requestPracticeJson } from "./practice-memory-client";
import type { DropOrigin } from "./use-practice-drag";
import { animateTranslateY, prefersReducedMotion, rowFlyOrigin } from "./use-practice-motion";
import { UNDO_MS } from "./use-swipe-removal";

const MS_PER_DAY = 86_400_000;
const RESTORE_FLASH_MS = 720;

const ratingOptions: Array<{ value: PracticeRating; label: string; hint: string }> = [
  { value: "again", label: "repeat.ratingAgain", hint: "repeat.againHint" },
  { value: "hard", label: "repeat.ratingHard", hint: "repeat.hardHint" },
  { value: "good", label: "repeat.ratingGood", hint: "repeat.goodHint" },
  { value: "easy", label: "repeat.ratingEasy", hint: "repeat.easyHint" },
];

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

type PendingDeparture = {
  phraseId: string;
  item: ReviewBoardItem;
};

type PendingFly = {
  text: string;
  origin: DropOrigin;
};

function formatPast(t: Translate, iso: string, evaluatedAt: string): string {
  const days = Math.floor((Date.parse(evaluatedAt) - Date.parse(iso)) / MS_PER_DAY);
  if (!Number.isFinite(days) || days <= 0) return t("practice.time.today");
  return t("repeat.daysAgo", { count: days });
}

function formatDue(t: Translate, iso: string, evaluatedAt: string): string {
  const diffMs = Date.parse(iso) - Date.parse(evaluatedAt);
  if (!Number.isFinite(diffMs) || diffMs <= 0) return t("practice.time.today");
  const days = Math.max(1, Math.ceil(diffMs / MS_PER_DAY));
  return t("repeat.inDays", { count: days });
}

function formatTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(ms);
}

function trainerHref(item: ReviewBoardItem): string {
  const params = new URLSearchParams({ phrase: item.text, phraseId: item.phraseId, play: "1", from: "practice" });
  return `/trainer?${params.toString()}`;
}

function ratingLabel(t: Translate, rating: PracticeRating): string {
  return t(ratingOptions.find((option) => option.value === rating)?.label ?? "repeat.ratingGood");
}

function matchesSearch(item: ReviewBoardItem, query: string): boolean {
  if (!query) return true;
  const hay = `${item.text} ${item.translation} ${item.context} ${item.practice.lastErrorContext}`.toLowerCase();
  return hay.includes(query);
}

function findBoardItem(board: ReviewBoard | null, phraseId: string | null): ReviewBoardItem | null {
  if (!board || !phraseId) return null;
  return board.dueToday.find((item) => item.phraseId === phraseId)
    ?? board.problematic.find((item) => item.phraseId === phraseId)
    ?? board.upcoming.find((item) => item.phraseId === phraseId)
    ?? null;
}

function RepeatRow({
  item,
  evaluatedAt,
  showStrugglingFlag,
  showDueDate,
  busy,
  restored,
  revealed,
  helpOpen,
  onHelpOpenChange,
  onToggleReveal,
  onRate,
  onOpenHistory,
  onPrepareOpen,
}: Readonly<{
  item: ReviewBoardItem;
  evaluatedAt: string;
  showStrugglingFlag: boolean;
  showDueDate: boolean;
  busy: boolean;
  restored: boolean;
  revealed: boolean;
  helpOpen: boolean;
  onHelpOpenChange: (open: boolean) => void;
  onToggleReveal: () => void;
  onRate: (rating: PracticeRating) => void;
  onOpenHistory: () => void;
  onPrepareOpen?: () => void;
}>) {
  const t = useTranslate();
  const { practice } = item;
  const answerId = `repeat-answer-${item.phraseId}`;
  return (
    <article
      className={cx("repeat-row", restored && "is-just-landed")}
      data-phrase-id={item.phraseId}
    >
      <a
        aria-label={`${t("phrase.open")}: ${item.text}`}
        className="ui-button ui-button--soft ui-button--icon ui-button--sm ui-button--pill phrase-row__play repeat-row__play"
        href={trainerHref(item)}
        onClick={() => onPrepareOpen?.()}
      >
        <PlayIcon size={14} />
      </a>

      <div className="repeat-row__body">
        <div className="repeat-row__heading">
          <span className="repeat-row__text" lang="en">{item.text}</span>
          {showStrugglingFlag && (
            <span className="repeat-row__flag" title={t("repeat.strugglingHint")}>
              <span aria-hidden="true" className="repeat-dot" data-rating="again" />
              {t("repeat.problematic")}
            </span>
          )}
          {showDueDate && (
            <span className="repeat-row__due">{formatDue(t, practice.nextReviewAt, evaluatedAt)}</span>
          )}
        </div>

        {practice.lastErrorContext && (
          <p className="repeat-row__note">{practice.lastErrorContext}</p>
        )}

        {revealed && (
          <div className="repeat-row__answer" id={answerId}>
            <p className="repeat-row__translation">
              {item.translation || t("repeat.noTranslation")}
            </p>
            {item.context && <p className="repeat-row__context" lang="en">{item.context}</p>}
            <div className="repeat-row__ratings-wrap">
              <div className="repeat-row__ratings" role="group" aria-label={`${t("practice.review")}: ${item.text}`}>
                {ratingOptions.map((option) => {
                  const days = item.nextDays?.[option.value];
                  return (
                    <button
                      className="repeat-rating-btn"
                      data-rating={option.value}
                      disabled={busy}
                      key={option.value}
                      onClick={() => onRate(option.value)}
                      title={t(option.hint)}
                      type="button"
                    >
                      <span>{t(option.label)}</span>
                      {typeof days === "number" && (
                        <span className="repeat-rating-btn__days">{t("repeat.daysShort", { count: days })}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              <InfoPopover
                align="end"
                label={`${t("practice.review")} — ${item.text}`}
                onOpenChange={onHelpOpenChange}
                open={helpOpen}
                title={t("practice.review")}
              >
                <span className="repeat-rating-legend">
                  {ratingOptions.map((option) => (
                    <span className="repeat-rating-legend__row" key={option.value}>
                      <strong>{t(option.label)}</strong>
                      {" — "}
                      {t(option.hint)}
                    </span>
                  ))}
                </span>
              </InfoPopover>
            </div>
          </div>
        )}

        <div className="repeat-row__actions">
          <button
            aria-controls={revealed ? answerId : undefined}
            aria-expanded={revealed}
            className="repeat-link-btn"
            data-primary="true"
            onClick={onToggleReveal}
            type="button"
          >
            {t(revealed ? "trainer.hideTranslation" : "repeat.showTranslation")}
          </button>
          <span aria-hidden="true" className="repeat-row__sep">·</span>
          <button className="repeat-link-btn" onClick={onOpenHistory} type="button">
            {t("repeat.history")}
          </button>
        </div>
      </div>
    </article>
  );
}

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
  onFlyPhrase,
  onPrepareOpen,
}: Readonly<{
  mode: "guest" | "account";
  returnTo: string;
  board: ReviewBoard | null;
  loading: boolean;
  error: string;
  searchQuery?: string;
  onRetry: () => void;
  onBoardChange: (next: ReviewBoard) => void;
  onDepartGhost?: (item: { text: string; sub: string; rect: DOMRect }, swipeX?: number, kind?: "delete" | "move") => void;
  onFlyPhrase?: (text: string, target: HTMLElement | string, origin?: DropOrigin) => void;
  onPrepareOpen?: () => void;
}>) {
  const t = useTranslate();
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<"all" | "struggling">("all");
  const [upcomingOpen, setUpcomingOpen] = useState(false);
  const [upcomingPulseKey, setUpcomingPulseKey] = useState(0);
  const [openHelpId, setOpenHelpId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDeparture, setPendingDeparture] = useState<PendingDeparture | null>(null);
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
  const upcomingSummaryRef = useRef<HTMLElement | null>(null);
  const flipRectsRef = useRef<Map<string, DOMRect> | null>(null);
  const pendingFlyRef = useRef<PendingFly | null>(null);
  const outcomeKeyRef = useRef(0);
  const mutatingRef = useRef(false);
  const historySeqRef = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const rawDueToday = board?.dueToday ?? [];
  const baseDueToday = pendingDeparture
    ? rawDueToday.filter((item) => item.phraseId !== pendingDeparture.phraseId)
    : rawDueToday;
  const rawUpcoming = [...(board?.problematic ?? []), ...(board?.upcoming ?? [])];
  const baseUpcoming = pendingDeparture && !rawUpcoming.some((item) => item.phraseId === pendingDeparture.phraseId)
    ? [...rawUpcoming, pendingDeparture.item]
    : rawUpcoming;

  const allDueToday = baseDueToday.filter((item) => matchesSearch(item, normalizedQuery));
  const allUpcoming = baseUpcoming
    .filter((item) => matchesSearch(item, normalizedQuery))
    .sort((a, b) =>
      a.practice.nextReviewAt.localeCompare(b.practice.nextReviewAt)
      || a.phraseId.localeCompare(b.phraseId));
  const strugglingCount = allDueToday.filter((item) => item.problematic).length
    + allUpcoming.filter((item) => item.problematic).length;
  const dueToday = filter === "struggling" ? allDueToday.filter((item) => item.problematic) : allDueToday;
  const upcoming = filter === "struggling" ? allUpcoming.filter((item) => item.problematic) : allUpcoming;
  const evaluatedAt = board?.evaluatedAt ?? new Date().toISOString();
  const hasAny = allDueToday.length > 0 || allUpcoming.length > 0;
  const historyItem = findBoardItem(board, historyPhraseId);
  const controlsDisabled = busyId !== null || undoingId !== null || deletingEventId !== null;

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

  useEffect(() => {
    if (!upcomingPulseKey) return;
    const timer = window.setTimeout(() => setUpcomingPulseKey(0), 420);
    return () => window.clearTimeout(timer);
  }, [upcomingPulseKey]);

  useEffect(() => () => historyAbortRef.current?.abort(), []);

  useLayoutEffect(() => {
    const rects = flipRectsRef.current;
    if (rects) {
      flipRectsRef.current = null;
      const root = listRef.current;
      if (root && !prefersReducedMotion()) {
        for (const el of root.querySelectorAll<HTMLElement>(".repeat-row[data-phrase-id]")) {
          const id = el.dataset.phraseId;
          const prev = id ? rects.get(id) : undefined;
          if (prev) animateTranslateY(el, prev.top - el.getBoundingClientRect().top);
        }
      }
    }

    const fly = pendingFlyRef.current;
    if (fly) {
      pendingFlyRef.current = null;
      onFlyPhrase?.(fly.text, upcomingSummaryRef.current ?? '[role="tab"][aria-selected="true"]', fly.origin);
    }
  }, [allDueToday.length, allUpcoming.length, board, filter, onFlyPhrase, pendingDeparture, upcomingOpen]);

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

  function snapshotRowRects(): Map<string, DOMRect> {
    const rects = new Map<string, DOMRect>();
    const root = listRef.current;
    if (!root || prefersReducedMotion()) return rects;
    for (const el of root.querySelectorAll<HTMLElement>(".repeat-row[data-phrase-id]")) {
      const id = el.dataset.phraseId;
      if (id) rects.set(id, el.getBoundingClientRect());
    }
    return rects;
  }

  function closeHistory() {
    historySeqRef.current += 1;
    historyAbortRef.current?.abort();
    setHistoryPhraseId(null);
  }

  function toggleReveal(phraseId: string) {
    setRevealedIds((current) => {
      const next = new Set(current);
      if (next.has(phraseId)) next.delete(phraseId);
      else next.add(phraseId);
      return next;
    });
  }

  async function rate(item: ReviewBoardItem, rating: PracticeRating) {
    if (mutatingRef.current) return;
    mutatingRef.current = true;
    setBusyId(item.phraseId);
    setLocalError("");

    const wasInDue = Boolean(board?.dueToday.some((entry) => entry.phraseId === item.phraseId));
    const rowRects = snapshotRowRects();
    const departRect = rowRects.get(item.phraseId);
    if (rowRects.size > 0) flipRectsRef.current = rowRects;

    setRevealedIds((current) => {
      const next = new Set(current);
      next.delete(item.phraseId);
      return next;
    });
    if (openHelpId === item.phraseId) setOpenHelpId(null);
    if (lastOutcome?.phraseId === item.phraseId) setLastOutcome(null);

    if (wasInDue) {
      if (departRect) {
        const compactRect = new DOMRect(
          departRect.left,
          departRect.top,
          departRect.width,
          Math.min(departRect.height, 74),
        );
        onDepartGhost?.({ text: item.text, sub: item.practice.lastErrorContext || item.translation, rect: compactRect }, 0, "move");
        pendingFlyRef.current = { text: item.text, origin: rowFlyOrigin(departRect) };
      }
      setUpcomingPulseKey((current) => current + 1);
      setPendingDeparture({ phraseId: item.phraseId, item });
    } else if (departRect) {
      pendingFlyRef.current = { text: item.text, origin: rowFlyOrigin(departRect) };
      setUpcomingPulseKey((current) => current + 1);
    }

    try {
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
          body: JSON.stringify({ phraseId: item.phraseId, rating }),
        },
        t("repeat.saveError"),
      );
      if (!data.board) throw new Error(t("repeat.saveError"));
      const nextBoard = data.board;
      if (!wasInDue) {
        const nextRects = snapshotRowRects();
        if (nextRects.size > 0) flipRectsRef.current = nextRects;
        setRestoredId(item.phraseId);
      }
      setPendingDeparture(null);
      onBoardChange(nextBoard);
      const rawWhen = data.result?.practice?.nextReviewAt
        ? formatDue(t, data.result.practice.nextReviewAt, nextBoard.evaluatedAt)
        : t("practice.time.today");
      const whenLabel = rawWhen ? rawWhen.charAt(0).toLowerCase() + rawWhen.slice(1) : rawWhen;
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
      pendingFlyRef.current = null;
      const nextRects = snapshotRowRects();
      if (nextRects.size > 0) flipRectsRef.current = nextRects;
      setPendingDeparture(null);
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
              }
            : { phraseId, eventId }),
        },
        t("repeat.historyError"),
      );
      if (!data.board) throw new Error(t("repeat.historyError"));
      const nextRects = snapshotRowRects();
      if (nextRects.size > 0) flipRectsRef.current = nextRects;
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
      const data = await requestPracticeJson<{ board?: ReviewBoard }>(
        "/api/practice-memory/history",
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phraseId: activePhraseId, eventId }),
        },
        t("repeat.historyError"),
      );
      if (!data.board) throw new Error(t("repeat.historyError"));
      const nextRects = snapshotRowRects();
      if (nextRects.size > 0) flipRectsRef.current = nextRects;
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

  const renderRow = (item: ReviewBoardItem, showDueDate: boolean) => (
    <RepeatRow
      busy={controlsDisabled}
      evaluatedAt={evaluatedAt}
      helpOpen={openHelpId === item.phraseId}
      item={item}
      key={item.phraseId}
      onHelpOpenChange={(open) => setOpenHelpId(open ? item.phraseId : null)}
      onOpenHistory={() => void openHistory(item)}
      onPrepareOpen={onPrepareOpen}
      onRate={(rating) => void rate(item, rating)}
      onToggleReveal={() => toggleReveal(item.phraseId)}
      restored={restoredId === item.phraseId}
      revealed={revealedIds.has(item.phraseId)}
      showDueDate={showDueDate}
      showStrugglingFlag={item.problematic}
    />
  );

  if (!hasAny) {
    return (
      <div className="practice-time-groups repeat-board">
        <EmptyState
          description={board && board.unpracticedCount > 0 && !normalizedQuery
            ? `${t("repeat.emptyDescription")} ${t("repeat.unpracticedHint", { count: board.unpracticedCount })}`
            : t("repeat.emptyDescription")}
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
            <button
              disabled={controlsDisabled}
              onClick={() => void undoLastOutcome()}
              type="button"
            >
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

      {(filter === "all" || dueToday.length > 0) && (
        <section aria-labelledby="repeat-due-heading" className="practice-time-group repeat-group">
          <h2 className="practice-time-group__heading repeat-group__heading" id="repeat-due-heading">
            <span className="practice-time-group__title">{t("repeat.today")}</span>
            <span className="practice-time-group__count">{dueToday.length}</span>
          </h2>
          <div className="practice-time-group__list">
            {dueToday.length === 0 ? (
              <p className="repeat-group__empty">{t("repeat.allCaughtUp")}</p>
            ) : (
              dueToday.map((item) => renderRow(item, false))
            )}
          </div>
        </section>
      )}

      {upcoming.length > 0 && (
        filter === "struggling" ? (
          <section
            aria-labelledby="repeat-upcoming-heading"
            className={cx("practice-time-group repeat-group repeat-upcoming", upcomingPulseKey > 0 && "is-count-pulsing")}
          >
            <h2
              className="practice-time-group__heading repeat-group__heading"
              id="repeat-upcoming-heading"
              ref={(el) => { upcomingSummaryRef.current = el; }}
            >
              <span className="practice-time-group__title">{t("repeat.upcoming")}</span>
              <span className="practice-time-group__count">{upcoming.length}</span>
            </h2>
            <div className="practice-time-group__list">
              {upcoming.map((item) => renderRow(item, true))}
            </div>
          </section>
        ) : (
          <details
            className={cx("practice-time-group repeat-upcoming", upcomingPulseKey > 0 && "is-count-pulsing")}
            onToggle={(event) => setUpcomingOpen(event.currentTarget.open)}
            open={upcomingOpen}
          >
            <summary className="practice-time-group__heading repeat-upcoming__summary" ref={upcomingSummaryRef}>
              <span aria-hidden="true" className="practice-time-group__chevron repeat-upcoming__chevron">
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

      <BottomSheet
        label={t("repeat.historyTitle")}
        onClose={closeHistory}
        open={historyPhraseId !== null}
      >
        {historyPhraseId !== null && (
          <div className="repeat-history">
            {historyItem && (
              <div className="repeat-history__head">
                <p className="repeat-history__phrase" lang="en">{historyItem.text}</p>
                <p className="repeat-history__summary">
                  <span>{t(historyItem.category === "learning" ? "practice.learning" : "practice.learned")}</span>
                  <span aria-hidden="true">·</span>
                  <span>{t("repeat.stats", {
                    total: historyItem.practice.practiceCount,
                    ok: historyItem.practice.successCount,
                    fail: historyItem.practice.failureCount,
                  })}</span>
                  <span aria-hidden="true">·</span>
                  <span>{t("repeat.last", { when: formatPast(t, historyItem.practice.lastPracticedAt, evaluatedAt) })}</span>
                  <span aria-hidden="true">·</span>
                  <span>{t("repeat.next", { when: formatDue(t, historyItem.practice.nextReviewAt, evaluatedAt) })}</span>
                </p>
              </div>
            )}
            {historyError && <Notice tone="danger">{historyError}</Notice>}
            {historyLoading ? (
              <ListSkeleton label={t("library.loadingPhrases")} rows={3} />
            ) : historyEntries.length === 0 ? (
              <p className="repeat-group__empty">{t("repeat.historyEmpty")}</p>
            ) : (
              <ul className="repeat-history__list">
                {historyEntries.map((entry) => (
                  <li className="repeat-history__item" key={entry.eventId}>
                    <div className="repeat-history__meta">
                      <span className="repeat-history__rating">
                        <span aria-hidden="true" className="repeat-dot" data-rating={entry.rating} />
                        {ratingLabel(t, entry.rating)}
                      </span>
                      <span>{formatTimestamp(entry.practicedAt)}</span>
                      <Button
                        className="repeat-history__delete"
                        disabled={controlsDisabled}
                        onClick={() => void removeHistoryEntry(entry.eventId)}
                        quietDanger
                        size="sm"
                        variant="ghost"
                      >
                        {t("repeat.deleteEntry")}
                      </Button>
                    </div>
                    {entry.errorContext && (
                      <p className="repeat-row__note">{entry.errorContext}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
