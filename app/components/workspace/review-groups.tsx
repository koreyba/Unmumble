import type { ReactNode } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Button, EmptyState } from "@/app/components/ui";
import type { ReviewBoardItem, ReviewNewItem } from "@/lib/vocabulary/spaced-repetition";
import { PracticeTimeGroup } from "./practice-time-group";
import type { useReviewList } from "./use-review-list";

export function ReviewGroups({ list, preview, progressLink, renderRow }: {
  list: ReturnType<typeof useReviewList>;
  preview: boolean;
  progressLink: ReactNode;
  renderRow: (item: ReviewBoardItem | ReviewNewItem, showDueDate: boolean) => ReactNode;
}) {
  const t = useTranslate();
  const {
    filter, setFilter, dueToday, upcoming, unpracticed, allUnpracticed, unpracticedLeft, hasScheduled,
    dueOpen, unpracticedOpen, upcomingOpen, toggleDue, toggleUnpracticed, toggleUpcoming, showMore,
  } = list;
  const strugglingEmpty = filter === "struggling" && dueToday.length === 0 && upcoming.length === 0;
  return (
    <>
      {strugglingEmpty && (
        <EmptyState
          action={<Button onClick={() => setFilter("all")} size="sm" variant="soft">{t("library.reset")}</Button>}
          description={t("repeat.allCaughtUp")}
          title={t("repeat.problematic")}
        />
      )}

      {(filter === "all" ? hasScheduled : dueToday.length > 0) && (
        <PracticeTimeGroup
          className="repeat-due"
          collapsed={!dueOpen}
          count={dueToday.length}
          label={t("repeat.today")}
          onToggle={preview ? undefined : toggleDue}
        >
          {dueToday.length === 0 ? (
            <p className="repeat-group__empty">{t("repeat.allCaughtUp")}{progressLink}</p>
          ) : (
            dueOpen && dueToday.map((item) => renderRow(item, false))
          )}
        </PracticeTimeGroup>
      )}

      {unpracticed.length > 0 && (
        <PracticeTimeGroup
          className="repeat-unpracticed"
          collapsed={!unpracticedOpen}
          count={allUnpracticed.length}
          label={t("repeat.unpracticed")}
          onToggle={preview ? undefined : toggleUnpracticed}
        >
          {unpracticedOpen && unpracticed.map((item) => renderRow(item, false))}
          {unpracticedLeft > 0 && (
            <Button
              className="repeat-unpracticed__more"
              onClick={showMore}
              size="sm"
              variant="ghost"
            >
              {t("chat.more", { count: unpracticedLeft })}
            </Button>
          )}
        </PracticeTimeGroup>
      )}

      {upcoming.length > 0 && (
        <PracticeTimeGroup
          className="repeat-upcoming"
          collapsed={!upcomingOpen[filter]}
          count={upcoming.length}
          label={t("repeat.upcoming")}
          onToggle={preview ? undefined : toggleUpcoming}
        >
          {upcomingOpen[filter] && upcoming.map((item) => renderRow(item, true))}
        </PracticeTimeGroup>
      )}
    </>
  );
}
