import { useTranslate } from "@/app/components/interface-language";
import { useMemo } from "react";
import type { Phrase } from "./model";
import { filterPracticePhrases } from "@/lib/practice-list";
import { groupPracticePhrasesByTime } from "@/lib/practice-time-groups";
import { countMechanisms, countSources, groupCatalog, listCounts, sortedList } from "./practice-selectors";

type Options = Parameters<typeof sortedList>[1] & {
  phrases: Phrase[];
  focus: boolean;
  practiceSearch: string;
};

export function usePracticeLists({
  phrases, focus, practiceSearch, activeFormat, activeTab, catalogSearch, phraseSort, practiceSources, selectedMechanisms, surface,
}: Options) {
  const t = useTranslate();
  const { counts, formatCounts } = useMemo(() => listCounts(phrases), [phrases]);
  const mechanismCounts = useMemo(() => countMechanisms(phrases, activeFormat), [activeFormat, phrases]);
  const practiceSourceCounts = useMemo(() => countSources(phrases, activeTab), [activeTab, phrases]);
  const sortedForSurface = useMemo(
    () => sortedList(phrases, { activeFormat, activeTab, catalogSearch, phraseSort, practiceSources, selectedMechanisms, surface }),
    [activeFormat, activeTab, catalogSearch, phraseSort, phrases, practiceSources, selectedMechanisms, surface]
  );

  const visible = useMemo(
    () => surface === "practice"
      ? filterPracticePhrases(sortedForSurface, practiceSearch)
      : sortedForSurface,
    [practiceSearch, sortedForSurface, surface],
  );

  const libraryGroups = useMemo(
    () => groupCatalog(visible, focus, t, { activeFormat, catalogSearch, selectedMechanisms, surface }),
    [activeFormat, catalogSearch, focus, selectedMechanisms, surface, t, visible],
  );

  const canGroupByTime = surface === "practice"
    && !practiceSearch.trim()
    && (phraseSort === "added_desc" || phraseSort === "added_asc");

  const timeGroups = useMemo(
    () => canGroupByTime
      ? groupPracticePhrasesByTime(visible, phraseSort)
      : { grouped: false, groups: [] },
    [canGroupByTime, phraseSort, visible],
  );

  return { counts, formatCounts, mechanismCounts, practiceSourceCounts, visible, libraryGroups, canGroupByTime, timeGroups };
}
