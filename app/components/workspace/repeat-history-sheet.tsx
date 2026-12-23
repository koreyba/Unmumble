import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button, ListSkeleton, Notice } from "@/app/components/ui";
import type { PracticeHistoryEntry, ReviewBoardItem } from "@/lib/vocabulary/spaced-repetition";
import { formatDue, formatPast, formatTimestamp, ratingLabel } from "./repeat-format";

export function RepeatHistorySheet({
  open,
  item,
  isDue = false,
  evaluatedAt,
  timeZone,
  entries,
  loading,
  error,
  controlsDisabled,
  onClose,
  onDelete,
}: Readonly<{
  open: boolean;
  item: ReviewBoardItem | null;
  isDue?: boolean;
  evaluatedAt: string;
  timeZone?: string;
  entries: readonly PracticeHistoryEntry[];
  loading: boolean;
  error: string;
  controlsDisabled: boolean;
  onClose: () => void;
  onDelete: (eventId: string) => void;
}>) {
  const t = useTranslate();
  return (
    <BottomSheet label={t("repeat.historyTitle")} onClose={onClose} open={open}>
      {open && (
        <div className="repeat-history">
          {item && (
            <div className="repeat-history__head">
              <p className="repeat-history__phrase" lang="en">{item.text}</p>
              <p className="repeat-history__summary">
                <span>{t(item.category === "learning" ? "practice.learning" : "practice.learned")}</span>
                <span aria-hidden="true">·</span>
                <span>{t("repeat.stats", {
                  total: item.practice.practiceCount,
                  ok: item.practice.successCount,
                  fail: item.practice.failureCount,
                })}</span>
                <span aria-hidden="true">·</span>
                <span>{t("repeat.last", { when: formatPast(t, item.practice.lastPracticedAt, evaluatedAt, timeZone) })}</span>
                <span aria-hidden="true">·</span>
                <span>{t("repeat.next", { when: formatDue(t, item.practice.nextReviewAt, evaluatedAt, timeZone, isDue ? 0 : 1) })}</span>
              </p>
            </div>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
          {loading ? (
            <ListSkeleton label={t("library.loadingPhrases")} rows={3} />
          ) : entries.length === 0 ? (
            <p className="repeat-group__empty">{t("repeat.historyEmpty")}</p>
          ) : (
            <ul className="repeat-history__list">
              {entries.map((entry) => (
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
                      onClick={() => onDelete(entry.eventId)}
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
  );
}
