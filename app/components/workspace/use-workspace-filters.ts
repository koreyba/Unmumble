import { useCourse } from "@/app/components/learning-language";
import { useCallback, useState } from "react";
import { catalogSortOptions, practiceSortOptions, type Phrase, type PracticeSource, type Surface } from "./model";
import type { ConnectedSpeechMechanism, PracticeFormat } from "@/lib/catalog/connected-speech-catalog";
import type { CatalogCard } from "./workspace-client";
import { usePracticeLists } from "./use-practice-lists";
import type { useWorkspacePreferences } from "./use-workspace-preferences";

type Options = {
  surface: Surface;
  focus: boolean;
  preferences: ReturnType<typeof useWorkspacePreferences>;
  phrases: Phrase[];
  catalogCards: CatalogCard[];
};

export function useWorkspaceFilters({ surface, focus, preferences, phrases, catalogCards }: Options) {
  const { activeTab, defaultSort, phraseSort, setPhraseSort } = preferences;
  const { connectedSpeech } = useCourse();
  const [selectedFormat, setActiveFormat] = useState<PracticeFormat>("atom");
  const activeFormat = connectedSpeech ? selectedFormat : "lexicon";
  const [selectedMechanisms, setSelectedMechanisms] = useState<Set<ConnectedSpeechMechanism>>(new Set());
  const [openHelpKey, setOpenHelpKey] = useState<string | null>(null);
  const [practiceSources, setPracticeSources] = useState<Set<PracticeSource>>(new Set(["catalog", "custom"]));
  const [catalogSearch, setCatalogSearch] = useState("");
  const [practiceSearch, setPracticeSearch] = useState("");
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const lists = usePracticeLists({
    phrases, focus, practiceSearch, activeFormat, activeTab, catalogSearch,
    phraseSort, practiceSources, selectedMechanisms, surface,
  });
  const { formatCounts, mechanismCounts, practiceSourceCounts } = lists;

  function toggleMechanism(mech: ConnectedSpeechMechanism) {
    setSelectedMechanisms((prev) => {
      const next = new Set(prev);
      if (next.has(mech)) next.delete(mech);
      else next.add(mech);
      return next;
    });
  }

  function togglePracticeSource(src: PracticeSource) {
    setPracticeSources((prev) => {
      const next = new Set(prev);
      if (next.has(src)) {
        if (next.size > 1) next.delete(src);
      } else {
        next.add(src);
      }
      return next;
    });
  }

  function closeFilters() {
    setMobileFilterOpen(false);
    setOpenHelpKey(null);
  }

  function resetFilters() {
    if (surface === "library") {
      if (!focus) setActiveFormat("atom");
      setCatalogSearch("");
      setSelectedMechanisms(new Set());
    } else {
      setPracticeSources(new Set(["catalog", "custom"]));
      setSelectedMechanisms(new Set());
      setPracticeSearch("");
    }
    setOpenHelpKey(null);
  }

  const sortOptions = surface === "library" ? catalogSortOptions : practiceSortOptions;
  const activeFiltersCount = surface === "library"
    ? (1 + selectedMechanisms.size)
    : (selectedMechanisms.size + (practiceSources.size < 2 ? 1 : 0));

  const getMechanismExample = useCallback((mech: ConnectedSpeechMechanism) => {
    const card = catalogCards.find((c) => c.analysis.mechanisms.includes(mech))
      || phrases.find((p) => p.analysis?.mechanisms.includes(mech));
    return card ? `${card.text} → ${card.analysis?.ipa || ""}` : "";
  }, [catalogCards, phrases]);

  const filterPanelProps = (variant: "sidebar" | "sheet") => ({
    surface,
    variant,
    formatInToolbar: focus && surface === "library",
    connectedSpeech,
    activeFormat,
    formatCounts,
    onFormatChange: setActiveFormat,
    practiceSources,
    practiceSourceCounts,
    onToggleSource: togglePracticeSource,
    selectedMechanisms,
    mechanismCounts,
    allMechanismsCount: formatCounts[activeFormat] || 0,
    onToggleMechanism: toggleMechanism,
    onClearMechanisms: () => setSelectedMechanisms(new Set()),
    openHelpKey,
    onHelpChange: setOpenHelpKey,
    mechanismExample: getMechanismExample,
    onReset: focus ? () => {
      setSelectedMechanisms(new Set());
      if (surface === "practice") setPracticeSources(new Set(["catalog", "custom"]));
      setPhraseSort(defaultSort);
      setOpenHelpKey(null);
    } : resetFilters,
  });

  const practiceFiltered = surface === "practice" && activeFiltersCount > 0;
  const filtered = practiceFiltered || selectedMechanisms.size > 0 || (surface === "library" && phraseSort !== defaultSort);
  return {
    surface, focus, connectedSpeech, lists, sortOptions, activeFiltersCount, practiceFiltered, filtered,
    activeFormat, setActiveFormat, selectedMechanisms, setSelectedMechanisms, toggleMechanism,
    openHelpKey, setOpenHelpKey, getMechanismExample, filterPanelProps,
    practiceSources, setPracticeSources, catalogSearch, setCatalogSearch,
    practiceSearch, setPracticeSearch, resetFilters, mobileFilterOpen, setMobileFilterOpen, closeFilters,
  };
}

export type WorkspaceFilters = ReturnType<typeof useWorkspaceFilters>;
