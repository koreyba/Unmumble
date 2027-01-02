import { useTranslate } from "@/app/components/interface-language";
import { Button, EmptyState, ListSkeleton } from "@/app/components/ui";
import { CatalogGroup } from "./catalog-group";
import { MechanismHelp } from "./filter-panel";
import { LibraryToolbar } from "./library-toolbar";
import type { Phrase } from "./model";
import type { ReactNode } from "react";
import type { WorkspaceFilters } from "./use-workspace-filters";
import type { useWorkspacePreferences } from "./use-workspace-preferences";
import { WorkspaceFilterButton } from "./workspace-filters";

type Props = {
  filters: WorkspaceFilters;
  preferences: ReturnType<typeof useWorkspacePreferences>;
  loading: boolean;
  renderRow: (phrase: Phrase) => ReactNode;
};

export function LibraryView({ filters, preferences, loading, renderRow }: Props) {
  const t = useTranslate();
  const {
    focus, activeFormat, setActiveFormat, selectedMechanisms, toggleMechanism, openHelpKey, setOpenHelpKey,
    getMechanismExample, catalogSearch, setCatalogSearch, resetFilters, sortOptions,
    lists: { formatCounts, libraryGroups },
  } = filters;
  const { phraseSort, setPhraseSort } = preferences;
  const filterButton = <WorkspaceFilterButton filters={filters} />;

  return (
    <>
      <LibraryToolbar
        connectedSpeech={filters.connectedSpeech}
        focus={focus ? {
          counts: formatCounts,
          onFormatChange: (format) => {
            setActiveFormat(format);
            setOpenHelpKey(null);
            window.scrollTo(0, 0);
          },
        } : undefined}
        filterButton={filterButton}
        format={activeFormat}
        onClearAll={resetFilters}
        onSearchChange={setCatalogSearch}
        onSortChange={setPhraseSort}
        onToggleMechanism={toggleMechanism}
        search={catalogSearch}
        selectedMechanisms={selectedMechanisms}
        sort={phraseSort}
        sortOptions={sortOptions}
      />

      <div className="catalog-groups">
        {loading ? (
          <ListSkeleton label={t("library.loading")} rows={5} />
        ) : libraryGroups.length === 0 ? (
          <EmptyState
            action={<Button onClick={resetFilters} variant="soft">{t("library.reset")}</Button>}
            description={t("library.adjust")}
            title={focus ? t("library.noPhrases") : t("library.noCards")}
          />
        ) : (
          libraryGroups.map((group) => (
            <CatalogGroup
              count={group.rows.length}
              help={group.mechanismKey ? (
                <MechanismHelp
                  example={getMechanismExample(group.mechanismKey)}
                  helpKey={`group:${group.key}`}
                  label={t(group.title)}
                  mechanism={group.mechanismKey}
                  onOpenChange={setOpenHelpKey}
                  openKey={openHelpKey}
                />
              ) : null}
              helpOpen={openHelpKey === `group:${group.key}`}
              hint={t(group.hint)}
              key={group.key}
              title={t(group.title)}
            >
              {group.rows.map(renderRow)}
            </CatalogGroup>
          ))
        )}
      </div>
    </>
  );
}
