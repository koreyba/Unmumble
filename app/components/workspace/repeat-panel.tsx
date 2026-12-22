import { useEffect, useState } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { type Translate, useTranslate } from "@/app/components/interface-language";
import {
  BottomSheet,
  Button,
  ChevronRightIcon,
  EmptyState,
  IconButton,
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

const MS_PER_DAY = 86_400_000;

const ratingOptions: Array<{ value: PracticeRating; label: string; tone: "danger" | "warning" | "success" | "info" }> = [
  { value: "again", label: "repeat.ratingAgain", tone: "danger" },
  { value: "hard", label: "repeat.ratingHard", tone: "warning" },
  { value: "good", label: "repeat.ratingGood", tone: "success" },
  { value: "easy", label: "repeat.ratingEasy", tone: "info" },
];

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
  busy,
  revealed,
  onToggleReveal,
  onRate,
  onOpenHistory,
}: Readonly<{
  item: ReviewBoardItem;
  evaluatedAt: string;
  showStrugglingFlag: boolean;
  busy: boolean;
  revealed: boolean;
  onToggleReveal: () => void;
  onRate: (rating: PracticeRating) => void;
  onOpenHistory: () => void;
}>) {
  const t = useTranslate();
  const { practice } = item;
  return (
    <article className="repeat-row" data-phrase-id={item.phraseId}>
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
            <span className="repeat-row__flag">
              <span aria-hidden="true" className="repeat-dot" data-tone="warning" />
              {t("repeat.problematic")}
            </span>
          )}
        </div>

        <p className="repeat-row__meta">
          <span>{t(item.category === "learning" ? "practice.learning" : "practice.learned")}</span>
          <span aria-hidden="true">·</span>
          <span>{t("repeat.stats", {
            total: practice.practiceCount,
            ok: practice.successCount,
            fail: practice.failureCount,
          })}</span>
          <span aria-hidden="true">·</span>
          <span>{t("repeat.last", { when: formatPast(t, practice.lastPracticedAt, evaluatedAt) })}</span>
          <span aria-hidden="true">·</span>
          <span>{t("repeat.next", { when: formatDue(t, practice.nextReviewAt, evaluatedAt) })}</span>
        </p>

        {practice.lastErrorContext && (
          <p className="repeat-row__note">{practice.lastErrorContext}</p>
        )}

        {revealed && (
          <div className="repeat-row__answer">
            <p className="repeat-row__translation">
              {item.translation || t("repeat.noTranslation")}
            </p>
            {item.context && <p className="repeat-row__context" lang="en">{item.context}</p>}
            <div className="repeat-row__ratings" role="group" aria-label={t("practice.review")}>
              {ratingOptions.map((option) => (
                <button
                  className="repeat-rating-btn"
                  data-rating={option.value}
                  disabled={busy}
                  key={option.value}
                  onClick={() => onRate(option.value)}
                  type="button"
                >
                  <span aria-hidden="true" className="repeat-dot" data-tone={option.tone} />
                  <span>{t(option.label)}</span>
                </button>
              ))}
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
}: Readonly<{
  mode: "guest" | "account";
  returnTo: string;
  board: ReviewBoard | null;
  loading: boolean;
  error: string;
  searchQuery?: string;
  onRetry: () => void;
  onBoardChange: (next: ReviewBoard) => void;
}>) {
  const t = useTranslate();
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [localError, setLocalError] = useState("");
  const [notice, setNotice] = useState("");
  const [historyItem, setHistoryItem] = useState<ReviewBoardItem | null>(null);
  const [historyEntries, setHistoryEntries] = useState<PracticeHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [deletingEventId, setDeletingEventId] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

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
        result?: { debounced?: boolean; practice?: { nextReviewAt: string } };
        board?: ReviewBoard;
      };
      if (!response.ok || !data.board) {
        throw new Error(data.error || t("repeat.saveError"));
      }
      onBoardChange(data.board);
      setRevealedIds((current) => {
        const next = new Set(current);
        next.delete(item.phraseId);
        return next;
      });
      setNotice(data.result?.debounced
        ? t("repeat.updatedSession")
        : t("repeat.saved", {
          when: data.result?.practice?.nextReviewAt
            ? formatDue(t, data.result.practice.nextReviewAt, data.board.evaluatedAt)
            : t("practice.time.today"),
        }));
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : t("repeat.saveError"));
    } finally {
      setBusyId(null);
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
      setNotice(t("repeat.deletedEntry"));
      if (nextEntries.length === 0) setHistoryItem(null);
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : t("repeat.historyError"));
    } finally {
      setDeletingEventId(null);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const dueToday = (board?.dueToday ?? []).filter((item) => matchesSearch(item, normalizedQuery));
  const problematic = (board?.problematic ?? []).filter((item) => matchesSearch(item, normalizedQuery));
  const upcoming = (board?.upcoming ?? []).filter((item) => matchesSearch(item, normalizedQuery));
  const evaluatedAt = board?.evaluatedAt ?? new Date().toISOString();
  const hasAny = dueToday.length > 0 || problematic.length > 0 || upcoming.length > 0;

  if (!hasAny) {
    return (
      <div className="practice-time-groups repeat-board">
        {notice && <Notice tone="success">{notice}</Notice>}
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
      {notice && <Notice tone="success">{notice}</Notice>}
      {localError && <Notice tone="danger">{localError}</Notice>}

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
                item={item}
                key={item.phraseId}
                onOpenHistory={() => void openHistory(item)}
                onRate={(rating) => void rate(item, rating)}
                onToggleReveal={() => toggleReveal(item.phraseId)}
                revealed={revealedIds.has(item.phraseId)}
                showStrugglingFlag={item.problematic}
              />
            ))
          )}
        </div>
      </section>

      {problematic.length > 0 && (
        <section aria-labelledby="repeat-problematic-heading" className="practice-time-group repeat-group">
          <h3 className="practice-time-group__heading repeat-group__heading" id="repeat-problematic-heading">
            <span className="practice-time-group__title">{t("repeat.problematic")}</span>
            <span className="practice-time-group__count">{problematic.length}</span>
          </h3>
          <div className="practice-time-group__list">
            {problematic.map((item) => (
              <RepeatRow
                busy={busyId === item.phraseId}
                evaluatedAt={evaluatedAt}
                item={item}
                key={item.phraseId}
                onOpenHistory={() => void openHistory(item)}
                onRate={(rating) => void rate(item, rating)}
                onToggleReveal={() => toggleReveal(item.phraseId)}
                revealed={revealedIds.has(item.phraseId)}
                showStrugglingFlag={false}
              />
            ))}
          </div>
        </section>
      )}

      {upcoming.length > 0 && (
        <details className="practice-time-group repeat-upcoming">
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
                item={item}
                key={item.phraseId}
                onOpenHistory={() => void openHistory(item)}
                onRate={(rating) => void rate(item, rating)}
                onToggleReveal={() => toggleReveal(item.phraseId)}
                revealed={revealedIds.has(item.phraseId)}
                showStrugglingFlag={false}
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
            <p className="repeat-history__phrase" lang="en">{historyItem.text}</p>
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
                        <span aria-hidden="true" className="repeat-dot" data-tone={entry.rating === "again" ? "danger" : entry.rating === "hard" ? "warning" : entry.rating === "good" ? "success" : "info"} />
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
