import { clientLanguage, languages } from "@/lib/learning-language";
import { useTranslate } from "@/app/components/interface-language";
import { PracticePhraseGrid } from "@/app/components/practice-phrase-grid";
import { ButtonLink, ChipButton, CloseIcon, EmptyState, ListSkeleton } from "@/app/components/ui";
import { FocusSortButton, mechanismChips } from "./filter-panel";
import { practiceTabs, type Phrase, type PhraseStatus } from "./model";
import { PracticeEmpty } from "./practice-empty";
import { PracticeForm } from "./practice-form";
import { PracticeTabs } from "./practice-tabs";
import type { FormEvent, ReactNode } from "react";
import type { WorkspaceFilters } from "./use-workspace-filters";
import type { useWorkspacePreferences } from "./use-workspace-preferences";
import { WorkspaceFilterButton } from "./workspace-filters";
import type { usePracticeMotion } from "./use-practice-motion";
import type { useWorkspaceGestures } from "./use-workspace-gestures";
import { PracticeOverlays } from "./practice-overlays";

type Props = {
  filters: WorkspaceFilters;
  preferences: ReturnType<typeof useWorkspacePreferences>;
  gestures: ReturnType<typeof useWorkspaceGestures>;
  motion: ReturnType<typeof usePracticeMotion>;
  tour: boolean;
  loading: boolean;
  busyId: string | null;
  addCustom: (event: FormEvent) => void;
  selectPracticeTab: (tab: PhraseStatus | "review") => void;
  renderRow: (phrase: Phrase) => ReactNode;
  reviewCount?: number;
  children: ReactNode;
};

export function PracticeView({
  filters, preferences, gestures, motion, tour, loading, busyId,
  addCustom, selectPracticeTab, renderRow, reviewCount, children,
}: Props) {
  const t = useTranslate();
  const { activeTab, reviewOpen, tabResolved, phraseSort, setPhraseSort, collapsedBuckets, toggleTimeBucket } = preferences;
  const {
    surface, focus, selectedMechanisms, toggleMechanism, practiceSources, setPracticeSources,
    practiceSearch, setPracticeSearch, resetFilters, sortOptions, practiceFiltered,
    lists: { counts, visible, canGroupByTime, timeGroups },
  } = filters;
  const { drag } = gestures;
  const { captureFlipSnapshot, pulseTabId, pulseBucketId } = motion;
  const filterButton = languages[clientLanguage()].catalog && <WorkspaceFilterButton filters={filters} />;
  const practiceSortButton = focus && surface === "practice" ? (
    <FocusSortButton
      onClick={() => {
        captureFlipSnapshot();
        setPhraseSort((current) => current === "added_asc" ? "added_desc" : "added_asc");
      }}
      reversed={phraseSort === "added_asc"}
    />
  ) : undefined;
  const anyPhrases = practiceTabs.some(({ id }) => counts[id] > 0);
  const showPracticeTools = !reviewOpen && (!focus || anyPhrases || practiceFiltered);

  return (
    <>
      <PracticeForm
        busy={focus ? loading || Boolean(busyId) : busyId === "new"}
        focus={focus}
        filterButton={showPracticeTools ? filterButton : null}
        onChange={setPracticeSearch}
        onSortChange={setPhraseSort}
        onSubmit={addCustom}
        sort={phraseSort}
        sortButton={showPracticeTools ? practiceSortButton : undefined}
        sortOptions={sortOptions}
        value={practiceSearch}
      />

      <PracticeTabs
        active={tabResolved ? (reviewOpen ? "review" : activeTab) : null}
        bucketDropBar={drag && canGroupByTime ? {
          originBucket: drag.bucket,
          dropTarget: drag.target?.kind === "bucket" ? drag.target.bucket : undefined,
          reverse: phraseSort === "added_asc",
        } : undefined}
        counts={counts}
        dropTarget={drag?.target?.kind === "tab" ? drag.target.status : undefined}
        focus={focus}
        onChange={selectPracticeTab}
        pulseId={pulseTabId}
        reviewCount={reviewCount}
      />
      <PracticeOverlays motion={motion} gestures={gestures} />
      {reviewOpen ? children : (
        <>
          {focus && practiceFiltered && (
            <div className="filter-chips">
              {practiceSources.size < 2 && (
                <ChipButton
                  active
                  aria-label={t("library.removeSource")}
                  onClick={() => setPracticeSources(new Set(["catalog", "custom"]))}
                >
                  {practiceSources.has("custom") ? t("library.yourPhrases") : t("library.fromCatalog")}
                  <CloseIcon size={12} />
                </ChipButton>
              )}
              {mechanismChips(t, selectedMechanisms, toggleMechanism)}
            </div>
          )}

          {loading ? (
            <ListSkeleton label={t("library.loadingPhrases")} rows={4} />
          ) : tour && !visible.length ? null : focus && !visible.length ? (
            <PracticeEmpty
              active={activeTab}
              filtered={practiceFiltered}
              hasPhrases={anyPhrases}
              hasToLearn={counts.to_learn > 0}
              onReset={resetFilters}
              onTabChange={selectPracticeTab}
              search={practiceSearch}
            />
          ) : visible.length === 0 ? (
            <EmptyState
              action={!anyPhrases && languages[clientLanguage()].catalog ? (
                <ButtonLink href="/library" variant="primary">{t("library.browse")}</ButtonLink>
              ) : undefined}
              description={activeTab === "learning_now"
                ? t("library.startHint")
                : activeTab === "to_learn"
                ? t("library.saveHint")
                : t("library.completedHint")}
              title={t("library.empty")}
            />
          ) : (
            <PracticePhraseGrid
              collapsedBuckets={collapsedBuckets}
              dragOriginBucket={drag && canGroupByTime ? drag.bucket : undefined}
              dropTargetBucket={drag?.target?.kind === "bucket" ? drag.target.bucket : undefined}
              groups={timeGroups.grouped
                ? timeGroups.groups.map((group) => ({ id: group.id, label: t(group.labelKey), items: group.items }))
                : undefined}
              items={visible}
              onToggleBucket={toggleTimeBucket}
              pulseBucketId={pulseBucketId}
              renderItem={renderRow}
            />
          )}
        </>
      )}
    </>
  );
}
