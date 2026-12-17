"use client";

import { type Translate, useTranslate } from "@/app/components/interface-language";
import { type CSSProperties, FormEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { PracticePhraseGrid } from "@/app/components/practice-phrase-grid";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { BottomSheet, Button, ButtonLink, ChipButton, CloseIcon, EmptyState, Field, ListSkeleton, Notice, PlayIcon, SelectInput } from "@/app/components/ui";
import { CatalogGroup } from "@/app/components/workspace/catalog-group";
import { FilterPanel, FocusFilterButton, FocusSortButton, MechanismHelp, MobileFilterButton, mechanismChips } from "@/app/components/workspace/filter-panel";
import { LibraryToolbar } from "@/app/components/workspace/library-toolbar";
import {
  catalogSortOptions,
  comparePhrases,
  mechanismChoices,
  practiceFormatTabs,
  practiceSortOptions,
  practiceTabs,
  type Phrase,
  type PhraseSort,
  type PhraseStatus,
  type PracticeSource,
} from "@/app/components/workspace/model";
import { PhraseOptionsSheet } from "@/app/components/workspace/phrase-options-sheet";
import { PhraseEditor, type PhraseEdit } from "@/app/components/workspace/phrase-editor";
import { PhraseRow } from "@/app/components/workspace/phrase-row";
import { PracticeEmpty } from "@/app/components/workspace/practice-empty";
import { PracticeForm } from "@/app/components/workspace/practice-form";
import { PracticeTabs } from "@/app/components/workspace/practice-tabs";
import { type DropOrigin, usePracticeDrag } from "@/app/components/workspace/use-practice-drag";
import { UNDO_MS, useSwipeRemoval } from "@/app/components/workspace/use-swipe-removal";
import { readMigratedStorage, writeMigratedStorage } from "@/lib/browser-storage";
import type { CatalogAnalysis } from "@/lib/catalog/catalog-api";
import { mergeGuestCatalog } from "@/lib/catalog/guest-catalog";
import {
  CONNECTED_SPEECH_MECHANISMS,
  LEGACY_PRESET_PHRASES,
  PRACTICE_FORMATS,
  type ConnectedSpeechMechanism,
  type PracticeFormat,
} from "@/lib/catalog/connected-speech-catalog";
import { accountSession, type AccountSessionUser } from "@/lib/client-session";
import {
  GUEST_LIBRARY_STORAGE_KEY,
  LEGACY_GUEST_LIBRARY_STORAGE_KEYS,
  addGuestPhrase,
  createGuestLibrary,
  editGuestPhrase,
  normalizeGuestLibrary,
  removeGuestPhrase,
  setGuestPhraseStatus,
  type GuestLibraryState,
} from "@/lib/guest-library";
import { filterPracticePhrases } from "@/lib/practice-list";
import {
  groupPracticePhrasesByTime,
  isPracticeTimeBucket,
  planPracticeTimeReorder,
  practiceTimeBucket,
  type PracticeTimeBucket,
} from "@/lib/practice-time-groups";
import { normalizeVocabularyTarget } from "@/lib/vocabulary/contracts";

type PhrasesResponse = { phrases: Phrase[]; user?: Viewer; error?: string };
type CatalogCard = { id: string; text: string; sourceType: "catalog"; analysis: CatalogAnalysis };
type CatalogResponse = { cards?: CatalogCard[]; error?: string };
type PhraseMutationResponse = {
  id?: string;
  status?: PhraseStatus;
  translation?: string;
  context?: string;
  created_at?: string;
  updated_at?: string;
  error?: string;
  created?: boolean;
  translationPending?: boolean;
};
type Viewer = AccountSessionUser;

const PHRASE_SORT_STORAGE_KEY = "unmumble-library-sort-v1";
const PRACTICE_TAB_STORAGE_KEY = "unmumble-practice-tab-v1";
const PRACTICE_COLLAPSED_STORAGE_KEY = "unmumble-practice-collapsed-buckets-v1";
const LEGACY_PHRASE_SORT_STORAGE_KEYS = ["listen-to-learn-library-sort-v1"] as const;

function resultCount(t: Translate, count: number, noun: "phrase" | "card") {
  if (noun === "card") return t(count === 1 ? "library.card" : "library.cards", { count });
  return t(count === 1 ? "practice.one" : "practice.count", { count });
}

function showResults(t: Translate, count: number, cards: boolean) {
  if (cards) return t(count === 1 ? "library.showCard" : "library.showCards", { count });
  return t(count === 1 ? "library.showPhrase" : "library.showPhrases", { count });
}

export function PhraseWorkspace({ surface, focus = false }: { surface: "library" | "practice"; focus?: boolean }) {
  const t = useTranslate();
  const returnTo = `/${surface}`;
  const defaultSort = surface === "library" ? "recommended" : "added_desc";
  const [allPhrases, setPhrases] = useState<Phrase[]>([]);
  const [catalogCards, setCatalogCards] = useState<CatalogCard[]>([]);
  const [mode, setMode] = useState<"guest" | "account">("guest");
  const [guestLibrary, setGuestLibrary] = useState<GuestLibraryState>(() => createGuestLibrary());
  const [activeTab, setActiveTab] = useState<PhraseStatus>(
    surface === "practice" ? "learning_now" : "pick",
  );
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [noticeText, setNotice] = useState("");
  const [customText, setCustomText] = useState("");
  const [phraseSort, setPhraseSort] = useState<PhraseSort>(defaultSort);
  const [activeFormat, setActiveFormat] = useState<PracticeFormat>("atom");
  const [selectedMechanisms, setSelectedMechanisms] = useState<Set<ConnectedSpeechMechanism>>(new Set());
  const [openHelpKey, setOpenHelpKey] = useState<string | null>(null);
  const [practiceSources, setPracticeSources] = useState<Set<PracticeSource>>(new Set(["catalog", "custom"]));
  const [catalogSearch, setCatalogSearch] = useState("");
  const [practiceSearch, setPracticeSearch] = useState("");
  const [recentlyAdded, setRecentlyAdded] = useState<string | null>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [openMenuPhraseId, setOpenMenuPhraseId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Phrase | null>(null);
  const [movingPhraseId, setMovingPhraseId] = useState<string | null>(null);
  const [landedPhraseId, setLandedPhraseId] = useState<string | null>(null);
  const [restoredPhraseIds, setRestoredPhraseIds] = useState<ReadonlySet<string>>(() => new Set());
  const [pulseTabId, setPulseTabId] = useState<string | null>(null);
  const [pulseBucketId, setPulseBucketId] = useState<PracticeTimeBucket | null>(null);
  const [flyPill, setFlyPill] = useState<{
    key: number;
    text: string;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
  } | null>(null);
  const [deleteGhosts, setDeleteGhosts] = useState<Array<{
    key: number;
    text: string;
    sub: string;
    top: number;
    left: number;
    width: number;
    height: number;
    fromX: number;
  }>>([]);
  const [collapsedByTab, setCollapsedByTab] = useState<Partial<Record<PhraseStatus, PracticeTimeBucket[]>>>({});
  const practiceSectionRef = useRef<HTMLElement | null>(null);
  const flipSnapshotRef = useRef<{
    rects: Map<string, DOMRect>;
    headingRects: Map<string, DOMRect>;
    dropped?: { id: string; origin: DropOrigin };
    restoredIds?: Set<string>;
    duration?: number;
    easing?: string;
    wasGrouped?: boolean;
    skipOnGroupToggle?: boolean;
  } | null>(null);
  const landedTimer = useRef<number | null>(null);
  const restoredTimer = useRef<number | null>(null);
  const bucketPulseTimer = useRef<number | null>(null);
  const tabPulseTimer = useRef<number | null>(null);
  const tabFlashDelayTimer = useRef<number | null>(null);
  const flyPillTimer = useRef<number | null>(null);
  const deleteGhostSeq = useRef(0);
  const deleteGhostTimers = useRef<Set<number>>(new Set());
  const phraseSortReady = useRef(false);
  const [tabResolved, setTabResolved] = useState(surface !== "practice");

  function captureFlipSnapshot(options?: {
    dropped?: { id: string; origin: DropOrigin };
    restoredIds?: Set<string>;
    duration?: number;
    easing?: string;
    wasGrouped?: boolean;
    skipOnGroupToggle?: boolean;
  }) {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const container = practiceSectionRef.current;
    if (!container) return;
    const rects = new Map<string, DOMRect>();
    for (const el of container.querySelectorAll<HTMLElement>("[data-practice-id]")) {
      const id = el.dataset.practiceId;
      if (id) rects.set(id, el.getBoundingClientRect());
    }
    const headingRects = new Map<string, DOMRect>();
    for (const group of container.querySelectorAll<HTMLElement>("[data-practice-group]")) {
      const key = group.dataset.practiceGroup;
      const heading = group.querySelector<HTMLElement>(".practice-time-group__heading");
      if (key && heading) headingRects.set(key, heading.getBoundingClientRect());
    }
    flipSnapshotRef.current = {
      rects,
      headingRects,
      dropped: options?.dropped,
      restoredIds: options?.restoredIds,
      duration: options?.duration,
      easing: options?.easing,
      wasGrouped: options?.wasGrouped,
      skipOnGroupToggle: options?.skipOnGroupToggle,
    };
  }

  function launchDeleteGhost(phrase: Phrase, swipeX = 0) {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const container = practiceSectionRef.current;
    if (!container) return;
    let rowEl: HTMLElement | null = null;
    for (const el of container.querySelectorAll<HTMLElement>("[data-practice-id]")) {
      if (el.dataset.practiceId === phrase.id) {
        rowEl = el;
        break;
      }
    }
    if (!rowEl) return;
    const rect = rowEl.getBoundingClientRect();
    if (rect.height <= 0 || rect.width <= 0) return;
    const key = ++deleteGhostSeq.current;
    const sub = phrase.translation || phrase.analysis?.ipa || phrase.ipa || phrase.context || "";
    setDeleteGhosts((current) => [
      ...current,
      {
        key,
        text: phrase.text,
        sub,
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        fromX: swipeX,
      },
    ]);
    const timer = window.setTimeout(() => {
      deleteGhostTimers.current.delete(timer);
      setDeleteGhosts((current) => current.filter((item) => item.key !== key));
    }, 280);
    deleteGhostTimers.current.add(timer);
  }

  function launchFlyToTarget(text: string, selector: string, origin?: DropOrigin) {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const target = document.querySelector<HTMLElement>(selector);
    if (!target) return;
    const targetRect = target.getBoundingClientRect();
    const fromX = origin?.x ?? targetRect.left + targetRect.width / 2;
    const fromY = origin?.y ?? targetRect.bottom + 56;
    if (flyPillTimer.current) window.clearTimeout(flyPillTimer.current);
    setFlyPill({
      key: Date.now(),
      text,
      fromX,
      fromY,
      toX: targetRect.left + targetRect.width / 2,
      toY: targetRect.top + targetRect.height / 2,
    });
    flyPillTimer.current = window.setTimeout(() => setFlyPill(null), 340);
  }

  function flashLanded(phraseId: string, bucket: PracticeTimeBucket) {
    if (landedTimer.current) window.clearTimeout(landedTimer.current);
    if (bucketPulseTimer.current) window.clearTimeout(bucketPulseTimer.current);
    setLandedPhraseId(null);
    setPulseBucketId(null);
    window.requestAnimationFrame(() => {
      setLandedPhraseId(phraseId);
      setPulseBucketId(bucket);
    });
    landedTimer.current = window.setTimeout(() => setLandedPhraseId(null), 700);
    bucketPulseTimer.current = window.setTimeout(() => setPulseBucketId(null), 480);
  }

  function flashTab(status: PhraseStatus, delayMs = 0) {
    if (tabPulseTimer.current) window.clearTimeout(tabPulseTimer.current);
    if (tabFlashDelayTimer.current) window.clearTimeout(tabFlashDelayTimer.current);
    const trigger = () => {
      setPulseTabId(null);
      window.requestAnimationFrame(() => setPulseTabId(status));
      tabPulseTimer.current = window.setTimeout(() => setPulseTabId(null), 580);
    };
    if (delayMs > 0) {
      tabFlashDelayTimer.current = window.setTimeout(trigger, delayMs);
    } else {
      trigger();
    }
  }

  function flashRestored(restoring: Phrase[]) {
    if (restoring.length === 0) return;
    const bucketsToExpand = new Set(restoring.map((item) => practiceTimeBucket(item)));
    const currentCollapsed = collapsedByTab[activeTab] ?? [];
    if (currentCollapsed.some((bucket) => bucketsToExpand.has(bucket))) {
      persistCollapsedByTab({
        ...collapsedByTab,
        [activeTab]: currentCollapsed.filter((bucket) => !bucketsToExpand.has(bucket)),
      });
    }
    if (restoredTimer.current) window.clearTimeout(restoredTimer.current);
    if (bucketPulseTimer.current) window.clearTimeout(bucketPulseTimer.current);
    const ids = new Set(restoring.map((item) => item.id));
    const firstBucket = practiceTimeBucket(restoring[0]);
    setRestoredPhraseIds(new Set());
    setPulseBucketId(null);
    window.requestAnimationFrame(() => {
      setRestoredPhraseIds(ids);
      setPulseBucketId(firstBucket);
    });
    restoredTimer.current = window.setTimeout(() => setRestoredPhraseIds(new Set()), 740);
    bucketPulseTimer.current = window.setTimeout(() => setPulseBucketId(null), 480);
  }

  useEffect(() => {
    const timers = deleteGhostTimers.current;
    return () => {
      if (landedTimer.current) window.clearTimeout(landedTimer.current);
      if (restoredTimer.current) window.clearTimeout(restoredTimer.current);
      if (bucketPulseTimer.current) window.clearTimeout(bucketPulseTimer.current);
      if (tabPulseTimer.current) window.clearTimeout(tabPulseTimer.current);
      if (tabFlashDelayTimer.current) window.clearTimeout(tabFlashDelayTimer.current);
      if (flyPillTimer.current) window.clearTimeout(flyPillTimer.current);
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  function persistCollapsedByTab(next: Partial<Record<PhraseStatus, PracticeTimeBucket[]>>) {
    setCollapsedByTab(next);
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

  function expandTimeBucket(bucket: PracticeTimeBucket) {
    const current = collapsedByTab[activeTab] ?? [];
    if (!current.includes(bucket)) return;
    persistCollapsedByTab({
      ...collapsedByTab,
      [activeTab]: current.filter((item) => item !== bucket),
    });
  }

  function selectPracticeTab(nextStatus: PhraseStatus) {
    setActiveTab(nextStatus);
    setTabResolved(true);
    try {
      window.sessionStorage.setItem(PRACTICE_TAB_STORAGE_KEY, nextStatus);
    } catch {
      // The selection still works in memory when browser storage is disabled.
    }
  }

  useEffect(() => {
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
  }, [surface]);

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
  const [viewer, setViewer] = useState<Viewer | null>(null);

  const persistGuestState = useCallback((next: GuestLibraryState) => {
    const normalized = normalizeGuestLibrary(next);
    setMode("guest");
    setViewer(null);
    setGuestLibrary(normalized);
    setPhrases(mergeGuestCatalog(normalized, catalogCards, LEGACY_PRESET_PHRASES));
    try {
      writeMigratedStorage(
        window.localStorage,
        GUEST_LIBRARY_STORAGE_KEY,
        LEGACY_GUEST_LIBRARY_STORAGE_KEYS,
        JSON.stringify(normalized),
      );
    } catch {
      setNotice("Guest progress only lasts while this tab is open because localStorage is unavailable.");
    }
  }, [catalogCards]);

  const loadGuestState = useCallback(async () => {
    setLoading(true);
    setError("");
    let next = createGuestLibrary();
    try {
      const raw = readMigratedStorage(
        window.localStorage,
        GUEST_LIBRARY_STORAGE_KEY,
        LEGACY_GUEST_LIBRARY_STORAGE_KEYS,
      );
      if (raw) next = normalizeGuestLibrary(JSON.parse(raw));
    } catch {
      setNotice("Could not read guest progress; starting with a clean state.");
    }
    setMode("guest");
    setViewer(null);
    setGuestLibrary(next);
    try {
      const response = await fetch("/api/catalog");
      const data = await response.json() as CatalogResponse;
      if (!response.ok || !Array.isArray(data.cards)) {
        throw new Error(data.error || "Could not load the connected-speech catalog.");
      }
      setCatalogCards(data.cards);
      setPhrases(mergeGuestCatalog(next, data.cards, LEGACY_PRESET_PHRASES));
    } catch (reason) {
      setPhrases(mergeGuestCatalog(next, [], LEGACY_PRESET_PHRASES));
      setError(reason instanceof Error ? reason.message : "Could not load the connected-speech catalog.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAccount = useCallback(async (sessionUser: AccountSessionUser) => {
    setMode("account");
    setViewer(sessionUser);
    setLoading(true);
    try {
      const response = await fetch("/api/phrases", { cache: "no-store" });
      const data = await response.json() as PhrasesResponse;
      if (!response.ok || !Array.isArray(data.phrases)) {
        throw new Error(data.error || "account session unavailable");
      }
      setViewer(data.user || sessionUser);
      setPhrases(data.phrases);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load account phrases.");
    } finally {
      setLoading(false);
    }
  }, []);


  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const signedIn = params.get("signedIn") === "1";
    if (signedIn) window.history.replaceState(null, "", returnTo);

    const timer = window.setTimeout(() => {
      if (surface === "practice") {
        try {
          const stored = window.sessionStorage.getItem(PRACTICE_TAB_STORAGE_KEY);
          const previous = practiceTabs.find(({ id }) => id === stored);
          if (previous) setActiveTab(previous.id);
        } catch {
          // A new visit starts on Learning Now, even when that queue is empty.
        }
        try {
          const rawCollapsed = window.localStorage.getItem(PRACTICE_COLLAPSED_STORAGE_KEY);
          if (rawCollapsed) {
            const parsed = JSON.parse(rawCollapsed) as Record<string, unknown>;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              const sanitized: Partial<Record<PhraseStatus, PracticeTimeBucket[]>> = {};
              for (const { id } of practiceTabs) {
                const list = parsed[id];
                if (Array.isArray(list)) {
                  const valid = Array.from(new Set(list.filter(isPracticeTimeBucket)));
                  if (valid.length > 0) sanitized[id] = valid;
                }
              }
              setCollapsedByTab(sanitized);
            }
          }
        } catch {
          // Ignore unreadable collapse preferences.
        }
        setTabResolved(true);
      }
      void accountSession().then((sessionUser) => {
        if (sessionUser) void loadAccount(sessionUser);
        else void loadGuestState();
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAccount, loadGuestState, returnTo, surface]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (
        ![GUEST_LIBRARY_STORAGE_KEY, ...LEGACY_GUEST_LIBRARY_STORAGE_KEYS].includes(event.key || "")
        || mode !== "guest"
      ) return;
      void loadGuestState();
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [loadGuestState, mode]);

  const { phrases, pending, queueRemoval, undoRemoval } = useSwipeRemoval(allPhrases, async batch => {
    if (mode === "guest") {
      persistGuestState(batch.reduce((state, phrase) => removeGuestPhrase(state, phrase.id), guestLibrary));
    } else {
      await Promise.all(batch.map(phrase => removePhrase(phrase, true)));
    }
  });
  const notice = pending.length ? "" : noticeText;

  const counts = useMemo(() => Object.fromEntries(
    ["pick", ...practiceTabs.map((tab) => tab.id)].map((status) => [
      status,
      phrases.filter((phrase) => phrase.status === status).length,
    ])
  ) as Record<PhraseStatus, number>, [phrases]);

  // Counts describe the catalog exactly as the list shows it: phrases you already added stay in it.
  const formatCounts = useMemo(() => Object.fromEntries(practiceFormatTabs.map(([kind]) => [
    kind,
    phrases.filter((phrase) => phrase.analysis?.kind === kind).length,
  ])) as Record<PracticeFormat, number>, [phrases]);

  const mechanismCounts = useMemo(() => {
    const formatPhrases = phrases.filter((p) => p.analysis?.kind === activeFormat);
    return Object.fromEntries(mechanismChoices.map(([mech]) => [
      mech,
      formatPhrases.filter((p) => p.analysis?.mechanisms.includes(mech)).length,
    ])) as Record<ConnectedSpeechMechanism, number>;
  }, [activeFormat, phrases]);

  const practiceSourceCounts = useMemo(() => ({
    catalog: phrases.filter((p) => p.status === activeTab && p.sourceType !== "custom").length,
    custom: phrases.filter((p) => p.status === activeTab && p.sourceType === "custom").length,
  }), [activeTab, phrases]);

  const sortedForSurface = useMemo(
    () => phrases
      .filter((phrase) => {
        if (surface === "library") {
          if (phrase.analysis?.kind === activeFormat) {
            if (selectedMechanisms.size > 0 && !phrase.analysis.mechanisms.some((m) => selectedMechanisms.has(m))) {
              return false;
            }
            if (catalogSearch.trim()) {
              const query = catalogSearch.trim().toLocaleLowerCase("en");
              const haystack = `${phrase.text} ${phrase.analysis.pattern} ${phrase.analysis.ipa}`.toLocaleLowerCase("en");
              return haystack.includes(query);
            }
            return true;
          }
          return false;
        }

        if (phrase.status !== activeTab) return false;
        if (practiceSources.size < 2) {
          if (!practiceSources.has("catalog") && phrase.sourceType !== "custom") return false;
          if (!practiceSources.has("custom") && phrase.sourceType === "custom") return false;
        }
        if (selectedMechanisms.size > 0) {
          if (!phrase.analysis || !phrase.analysis.mechanisms.some((m) => selectedMechanisms.has(m))) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => comparePhrases(a, b, phraseSort)),
    [activeFormat, activeTab, catalogSearch, phraseSort, phrases, practiceSources, selectedMechanisms, surface]
  );

  const visible = useMemo(
    () => surface === "practice"
      ? filterPracticePhrases(sortedForSurface, practiceSearch)
      : sortedForSurface,
    [practiceSearch, sortedForSurface, surface],
  );

  const libraryGroups = useMemo(() => {
    if (surface !== "library" || (focus && !visible.length)) return [];
    // Spoken forms and real phrases often combine several mechanisms. Present
    // them once, in the chosen order, instead of repeating them in each group.
    if (focus && activeFormat !== "atom" && !catalogSearch.trim() && !selectedMechanisms.size) {
      const format = PRACTICE_FORMATS[activeFormat];
      return [{
        key: activeFormat, title: format.title, hint: format.hint, mechanismKey: null, rows: visible,
      }];
    }
    if (catalogSearch.trim() || selectedMechanisms.size > 0) {
      const mechanismKey = selectedMechanisms.size === 1 ? Array.from(selectedMechanisms)[0] : null;
      const mechanism = mechanismKey && CONNECTED_SPEECH_MECHANISMS[mechanismKey];
      const count = focus ? resultCount(t, visible.length, "phrase") : t("library.found", { count: visible.length });
      return [{
        key: "filtered",
        title: mechanism?.title ?? t("library.matches"),
        hint: mechanism?.hint ?? count,
        mechanismKey,
        rows: visible,
      }];
    }

    return mechanismChoices.map(([mechKey, mechDef]) => {
      const rows = sortedForSurface.filter((p) => p.analysis?.mechanisms.includes(mechKey));
      return {
        key: mechKey,
        title: mechDef.title,
        hint: mechDef.hint,
        mechanismKey: mechKey,
        rows,
      };
    }).filter((group) => group.rows.length > 0);
  }, [activeFormat, catalogSearch, focus, selectedMechanisms, sortedForSurface, surface, t, visible]);

  const canGroupByTime = surface === "practice"
    && !practiceSearch.trim()
    && (phraseSort === "added_desc" || phraseSort === "added_asc");

  const timeGroups = useMemo(
    () => canGroupByTime
      ? groupPracticePhrasesByTime(visible, phraseSort)
      : { grouped: false, groups: [] },
    [canGroupByTime, phraseSort, visible],
  );

  const collapsedBuckets = useMemo(
    () => new Set<PracticeTimeBucket>(collapsedByTab[activeTab] ?? []),
    [activeTab, collapsedByTab],
  );

  function handleUndoRemoval(phrase?: Phrase) {
    const restoring = phrase ? pending.filter((item) => item === phrase) : pending;
    if (restoring.length === 0) return;
    captureFlipSnapshot({ restoredIds: new Set(restoring.map((item) => item.id)) });
    flashRestored(restoring);
    undoRemoval(phrase);
  }

  const { drag, swipe, handlers, previewRef } = usePracticeDrag(visible, (phrase, action, origin) => {
    if (busyId) return;
    if (action.kind === "remove") {
      setError("");
      setNotice("");
      launchDeleteGhost(phrase, origin?.swipeX ?? 0);
      captureFlipSnapshot({
        duration: 200,
        easing: "cubic-bezier(.4, 0, .2, 1)",
        wasGrouped: timeGroups.grouped,
        skipOnGroupToggle: true,
      });
      queueRemoval(phrase);
    } else if (action.kind === "tab") {
      void changeStatus(phrase.id, action.status, phrase, origin);
    } else if (action.kind === "row") {
      const siblings = visible.filter((item) => item.id !== phrase.id && practiceTimeBucket(item) === action.bucket);
      const targetIndex = siblings.findIndex((item) => item.id === action.phraseId);
      if (targetIndex === -1) return;
      const insertIndex = action.position === "before" ? targetIndex : targetIndex + 1;
      void reorderInTimeBucket(phrase, action.bucket, insertIndex, origin);
    } else {
      const siblingsCount = visible.filter((item) => item.id !== phrase.id && practiceTimeBucket(item) === action.bucket).length;
      const insertIndex = phraseSort === "added_asc" ? siblingsCount : 0;
      void reorderInTimeBucket(phrase, action.bucket, insertIndex, origin);
    }
  }, canGroupByTime);

  const dragShifts = useMemo(() => {
    const shifts = new Map<string, number>();
    const rowTarget = drag?.target;
    if (!drag || rowTarget?.kind !== "row" || rowTarget.bucket !== drag.bucket) return shifts;
    const bucketItems = visible.filter((item) => practiceTimeBucket(item) === drag.bucket);
    const fromIdx = bucketItems.findIndex((item) => item.id === drag.phrase.id);
    if (fromIdx === -1) return shifts;
    const siblings = bucketItems.filter((item) => item.id !== drag.phrase.id);
    const sibTargetIdx = siblings.findIndex((item) => item.id === rowTarget.phraseId);
    if (sibTargetIdx === -1) return shifts;
    const toIdx = rowTarget.position === "before" ? sibTargetIdx : sibTargetIdx + 1;
    if (toIdx < fromIdx) {
      for (let i = toIdx; i < fromIdx; i += 1) shifts.set(bucketItems[i].id, drag.rowHeight);
    } else if (toIdx > fromIdx) {
      for (let i = fromIdx + 1; i <= toIdx; i += 1) shifts.set(bucketItems[i].id, -drag.rowHeight);
    }
    return shifts;
  }, [drag, visible]);

  useLayoutEffect(() => {
    const snapshot = flipSnapshotRef.current;
    if (!snapshot) return;
    flipSnapshotRef.current = null;
    const container = practiceSectionRef.current;
    if (!container) return;
    let restoredIndex = 0;
    for (const el of container.querySelectorAll<HTMLElement>("[data-practice-id]")) {
      if (typeof el.animate !== "function") continue;
      const id = el.dataset.practiceId;
      if (!id) continue;
      const nextRect = el.getBoundingClientRect();
      if (snapshot.restoredIds?.has(id)) {
        const delay = Math.min(restoredIndex * 35, 140);
        restoredIndex += 1;
        el.animate(
          [
            { transform: "translateX(44px) scale(.97)", opacity: 0 },
            { transform: "translateX(0) scale(1)", opacity: 1 },
          ],
          {
            duration: 280,
            delay,
            easing: "cubic-bezier(.22, 1, .36, 1)",
            fill: delay > 0 ? "backwards" : "none",
          },
        );
        continue;
      }
      if (snapshot.dropped?.id === id) {
        const rawDx = snapshot.dropped.origin.x - (nextRect.left + nextRect.width / 2);
        const dx = Math.max(-140, Math.min(140, rawDx));
        const dy = snapshot.dropped.origin.y - (nextRect.top + nextRect.height / 2);
        if (Math.hypot(dx, dy) > 2 && Math.abs(dy) < 1400) {
          el.animate(
            [
              { transform: `translate(${dx}px, ${dy}px) scale(.985)`, opacity: 0.85 },
              { transform: "translate(0, 0) scale(1)", opacity: 1 },
            ],
            { duration: 240, easing: "cubic-bezier(.22, 1, .36, 1)" },
          );
        }
        continue;
      }
      const prevRect = snapshot.rects.get(id);
      if (!prevRect) continue;
      if (snapshot.skipOnGroupToggle && snapshot.wasGrouped !== timeGroups.grouped) continue;
      const dy = prevRect.top - nextRect.top;
      if (Math.abs(dy) > 1 && Math.abs(dy) < 1400) {
        el.animate(
          [
            { transform: `translateY(${dy}px)` },
            { transform: "translateY(0)" },
          ],
          {
            duration: snapshot.duration ?? 240,
            easing: snapshot.easing ?? "cubic-bezier(.22, 1, .36, 1)",
          },
        );
      }
    }
    if (!(snapshot.skipOnGroupToggle && snapshot.wasGrouped !== timeGroups.grouped)) {
      for (const group of container.querySelectorAll<HTMLElement>("[data-practice-group]")) {
        const key = group.dataset.practiceGroup;
        const heading = group.querySelector<HTMLElement>(".practice-time-group__heading");
        if (!key || !heading || typeof heading.animate !== "function") continue;
        const prevRect = snapshot.headingRects.get(key);
        if (!prevRect) continue;
        const nextRect = heading.getBoundingClientRect();
        const dy = prevRect.top - nextRect.top;
        if (Math.abs(dy) > 1 && Math.abs(dy) < 1400) {
          heading.animate(
            [
              { transform: `translateY(${dy}px)` },
              { transform: "translateY(0)" },
            ],
            {
              duration: snapshot.duration ?? 240,
              easing: snapshot.easing ?? "cubic-bezier(.22, 1, .36, 1)",
            },
          );
        }
      }
    }
  }, [visible, phraseSort, collapsedByTab, timeGroups.grouped]);

  async function reorderInTimeBucket(
    phrase: Phrase,
    bucket: PracticeTimeBucket,
    insertIndex: number,
    origin?: DropOrigin,
  ) {
    const activeSort = phraseSort === "added_asc" ? "added_asc" : "added_desc";
    const bucketItems = visible.filter((item) => practiceTimeBucket(item) === bucket);
    const updates = planPracticeTimeReorder(bucket, bucketItems, phrase.id, insertIndex, activeSort, new Date());
    if (updates.length === 0) return;

    captureFlipSnapshot(origin ? { dropped: { id: phrase.id, origin } } : undefined);
    expandTimeBucket(bucket);
    flashLanded(phrase.id, bucket);
    setBusyId(phrase.id);
    setError("");
    if (mode === "guest") {
      persistGuestState(
        updates.reduce(
          (state, item) => setGuestPhraseStatus(state, item.id, phrase.status, item.updated_at),
          guestLibrary,
        ),
      );
      setBusyId(null);
      return;
    }

    const updateById = new Map(updates.map((item) => [item.id, item.updated_at]));
    const previousById = new Map(
      allPhrases
        .filter((item) => updateById.has(item.id))
        .map((item) => [item.id, item]),
    );
    setPhrases((current) => current.map((item) => {
      const nextUpdatedAt = updateById.get(item.id);
      return nextUpdatedAt ? { ...item, updated_at: nextUpdatedAt } : item;
    }));
    try {
      const body = updates.length === 1
        ? { id: updates[0].id, status: phrase.status, updated_at: updates[0].updated_at }
        : { reorders: updates.map((item) => ({ id: item.id, status: phrase.status, updated_at: item.updated_at })) };
      const response = await fetch("/api/phrases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json() as PhraseMutationResponse & {
        reorders?: Array<{ id: string; updated_at: string }>;
      };
      if (!response.ok) throw new Error(data.error || "Could not update the phrase status.");
      const confirmed = new Map<string, string>(
        Array.isArray(data.reorders)
          ? data.reorders.map((item) => [item.id, item.updated_at])
          : [[updates[0].id, data.updated_at || updates[0].updated_at]],
      );
      setPhrases((currentPhrases) => currentPhrases.map((item) => {
        const confirmedTime = confirmed.get(item.id);
        return confirmedTime ? { ...item, updated_at: confirmedTime } : item;
      }));
    } catch (reason) {
      setPhrases((current) => current.map((item) => previousById.get(item.id) ?? item));
      setError(reason instanceof Error ? reason.message : "Could not update the phrase status.");
    } finally {
      setBusyId(null);
    }
  }

  async function changeStatus(id: string, status: PhraseStatus, dragged?: Phrase, origin?: DropOrigin) {
    const addingSuggestion = surface === "practice" && status === "to_learn"
      && phrases.some((item) => item.id === id && item.status === "pick");
    setBusyId(id);
    setError("");
    if (surface === "practice" && status !== "pick") {
      captureFlipSnapshot();
      if (dragged) {
        launchFlyToTarget(dragged.text, `[data-practice-tab="${status}"]`, origin);
        flashTab(status, 150);
      } else {
        flashTab(status);
        if (status !== "to_learn") {
          setMovingPhraseId(id);
          await new Promise((resolve) => setTimeout(resolve, 260));
        }
      }
    }
    if (mode === "guest") {
      persistGuestState(setGuestPhraseStatus(guestLibrary, id, status));
      if (surface === "library" && status === "to_learn") {
        setRecentlyAdded(id);
      } else if (status === "to_learn" && !dragged) {
        if (addingSuggestion) showSavedPhrase(status);
        setNotice(focus ? "Phrase saved" : "Added to To Learn. Guest progress is saved in this browser.");
      } else if (status === "pick") {
        setRecentlyAdded(null);
        setNotice("Returned to the catalog.");
      }
      setMovingPhraseId(null);
      setBusyId(null);
      return;
    }
    if (dragged) {
      const moved = { ...dragged, status, updated_at: new Date().toISOString() };
      setPhrases((current) => current.map((phrase) => phrase.id === id ? moved : phrase));
    }
    try {
      const response = await fetch("/api/phrases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status }),
      });
      const data = await response.json() as PhraseMutationResponse;
      if (!response.ok) throw new Error(data.error || "Could not update the phrase status.");
      setPhrases((currentPhrases) => currentPhrases.map((phrase) => phrase.id === id
        ? {
            ...phrase,
            status: data.status || status,
            translation: data.translation ?? phrase.translation,
            updated_at: data.updated_at || new Date().toISOString(),
          }
        : phrase));
      if (surface === "library" && status === "to_learn") {
        setRecentlyAdded(id);
      } else if (status === "to_learn" && !dragged) {
        if (addingSuggestion) showSavedPhrase(status);
        setNotice(focus ? "Phrase saved" : "Added to To Learn.");
      } else if (status === "pick") {
        setRecentlyAdded(null);
        setNotice("Returned to the catalog.");
      }
    } catch (reason) {
      if (dragged) {
        setPhrases((current) => current.map((phrase) => phrase.id === id ? dragged : phrase));
        setPulseTabId(null);
      }
      setError(reason instanceof Error ? reason.message : "Could not update the phrase status.");
    } finally {
      setMovingPhraseId(null);
      setBusyId(null);
    }
  }

  async function undoAdded() {
    if (!recentlyAdded) return;
    await changeStatus(recentlyAdded, "pick");
  }

  async function removePhrase(phrase: Phrase, swiped = false) {
    if (!swiped) {
      setBusyId(phrase.id);
      setError("");
    }
    if (mode === "guest") {
      if (surface === "practice" && !swiped) {
        launchDeleteGhost(phrase, 0);
        captureFlipSnapshot({ duration: 220, easing: "cubic-bezier(.22, 1, .36, 1)" });
      }
      persistGuestState(removeGuestPhrase(guestLibrary, phrase.id));
      setNotice(focus ? "Phrase removed" : "Phrase removed from the guest library.");
      setBusyId(null);
      return;
    }
    try {
      const response = await fetch(`/api/phrases?id=${encodeURIComponent(phrase.id)}`, { method: "DELETE", keepalive: swiped });
      const data = await response.json() as PhraseMutationResponse;
      if (!response.ok) throw new Error(data.error || "Could not remove the phrase.");
      if (surface === "practice" && !swiped) {
        launchDeleteGhost(phrase, 0);
        captureFlipSnapshot({ duration: 220, easing: "cubic-bezier(.22, 1, .36, 1)" });
      }
      if (focus && !swiped) setNotice("Phrase removed");
      setPhrases((currentPhrases) => phrase.sourceType !== "custom"
        ? currentPhrases.map((currentPhrase) => currentPhrase.id === phrase.id
          ? { ...currentPhrase, status: "pick", updated_at: new Date().toISOString() }
          : currentPhrase)
        : currentPhrases.filter((currentPhrase) => currentPhrase.id !== phrase.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove the phrase.");
    } finally {
      if (!swiped) setBusyId(null);
    }
  }

  function showSavedPhrase(nextStatus: PhraseStatus) {
    setCustomText("");
    setPracticeSearch("");
    selectPracticeTab(nextStatus);
    window.scrollTo(0, 0);
    if (focus) {
      setPracticeSources(new Set(["catalog", "custom"]));
      setSelectedMechanisms(new Set());
    }
  }

  async function addCustom(event: FormEvent) {
    event.preventDefault();
    const text = (customText || practiceSearch).trim();
    if (!text || (focus && (busyId || loading))) return;
    const justRemoved = pending.find(phrase => phrase.text.toLocaleLowerCase("en") === text.toLocaleLowerCase("en"));
    if (justRemoved) {
      handleUndoRemoval(justRemoved);
      showSavedPhrase("learnt");
      return;
    }
    setBusyId("new");
    setError("");
    setNotice("");
    if (mode === "guest") {
      const existing = phrases.find((phrase) => phrase.text.toLocaleLowerCase("en") === text.toLocaleLowerCase("en"));
      if (existing) {
        const nextStatus = existing.status === "pick" ? "to_learn" : existing.status;
        persistGuestState(setGuestPhraseStatus(guestLibrary, existing.id, nextStatus));
        showSavedPhrase(nextStatus);
        setNotice(focus
          ? existing.status === "pick" ? "Phrase saved" : "Already saved"
          : "This phrase was already in the guest library.");
      } else {
        const result = addGuestPhrase(guestLibrary, { text });
        if (result.phrase) {
          persistGuestState(result.state);
          showSavedPhrase("to_learn");
          setNotice(focus ? "Phrase saved" : "Phrase added to the guest library. Translation is available after signing in with Google.");
        }
      }
      setBusyId(null);
      return;
    }
    try {
      const response = await fetch("/api/phrases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await response.json() as PhraseMutationResponse;
      if (!response.ok) throw new Error(data.error || "Could not add the phrase.");
      const nextStatus = data.status || "to_learn";
      showSavedPhrase(nextStatus);
      if (data.created === false && data.id) {
        setPhrases((currentPhrases) => currentPhrases.map((phrase) => phrase.id === data.id
          ? {
              ...phrase,
              status: nextStatus,
              translation: data.translation ?? phrase.translation,
              context: data.context ?? phrase.context,
              updated_at: data.updated_at || phrase.updated_at,
            }
          : phrase));
        const translationNotice = data.translationPending
          ? " Translation is currently unavailable, but the phrase was saved."
          : "";
        setNotice(focus && !data.translationPending ? "Already saved" : `This phrase is already in your library.${translationNotice}`);
        return;
      }
      const nextPhrase: Phrase = {
        id: data.id || `custom-${Date.now()}`,
        text,
        pattern: text,
        ipa: "",
        translation: data.translation || "",
        context: data.context || "",
        source_type: "custom",
        sourceType: "custom",
        catalog_order: null,
        status: nextStatus,
        created_at: data.created_at || new Date().toISOString(),
        updated_at: data.updated_at || new Date().toISOString(),
        analysis: null,
      };
      setPhrases((currentPhrases) => {
        const existing = currentPhrases.some((phrase) => phrase.id === nextPhrase.id);
        return existing
          ? currentPhrases.map((phrase) => phrase.id === nextPhrase.id ? { ...phrase, ...nextPhrase } : phrase)
          : [...currentPhrases, nextPhrase];
      });
      if (focus) {
        setNotice(data.translationPending ? "Phrase saved. Translation unavailable." : "Phrase saved");
        return;
      }
      const translationNotice = data.translationPending ? " Translation is currently unavailable, but the phrase was saved." : "";
      setNotice(data.created === false ? `This phrase is already in your library.${translationNotice}` : `Phrase added to To Learn${data.translationPending ? ". Translation is currently unavailable." : " with a translation."}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add the phrase.");
    } finally {
      setBusyId(null);
    }
  }

  async function saveEdit(phrase: Phrase, edit: PhraseEdit) {
    const current = phrases.find((item) => item.id === phrase.id);
    if (!current || current.text !== phrase.text || current.translation !== phrase.translation
        || current.status !== phrase.status || current.updated_at !== phrase.updated_at) {
      throw new Error("phrase.editConflict");
    }
    const renamed = edit.text !== phrase.text;
    const personalCopy = renamed && phrase.sourceType !== "custom";
    const target = normalizeVocabularyTarget(edit.text);
    if (renamed && phrases.some((item) => item.id !== phrase.id && normalizeVocabularyTarget(item.text) === target)) {
      throw new Error("practice.duplicate");
    }

    const edited: Phrase = { ...phrase, ...edit };
    if (renamed) {
      edited.sourceType = edited.source_type = "custom";
      edited.analysis = null;
      edited.pattern = edit.text;
      edited.ipa = "";
      edited.catalog_order = null;
    }
    if (mode === "guest") {
      persistGuestState(editGuestPhrase(guestLibrary, phrase, edit));
    } else {
      const response = await fetch("/api/phrases", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: phrase.id, ...edit, previous: { text: phrase.text, translation: phrase.translation },
        }),
      }).catch(() => null);
      if (!response?.ok) {
        throw new Error(response?.status === 409 || response?.status === 404 ? "phrase.editConflict" : "phrase.editError");
      }
      const data = await response.json().catch(() => null) as PhraseMutationResponse | null;
      if (typeof data?.id !== "string" || !data.id) throw new Error("phrase.editError");
      edited.id = data.id;
      setPhrases((items) => items.flatMap((item): Phrase[] => {
        if (item.id !== phrase.id) return [item];
        return personalCopy ? [{ ...item, status: "pick", translation: "" }, edited] : [edited];
      }));
    }
    if (personalCopy) {
      if (!practiceSources.has("custom")) setPracticeSources(new Set(["custom", "catalog"]));
      setSelectedMechanisms(new Set());
    }
    if (practiceSearch.trim() && !filterPracticePhrases([edited], practiceSearch).length) setPracticeSearch("");
    setNotice("practice.saved");
  }

  function openPhrase(phrase: Phrase) {
    const query = new URLSearchParams({ phrase: phrase.text, phraseId: phrase.id });
    query.set("play", "1");
    // /trainer is a static public HTML application outside the Next.js router
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/trainer?${query.toString()}`);
  }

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
      setCustomText("");
    }
    setOpenHelpKey(null);
  }

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), focus ? 3000 : 7000);
    return () => window.clearTimeout(timer);
  }, [focus, notice]);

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

  const renderRow = (phrase: Phrase) => (
    <PhraseRow
      busy={focus && surface === "practice" ? Boolean(busyId) : busyId === phrase.id}
      dragging={drag?.phrase.id === phrase.id}
      dragShiftY={dragShifts.get(phrase.id)}
      dropPosition={drag?.target?.kind === "row" && drag.target.phraseId === phrase.id ? drag.target.position : undefined}
      landed={landedPhraseId === phrase.id}
      restored={restoredPhraseIds.has(phrase.id)}
      swipe={swipe?.phrase.id === phrase.id ? swipe : undefined}
      focus={focus}
      key={phrase.id}
      moving={movingPhraseId === phrase.id}
      onChangeStatus={changeStatus}
      onEdit={setEditing}
      onOpen={openPhrase}
      onOpenMenu={(id) => setOpenMenuPhraseId(openMenuPhraseId === id ? null : id)}
      onRemove={removePhrase}
      phrase={phrase}
      surface={focus && phrase.status === "pick" ? "library" : surface}
    />
  );

  const practiceFiltered = surface === "practice" && activeFiltersCount > 0;
  const filterButton = focus ? (
    <FocusFilterButton
      filtered={practiceFiltered || selectedMechanisms.size > 0 || (surface === "library" && phraseSort !== defaultSort)}
      includeSort={surface === "library"}
      onClick={() => setMobileFilterOpen(true)}
    />
  ) : (
    <MobileFilterButton activeCount={activeFiltersCount} onClick={() => setMobileFilterOpen(true)} />
  );
  const practiceSortButton = focus && surface === "practice" ? (
    <FocusSortButton
      onClick={() => {
        captureFlipSnapshot();
        setPhraseSort((current) => current === "added_asc" ? "added_desc" : "added_asc");
      }}
      reversed={phraseSort === "added_asc"}
    />
  ) : undefined;
  const anyPhrases = phrases.some((phrase) => phrase.status !== "pick" || phrase.sourceType === "custom");

  return (
    <>
      <SiteNavigation
        active={surface}
        focus={focus}
        account={mode === "guest" || !viewer ? (
          <GuestSignInLink returnTo={returnTo} />
        ) : (
          <SignedInSiteAccount />
        )}
      />

      <main className={focus ? "library-shell library-focus" : "library-shell"} data-surface={surface}>
        {!focus && (
          <header className="library-header sr-only">
            <div>
              <p className="eyebrow">Unmumble</p>
              <h1>{t("library.tagline")}</h1>
            </div>
          </header>
        )}

        <div className="workspace-notices">
          {error && <Notice tone="danger">{t(error)}</Notice>}
          {pending.length > 0 && (
            <Notice
              className="practice-undo"
              tone="success"
              action={
                <button
                  type="button"
                  onClick={() => handleUndoRemoval()}
                  onPointerUp={event => {
                    // A tap immediately after a swipe can end without a synthesized click.
                    if (event.pointerType !== "touch" || !event.isPrimary) return;
                    const hit = document.elementFromPoint(event.clientX, event.clientY);
                    if (event.currentTarget.contains(hit)) handleUndoRemoval();
                  }}
                >
                  {t("library.undo")}
                </button>
              }
            >
              {pending.length === 1 ? t("practice.removed") : t("vocabulary.removedMany", { count: pending.length })}
              <span aria-hidden="true" key={pending.length} style={{ animationDuration: `${UNDO_MS}ms` }} />
            </Notice>
          )}
          {notice && surface !== "library" && (
            <Notice
              action={recentlyAdded ? <Button onClick={undoAdded} size="sm" variant="ghost">{t("library.undo")}</Button> : undefined}
              tone="success"
            >
              {t(notice)}
            </Notice>
          )}
        </div>

        <div className="workspace-layout">
          {!focus && (
            <aside aria-label={t("library.filters")} className="workspace-sidebar desktop-only">
              <FilterPanel {...filterPanelProps("sidebar")} />
            </aside>
          )}

          <section
            className="workspace-main"
            data-dragging={drag ? true : undefined}
            ref={practiceSectionRef}
            {...(surface === "practice" ? handlers : {})}
          >
            {!focus && (
              <div className="workspace-top-heading">
                <h2>{surface === "library" ? t("library.catalog") : t("library.practice")}</h2>
                <span className="workspace-top-heading__meta">
                  {surface === "library"
                    ? `${resultCount(t, visible.length, "card")} · ${t(PRACTICE_FORMATS[activeFormat].title).toLowerCase()} · ${t("library.openHint")}`
                    : `${resultCount(t, visible.length, "phrase")} · ${t("practice.inProgress", { count: counts.learning_now || 0 })}`}
                </span>
              </div>
            )}

            {surface === "library" && (
              <>
                <LibraryToolbar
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
            )}

            {surface === "practice" && (
              <>
                <PracticeForm
                  busy={focus ? loading || Boolean(busyId) : busyId === "new"}
                  focus={focus}
                  filterButton={filterButton}
                  onChange={setPracticeSearch}
                  onSortChange={setPhraseSort}
                  onSubmit={addCustom}
                  sort={phraseSort}
                  sortButton={practiceSortButton}
                  sortOptions={sortOptions}
                  value={practiceSearch}
                />

                <PracticeTabs
                  active={tabResolved ? activeTab : null}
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
                />
                <div
                  aria-hidden="true"
                  className="practice-drag-card"
                  data-active={drag ? true : undefined}
                  data-compact={drag && drag.zone !== "list" ? drag.zone : undefined}
                  data-ready={drag?.target?.kind === "tab" || drag?.target?.kind === "bucket" ? true : undefined}
                  ref={previewRef}
                >
                  <span className="practice-drag-card__play">
                    <PlayIcon size={14} />
                  </span>
                  <div className="practice-drag-card__body">
                    <span className="practice-drag-preview" lang="en">
                      {drag?.phrase.text}
                    </span>
                    {drag && (drag.phrase.translation || drag.phrase.analysis?.ipa || drag.phrase.ipa) && (
                      <span className="practice-drag-card__sub">
                        {drag.phrase.translation || drag.phrase.analysis?.ipa || drag.phrase.ipa}
                      </span>
                    )}
                  </div>
                </div>
                {flyPill && (
                  <span
                    aria-hidden="true"
                    className="practice-fly-pill"
                    key={flyPill.key}
                    lang="en"
                    style={{
                      "--fly-from-x": `${flyPill.fromX}px`,
                      "--fly-from-y": `${flyPill.fromY}px`,
                      "--fly-to-x": `${flyPill.toX}px`,
                      "--fly-to-y": `${flyPill.toY}px`,
                    } as CSSProperties}
                  >
                    {flyPill.text}
                  </span>
                )}
                {deleteGhosts.map((ghost) => (
                  <div
                    aria-hidden="true"
                    className="practice-delete-ghost"
                    data-swiped={ghost.fromX !== 0 ? true : undefined}
                    key={ghost.key}
                    style={{
                      top: `${ghost.top}px`,
                      left: `${ghost.left}px`,
                      width: `${ghost.width}px`,
                      minHeight: `${ghost.height}px`,
                      "--delete-from-x": `${ghost.fromX}px`,
                    } as CSSProperties}
                  >
                    <span className="practice-delete-ghost__play">
                      <PlayIcon size={14} />
                    </span>
                    <div className="practice-delete-ghost__body">
                      <span className="practice-delete-ghost__text" lang="en">{ghost.text}</span>
                      {ghost.sub && <span className="practice-delete-ghost__sub">{ghost.sub}</span>}
                    </div>
                  </div>
                ))}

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
                ) : focus && !visible.length ? (
                  <PracticeEmpty
                    active={activeTab}
                    counts={counts}
                    filtered={practiceFiltered}
                    onReset={resetFilters}
                    onTabChange={selectPracticeTab}
                    phrases={phrases}
                    renderRow={renderRow}
                    search={practiceSearch}
                  />
                ) : visible.length === 0 ? (
                  <EmptyState
                    action={!anyPhrases ? (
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

            {mode === "guest" && !focus && (
              <aside className="guest-card mobile-only">
                <span>{t("library.guest")}</span>
                <GuestSignInLink abbreviate={false} returnTo={returnTo} />
              </aside>
            )}
          </section>
        </div>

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

        <PhraseOptionsSheet
          busy={busyId === openMenuPhraseId}
          focus={focus}
          onChangeStatus={changeStatus}
          onClose={() => setOpenMenuPhraseId(null)}
          onEdit={setEditing}
          onRemove={removePhrase}
          phrase={openMenuPhraseId ? phrases.find((phrase) => phrase.id === openMenuPhraseId) ?? null : null}
        />
        {editing && (
          <PhraseEditor
            phrase={editing}
            onClose={() => setEditing(null)}
            onSave={(edit) => saveEdit(editing, edit)}
          />
        )}
      </main>
    </>
  );
}
