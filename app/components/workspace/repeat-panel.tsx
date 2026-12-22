import { useEffect, useState } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { type Translate, useTranslate } from "@/app/components/interface-language";
import { Badge, BottomSheet, Button, EmptyState, IconButton, ListSkeleton, Notice, PlayIcon } from "@/app/components/ui";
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

function ratingTone(rating: PracticeRating) {
  return ratingOptions.find((option) => option.value === rating)?.tone ?? "neutral";
}

function RepeatCard({
  item,
  evaluatedAt,
  showStrugglingBadge,
  busy,
  revealed,
  onToggleReveal,
  onRate,
  onOpenHistory,
}: Readonly<{
  item: ReviewBoardItem;
  evaluatedAt: string;
  showStrugglingBadge: boolean;
  busy: boolean;
  revealed: boolean;
  onToggleReveal: () => void;
  onRate: (rating: PracticeRating) => void;
  onOpenHistory: () => void;
}>) {
  const t = useTranslate();
  const { practice } = item;
  return (
    <article className="repeat-card" data-phrase-id={item.phraseId}>
      <div className="repeat-card__header">
        <div className="repeat-card__title-group">
          <span className="repeat-card__text" lang="en">{item.text}</span>
          <div className="repeat-card__badges">
            <Badge tone="neutral">{t(item.category === "learning" ? "practice.learning" : "practice.learned")}</Badge>
            {showStrugglingBadge && <Badge tone="warning">{t("repeat.problematic")}</Badge>}
          </div>
        </div>
        <IconButton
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
      </div>

      <p className="repeat-card__meta">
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
        <p className="repeat-card__error">{practice.lastErrorContext}</p>
      )}

      {revealed && (
        <div className="repeat-card__answer">
          <p className="repeat-card__translation">
            {item.translation || t("repeat.noTranslation")}
          </p>
          {item.context && <p className="repeat-card__context" lang="en">{item.context}</p>}
          <div className="repeat-card__ratings" role="group" aria-label={t("practice.review")}>
            {ratingOptions.map((option) => (
              <Button
                className="repeat-rating-btn"
                data-rating={option.value}
                disabled={busy}
                key={option.value}
                onClick={() => onRate(option.value)}
                size="sm"
                variant="secondary"
              >
                {t(option.label)}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="repeat-card__actions">
        <Button onClick={onToggleReveal} size="sm" variant={revealed ? "ghost" : "soft"}>
          {t(revealed ? "trainer.hideTranslation" : "repeat.showTranslation")}
        </Button>
        <Button onClick={onOpenHistory} size="sm" variant="ghost">
          {t("repeat.history")}
        </Button>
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
  onRetry,
  onBoardChange,
}: Readonly<{
  mode: "guest" | "account";
  returnTo: string;
  board: ReviewBoard | null;
  loading: boolean;
  error: string;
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

  const dueToday = board?.dueToday ?? [];
  const problematic = board?.problematic ?? [];
  const upcoming = board?.upcoming ?? [];
  const evaluatedAt = board?.evaluatedAt ?? new Date().toISOString();
  const hasAny = dueToday.length > 0 || problematic.length > 0 || upcoming.length > 0;

  if (!hasAny) {
    return (
      <div className="repeat-board">
        {notice && <Notice tone="success">{notice}</Notice>}
        <EmptyState
          description={board && board.unpracticedCount > 0
            ? `${t("repeat.emptyDescription")} ${t("repeat.unpracticedHint", { count: board.unpracticedCount })}`
            : t("repeat.emptyDescription")}
          title={t("repeat.emptyTitle")}
        />
      </div>
    );
  }

  return (
    <div className="repeat-board">
      {notice && <Notice tone="success">{notice}</Notice>}
      {localError && <Notice tone="danger">{localError}</Notice>}

      <section aria-labelledby="repeat-due-heading" className="repeat-section">
        <div className="repeat-section__header">
          <h3 id="repeat-due-heading">{t("repeat.today")}</h3>
          <span className="repeat-section__count">{dueToday.length}</span>
        </div>
        {dueToday.length === 0 ? (
          <p className="repeat-section__empty">{t("repeat.allCaughtUp")}</p>
        ) : (
          <div className="repeat-list">
            {dueToday.map((item) => (
              <RepeatCard
                busy={busyId === item.phraseId}
                evaluatedAt={evaluatedAt}
                item={item}
                key={item.phraseId}
                onOpenHistory={() => void openHistory(item)}
                onRate={(rating) => void rate(item, rating)}
                onToggleReveal={() => toggleReveal(item.phraseId)}
                revealed={revealedIds.has(item.phraseId)}
                showStrugglingBadge={item.problematic}
              />
            ))}
          </div>
        )}
      </section>

      {problematic.length > 0 && (
        <section aria-labelledby="repeat-problematic-heading" className="repeat-section">
          <div className="repeat-section__header">
            <h3 id="repeat-problematic-heading">{t("repeat.problematic")}</h3>
            <span className="repeat-section__count">{problematic.length}</span>
          </div>
          <div className="repeat-list">
            {problematic.map((item) => (
              <RepeatCard
                busy={busyId === item.phraseId}
                evaluatedAt={evaluatedAt}
                item={item}
                key={item.phraseId}
                onOpenHistory={() => void openHistory(item)}
                onRate={(rating) => void rate(item, rating)}
                onToggleReveal={() => toggleReveal(item.phraseId)}
                revealed={revealedIds.has(item.phraseId)}
                showStrugglingBadge={false}
              />
            ))}
          </div>
        </section>
      )}

      {upcoming.length > 0 && (
        <details className="repeat-upcoming">
          <summary className="repeat-upcoming__summary">
            <span className="repeat-upcoming__title">{t("repeat.upcoming")}</span>
            <span className="repeat-section__count">{upcoming.length}</span>
          </summary>
          <div className="repeat-list repeat-upcoming__list">
            {upcoming.map((item) => (
              <RepeatCard
                busy={busyId === item.phraseId}
                evaluatedAt={evaluatedAt}
                item={item}
                key={item.phraseId}
                onOpenHistory={() => void openHistory(item)}
                onRate={(rating) => void rate(item, rating)}
                onToggleReveal={() => toggleReveal(item.phraseId)}
                revealed={revealedIds.has(item.phraseId)}
                showStrugglingBadge={false}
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
              <p className="repeat-section__empty">{t("repeat.historyEmpty")}</p>
            ) : (
              <ul className="repeat-history__list">
                {historyEntries.map((entry) => (
                  <li className="repeat-history__item" key={entry.eventId}>
                    <div className="repeat-history__meta">
                      <Badge tone={ratingTone(entry.rating)}>{ratingLabel(t, entry.rating)}</Badge>
                      <span>{formatTimestamp(entry.practicedAt)}</span>
                    </div>
                    {entry.errorContext && (
                      <p className="repeat-history__note">{entry.errorContext}</p>
                    )}
                    <Button
                      disabled={deletingEventId === entry.eventId}
                      onClick={() => void removeHistoryEntry(entry.eventId)}
                      quietDanger
                      size="sm"
                      variant="ghost"
                    >
                      {t("repeat.deleteEntry")}
                    </Button>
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
