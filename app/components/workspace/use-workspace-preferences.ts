import { languageKey } from "@/lib/learning-language";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { catalogSortOptions, isPracticeTab, practiceSortOptions, practiceTabs, type PhraseSort, type PhraseStatus, type Surface } from "./model";
import { readMigratedStorage, writeMigratedStorage } from "@/lib/browser-storage";
import { isPracticeTimeBucket, type PracticeTimeBucket } from "@/lib/practice-time-groups";

const PHRASE_SORT_STORAGE_KEY = "unmumble-library-sort-v1";
const PRACTICE_TAB_STORAGE_KEY = languageKey("unmumble-practice-tab-v1");
const PRACTICE_COLLAPSED_STORAGE_KEY = languageKey("unmumble-practice-collapsed-buckets-v1");
const LEGACY_PHRASE_SORT_STORAGE_KEYS = ["listen-to-learn-library-sort-v1"] as const;

type CollapsedGroups = Partial<Record<PhraseStatus, PracticeTimeBucket[]>>;

function readCollapsedGroups(raw: string): CollapsedGroups {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const sanitized: CollapsedGroups = {};
  for (const { id } of practiceTabs) {
    const list = parsed[id];
    if (Array.isArray(list)) {
      const valid = Array.from(new Set(list.filter(isPracticeTimeBucket)));
      if (valid.length > 0) sanitized[id] = valid;
    }
  }
  return sanitized;
}

export function useWorkspacePreferences(surface: Surface, tour: boolean) {
  const defaultSort = surface === "library" ? "recommended" : "added_desc";
  const [activeTab, setActiveTab] = useState<PhraseStatus>(
    tour ? "to_learn" : surface === "practice" ? "learning_now" : "pick",
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const [phraseSort, setPhraseSort] = useState<PhraseSort>(defaultSort);
  const [collapsedByTab, setCollapsedByTab] = useState<CollapsedGroups>({});
  const phraseSortReady = useRef(false);
  const [tabResolved, setTabResolved] = useState(tour || surface !== "practice");

  const collapsedBuckets = useMemo(
    () => new Set<PracticeTimeBucket>(collapsedByTab[activeTab] ?? []),
    [activeTab, collapsedByTab],
  );

  function persistCollapsedByTab(next: CollapsedGroups) {
    setCollapsedByTab(next);
    if (tour) return;
    try {
      window.localStorage.setItem(PRACTICE_COLLAPSED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Browser storage is optional; collapse state still works in memory.
    }
  }

  function toggleTimeBucket(bucket: PracticeTimeBucket) {
    const current = collapsedByTab[activeTab] ?? [];
    const nextForTab = current.includes(bucket)
      ? current.filter((item) => item !== bucket)
      : [...current, bucket];
    persistCollapsedByTab({ ...collapsedByTab, [activeTab]: nextForTab });
  }

  function expandTimeBuckets(buckets: Iterable<PracticeTimeBucket>) {
    const toExpand = new Set(buckets);
    const current = collapsedByTab[activeTab] ?? [];
    if (!current.some((bucket) => toExpand.has(bucket))) return;
    persistCollapsedByTab({
      ...collapsedByTab,
      [activeTab]: current.filter((bucket) => !toExpand.has(bucket)),
    });
  }

  const selectTab = useCallback((nextTab: PhraseStatus | "review") => {
    setReviewOpen(nextTab === "review");
    if (nextTab !== "review") setActiveTab(nextTab);
    setTabResolved(true);
    if (tour || surface !== "practice" || nextTab === "pick") return;
    // Keep an existing deep link in sync without adding a URL parameter on normal visits.
    const url = new URL(window.location.href);
    if (url.searchParams.has("tab") && url.searchParams.get("tab") !== nextTab) {
      url.searchParams.set("tab", nextTab);
      window.history.replaceState(window.history.state, "", url);
    }
    try {
      window.sessionStorage.setItem(PRACTICE_TAB_STORAGE_KEY, nextTab);
    } catch {
      // The selection still works in memory when browser storage is disabled.
    }
  }, [surface, tour]);

  const restorePractice = useCallback(() => {
    try {
      // Deep links and course switches take precedence without replacing the saved tab.
      const tab = new URLSearchParams(location.search).get("tab");
      const stored = isPracticeTab(tab) ? tab : window.sessionStorage.getItem(PRACTICE_TAB_STORAGE_KEY);
      if (isPracticeTab(stored)) {
        setReviewOpen(stored === "review");
        if (stored !== "review") setActiveTab(stored);
      }
    } catch {
      // A new visit starts on Learning Now, even when that queue is empty.
    }
    try {
      const rawCollapsed = window.localStorage.getItem(PRACTICE_COLLAPSED_STORAGE_KEY);
      if (rawCollapsed) setCollapsedByTab(readCollapsedGroups(rawCollapsed));
    } catch {
      // Ignore unreadable collapse preferences.
    }
    setTabResolved(true);
  }, []);

  useEffect(() => {
    if (tour) return;
    const timer = window.setTimeout(() => {
      try {
        const stored = readMigratedStorage(
          window.localStorage,
          PHRASE_SORT_STORAGE_KEY,
          LEGACY_PHRASE_SORT_STORAGE_KEYS,
        );
        const storedSortOptions = surface === "library" ? catalogSortOptions : practiceSortOptions;
        if (storedSortOptions.some((option) => option.value === stored)) {
          setPhraseSort(stored as PhraseSort);
        }
      } catch {
        // Browser storage is optional; the default remains usable.
      } finally {
        phraseSortReady.current = true;
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [surface, tour]);

  useEffect(() => {
    if (!phraseSortReady.current) return;
    try {
      writeMigratedStorage(
        window.localStorage,
        PHRASE_SORT_STORAGE_KEY,
        LEGACY_PHRASE_SORT_STORAGE_KEYS,
        phraseSort,
      );
    } catch {
      // Browser storage is optional; the current selection still applies.
    }
  }, [phraseSort]);

  const tab = reviewOpen ? "review" : activeTab;
  const practiceTab = surface === "practice" && tabResolved && !tour && tab !== "pick" ? tab : undefined;

  return {
    activeTab, reviewOpen, practiceTab, selectTab, tabResolved, restorePractice, defaultSort, phraseSort, setPhraseSort,
    collapsedByTab, collapsedBuckets, toggleTimeBucket, expandTimeBuckets,
  } as const;
}
