import { useEffect, useRef, useState } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { type Translate, useTranslate } from "@/app/components/interface-language";
import {
  BottomSheet,
  Button,
  ChevronRightIcon,
  ChipButton,
  cx,
  EmptyState,
  IconButton,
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
import type { DropOrigin } from "./use-practice-drag";
import { UNDO_MS } from "./use-swipe-removal";

const MS_PER_DAY = 86_400_000;

const ratingOptions: Array<{ value: PracticeRating; label: string; hint: string }> = [
  { value: "again", label: "repeat.ratingAgain", hint: "repeat.againHint" },
  { value: "hard", label: "repeat.ratingHard", hint: "repeat.hardHint" },
  { value: "good", label: "repeat.ratingGood", hint: "repeat.goodHint" },
  { value: "easy", label: "repeat.ratingEasy", hint: "repeat.easyHint" },
];

const RESTORE_FLASH_MS = 720;

type RecentOutcome = {
  key: number;
  phraseId: string;
  text: string;
  eventId?: string;
  previousEvent?: { rating: PracticeRating; errorContext: string };
  debounced: boolean;
  whenLabel: string;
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
  const params = new URLSearchParams({ phrase: item.text, phraseId: item.phraseId, play: "1" });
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

function RepeatRow({
  item,
  evaluatedAt,
  showStrugglingFlag,
  showDueDate,
  busy,
  movingOut,
  restored,
  revealed,
  helpOpen,
  onHelpOpenChange,
  onToggleReveal,
  onRate,
  onOpenHistory,
}: Readonly<{
  item: ReviewBoardItem;
  evaluatedAt: string;
  showStrugglingFlag: boolean;
  showDueDate: boolean;
  busy: boolean;
  movingOut: boolean;
  restored: boolean;
  revealed: boolean;
  helpOpen: boolean;
  onHelpOpenChange: (open: boolean) => void;
  onToggleReveal: () => void;
  onRate: (rating: PracticeRating) => void;
  onOpenHistory: () => void;
}>) {
  const t = useTranslate();
  const { practice } = item;
  return (
    <article
      className={cx("repeat-row", movingOut && "is-moving-out", restored && "is-just-landed")}
      data-phrase-id={item.phraseId}
    >
      <IconButton
        className="phrase-row__play repeat-row__play"
        label={t("phrase.open")}
        onClick={() => {
          window.location.href = trainerHref(item);
        }}
        pill
        size="sm"
        variant="soft"
      >
        <PlayIcon size={14} />
      </IconButton>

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
          <div className="repeat-row__answer">
            <p className="repeat-row__translation">
              {item.translation || t("repeat.noTranslation")}
            </p>
            {item.context && <p className="repeat-row__context" lang="en">{item.context}</p>}
            <div className="repeat-row__ratings-wrap">
              <div className="repeat-row__ratings" role="group" aria-label={t("practice.review")}>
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
                label={t("practice.review")}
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
  onFlyPhrase?: (text: string, selector: string, origin?: DropOrigin) => void;
}>) {
  const t = useTranslate();
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<"all" | "struggling">("all");
  const [upcomingOpen, setUpcomingOpen] = useState(false);
  const [upcomingPulseKey, setUpcomingPulseKey] = useState(0);
  const [openHelpId, setOpenHelpId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState("");
  const [lastOutcome, setLastOutcome] = useState<RecentOutcome | null>(null);
  const [historyItem, setHistoryItem] = useState<ReviewBoardItem | null>(null);
  const [historyEntries, setHistoryEntries] = useState<PracticeHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [deletingEventId, setDeletingEventId] = useState<string | null>(null);
  const outcomeKeyRef = useRef(0);

  useEffect(() => {
    if (!lastOutcome) return;
    const timer = window.setTimeout(() => setLastOutcome(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [lastOutcome]);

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

  const toggleReveal = (phraseId: string) => {
    setRevealedIds((current) => {
      const next = new Set(current);
      if (next.has(phraseId)) next.delete(phraseId);
      else next.add(phraseId);
      return next;
    });
  };

  async function rate(item: ReviewBoardItem, rating: PracticeRating) {
    setBusyId(item.phraseId);
    setLocalError("");
    try {
      const response = await fetch("/api/practice-memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phraseId: item.phraseId, rating }),
      });
      const data = await response.json() as {
        error?: string;
        result?: {
          debounced?: boolean;
          eventId?: string;
          previousEvent?: { rating: PracticeRating; errorContext: string };
          practice?: { nextReviewAt: string };
        };
        board?: ReviewBoard;
      };
      if (!response.ok || !data.board) {
        throw new Error(data.error || t("repeat.saveError"));
      }
      const nextBoard = data.board;
      const wasInDue = Boolean(board?.dueToday.some((entry) => entry.phraseId === item.phraseId));
      const leavesDue = wasInDue && !nextBoard.dueToday.some((entry) => entry.phraseId === item.phraseId);
      setRevealedIds((current) => {
        const next = new Set(current);
        next.delete(item.phraseId);
        return next;
      });
      if (openHelpId === item.phraseId) setOpenHelpId(null);
      let departRect: DOMRect | undefined;
      if (leavesDue && typeof document !== "undefined") {
        let rowEl: HTMLElement | null = null;
        for (const el of document.querySelectorAll<HTMLElement>(".repeat-row[data-phrase-id]")) {
          if (el.dataset.phraseId === item.phraseId) {
            rowEl = el;
            break;
          }
        }
        departRect = rowEl?.getBoundingClientRect();
        if (departRect) {
          const compactRect = new DOMRect(
            departRect.left,
            departRect.top,
            departRect.width,
            Math.min(departRect.height, 74),
          );
          onDepartGhost?.({ text: item.text, sub: item.practice.lastErrorContext || item.translation, rect: compactRect }, 0, "move");
        }
        setUpcomingPulseKey((current) => current + 1);
      }
      onBoardChange(nextBoard);
      if (leavesDue && departRect && typeof window !== "undefined") {
        const origin = {
          x: departRect.left + Math.min(departRect.width * 0.35, 140),
          y: departRect.top + 34,
        };
        // Measure Upcoming after the board collapses so the pill flies into its final resting position.
        window.requestAnimationFrame(() => {
          const targetSelector = document.querySelector("details.repeat-upcoming summary")
            ? "details.repeat-upcoming summary"
            : '[role="tab"][aria-selected="true"]';
          onFlyPhrase?.(item.text, targetSelector, origin);
        });
      }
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
        debounced: Boolean(data.result?.debounced),
        whenLabel,
      });
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : t("repeat.saveError"));
    } finally {
      setBusyId(null);
    }
  }

  async function undoLastOutcome() {
    if (!lastOutcome?.eventId) return;
    const { phraseId, eventId, previousEvent } = lastOutcome;
    setUndoingId(phraseId);
    setLocalError("");
    try {
      const response = await fetch("/api/practice-memory/history", {
        method: previousEvent ? "PATCH" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(previousEvent
          ? { phraseId, eventId, rating: previousEvent.rating, errorContext: previousEvent.errorContext }
          : { phraseId, eventId }),
      });
      const data = await response.json() as { error?: string; board?: ReviewBoard };
      if (!response.ok || !data.board) {
        throw new Error(data.error || t("repeat.historyError"));
      }
      onBoardChange(data.board);
      setRestoredId(phraseId);
      setLastOutcome(null);
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : t("repeat.historyError"));
    } finally {
      setUndoingId(null);
    }
  }

  async function openHistory(item: ReviewBoardItem) {
    setHistoryItem(item);
    setHistoryEntries([]);
    setHistoryError("");
    setHistoryLoading(true);
    try {
      const response = await fetch(`/api/practice-memory/history?phraseId=${encodeURIComponent(item.phraseId)}&limit=20`);
      const data = await response.json() as { entries?: PracticeHistoryEntry[]; error?: string };
      if (!response.ok || !data.entries) {
        throw new Error(data.error || t("repeat.historyError"));
      }
      setHistoryEntries(data.entries);
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : t("repeat.historyError"));
    } finally {
      setHistoryLoading(false);
    }
  }

  async function removeHistoryEntry(eventId: string) {
    if (!historyItem) return;
    setDeletingEventId(eventId);
    setHistoryError("");
    try {
      const response = await fetch("/api/practice-memory/history", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phraseId: historyItem.phraseId, eventId }),
      });
      const data = await response.json() as { error?: string; board?: ReviewBoard };
      if (!response.ok || !data.board) {
        throw new Error(data.error || t("repeat.historyError"));
      }
      onBoardChange(data.board);
      const nextEntries = historyEntries.filter((entry) => entry.eventId !== eventId);
      setHistoryEntries(nextEntries);
      if (nextEntries.length === 0) setHistoryItem(null);
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : t("repeat.historyError"));
    } finally {
      setDeletingEventId(null);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const allDueToday = (board?.dueToday ?? []).filter((item) => matchesSearch(item, normalizedQuery));
  const allUpcoming = [...(board?.problematic ?? []), ...(board?.upcoming ?? [])]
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

  return (
    <div className="practice-time-groups repeat-board">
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
              disabled={undoingId === lastOutcome.phraseId}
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

      {(filter === "all" || dueToday.length > 0) && (
        <section aria-labelledby="repeat-due-heading" className="practice-time-group repeat-group">
          <h3 className="practice-time-group__heading repeat-group__heading" id="repeat-due-heading">
            <span className="practice-time-group__title">{t("repeat.today")}</span>
            <span className="practice-time-group__count">{dueToday.length}</span>
          </h3>
          <div className="practice-time-group__list">
            {dueToday.length === 0 ? (
              <p className="repeat-group__empty">{t("repeat.allCaughtUp")}</p>
            ) : (
              dueToday.map((item) => (
                <RepeatRow
                  busy={busyId === item.phraseId}
                  evaluatedAt={evaluatedAt}
                  helpOpen={openHelpId === item.phraseId}
                  item={item}
                  key={item.phraseId}
                  movingOut={false}
                  onHelpOpenChange={(open) => setOpenHelpId(open ? item.phraseId : null)}
                  onOpenHistory={() => void openHistory(item)}
                  onRate={(rating) => void rate(item, rating)}
                  onToggleReveal={() => toggleReveal(item.phraseId)}
                  restored={restoredId === item.phraseId}
                  revealed={revealedIds.has(item.phraseId)}
                  showDueDate={false}
                  showStrugglingFlag={item.problematic}
                />
              ))
            )}
          </div>
        </section>
      )}

      {upcoming.length > 0 && (
        <details
          className={cx("practice-time-group repeat-upcoming", upcomingPulseKey > 0 && "is-count-pulsing")}
          onToggle={(event) => {
            if (filter === "all") setUpcomingOpen(event.currentTarget.open);
          }}
          open={filter === "struggling" || upcomingOpen}
        >
          <summary className="practice-time-group__heading repeat-upcoming__summary">
            <span aria-hidden="true" className="practice-time-group__chevron repeat-upcoming__chevron">
              <ChevronRightIcon size={16} />
            </span>
            <span className="practice-time-group__title">{t("repeat.upcoming")}</span>
            <span className="practice-time-group__count">{upcoming.length}</span>
          </summary>
          <div className="practice-time-group__list">
            {upcoming.map((item) => (
              <RepeatRow
                busy={busyId === item.phraseId}
                evaluatedAt={evaluatedAt}
                helpOpen={openHelpId === item.phraseId}
                item={item}
                key={item.phraseId}
                movingOut={false}
                onHelpOpenChange={(open) => setOpenHelpId(open ? item.phraseId : null)}
                onOpenHistory={() => void openHistory(item)}
                onRate={(rating) => void rate(item, rating)}
                onToggleReveal={() => toggleReveal(item.phraseId)}
                restored={restoredId === item.phraseId}
                revealed={revealedIds.has(item.phraseId)}
                showDueDate
                showStrugglingFlag={item.problematic}
              />
            ))}
          </div>
        </details>
      )}

      <BottomSheet
        label={t("repeat.historyTitle")}
        onClose={() => setHistoryItem(null)}
        open={historyItem !== null}
      >
        {historyItem && (
          <div className="repeat-history">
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
                        disabled={deletingEventId === entry.eventId}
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
