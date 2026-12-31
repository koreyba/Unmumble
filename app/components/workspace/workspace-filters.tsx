import { type Translate, useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button, Field, SelectInput } from "@/app/components/ui";
import { FilterPanel, FocusFilterButton, MobileFilterButton } from "./filter-panel";
import { type PhraseSort } from "./model";
import type { WorkspaceFilters } from "./use-workspace-filters";
import type { useWorkspacePreferences } from "./use-workspace-preferences";

function showResults(t: Translate, count: number, cards: boolean) {
  if (cards) return t(count === 1 ? "library.showCard" : "library.showCards", { count });
  return t(count === 1 ? "library.showPhrase" : "library.showPhrases", { count });
}

export function WorkspaceFilterButton({ filters }: { filters: WorkspaceFilters }) {
  const { surface, focus, filtered, activeFiltersCount, setMobileFilterOpen } = filters;
  return focus ? (
    <FocusFilterButton
      filtered={filtered}
      includeSort={surface === "library"}
      onClick={() => setMobileFilterOpen(true)}
    />
  ) : (
    <MobileFilterButton activeCount={activeFiltersCount} onClick={() => setMobileFilterOpen(true)} />
  );
}

export function WorkspaceFilterSheet({ filters, preferences }: {
  filters: WorkspaceFilters;
  preferences: ReturnType<typeof useWorkspacePreferences>;
}) {
  const t = useTranslate();
  const {
    surface, focus, lists: { visible }, closeFilters, mobileFilterOpen, filterPanelProps, sortOptions,
  } = filters;
  const { phraseSort, setPhraseSort } = preferences;
  return (
    <BottomSheet
      footer={(
        <Button block onClick={closeFilters} size="lg" variant="primary">
          {showResults(t, visible.length, surface === "library" && !focus)}
        </Button>
      )}
      label={t("library.filters")}
      onClose={closeFilters}
      open={mobileFilterOpen}
    >
      <FilterPanel {...filterPanelProps("sheet")} />
      {(surface === "library" || !focus) && (
        <Field htmlFor="filter-sheet-sort" label={t("library.sort")}>
          <SelectInput
            id="filter-sheet-sort"
            onChange={(event) => setPhraseSort(event.target.value as PhraseSort)}
            value={phraseSort}
          >
            {sortOptions.map((option) => (
              <option key={option.value} value={option.value}>{t(option.label)}</option>
            ))}
          </SelectInput>
        </Field>
      )}
    </BottomSheet>
  );
}
